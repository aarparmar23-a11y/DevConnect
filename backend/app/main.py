import time
from contextlib import asynccontextmanager

import jwt
from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.logging import logger
from app.core.security import decode_token
from app.db.seed import seed_demo_data
from app.db.session import SessionLocal, engine
from app.models import Base
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.services.websocket import ws_manager

settings = get_settings()

_INSECURE_JWT_PREFIX = "devspace-local-insecure"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info("Starting %s backend (%s)", settings.APP_NAME, settings.ENVIRONMENT)
    if settings.ENVIRONMENT.lower() == "production" and (
        settings.JWT_SECRET_KEY.startswith(_INSECURE_JWT_PREFIX)
        or len(settings.JWT_SECRET_KEY) < 32
    ):
        raise RuntimeError(
            "Unsafe JWT_SECRET_KEY in production. Set a strong random secret (32+ chars)."
        )

    if settings.ENVIRONMENT.lower() != "production":
        Base.metadata.create_all(bind=engine)

    if settings.SEED_DEMO_DATA:
        db = SessionLocal()
        try:
            seed_demo_data(db)
        finally:
            db.close()
    yield
    logger.info("Shutting down %s backend", settings.APP_NAME)


app = FastAPI(
    title=f"{settings.APP_NAME} API",
    version="1.0.0",
    description="All-in-one developer collaboration platform API",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.BACKEND_CORS_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Has-More", "X-Process-Time-Ms"],
)


@app.middleware("http")
async def timing_middleware(request: Request, call_next):
    t0 = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - t0) * 1000
    response.headers["X-Process-Time-Ms"] = f"{elapsed_ms:.1f}"
    if elapsed_ms > 250:
        logger.warning(
            "Slow request: %s %s -> %d (%.1fms)",
            request.method,
            request.url.path,
            response.status_code,
            elapsed_ms,
        )
    return response


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception):
    logger.exception("Unhandled server exception: %s", exc)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


def _check_health():
    db_ok = False
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        db_ok = True
    except Exception as exc:
        logger.error("Health check database probe failed: %s", exc)

    payload = {
        "status": "ok" if db_ok else "degraded",
        "app": settings.APP_NAME,
        "environment": settings.ENVIRONMENT,
        "database": "connected" if db_ok else "unreachable",
        "storage": settings.STORAGE_BACKEND,
    }
    status_code = 200 if db_ok else 503
    return JSONResponse(status_code=status_code, content=payload)


@app.get("/health")
def health_check():
    return _check_health()


@app.get(f"{settings.API_V1_PREFIX}/health")
def api_health_check():
    return _check_health()


app.include_router(api_router, prefix=settings.API_V1_PREFIX)


@app.get(f"{settings.API_V1_PREFIX}/workspaces/{{workspace_id}}/presence")
def get_workspace_presence(workspace_id: str, token: str = Query(...)):
    try:
        payload = decode_token(token, expected_type="access")
        if not payload.get("sub"):
            raise HTTPException(status_code=401, detail="Invalid token")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")
    return {"online_user_ids": ws_manager.get_online_users(workspace_id)}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: str = Query(...)):
    try:
        payload = decode_token(token, expected_type="access")
        user_id = payload.get("sub")
        if not user_id:
            await websocket.close(code=4001)
            return
    except jwt.InvalidTokenError:
        await websocket.close(code=4001)
        return

    db = SessionLocal()
    try:
        user = db.get(User, user_id)
        if not user or not user.is_active:
            await websocket.close(code=4001)
            return
        ws_ids = [
            m.workspace_id
            for m in db.query(WorkspaceMember).filter(WorkspaceMember.user_id == user_id).all()
        ]
        user_name = user.full_name
    finally:
        db.close()

    await ws_manager.connect(websocket, user_id, ws_ids)
    await websocket.send_json({"type": "connected", "user_id": user_id})

    try:
        while True:
            data = await websocket.receive_json()
            event = data.get("type")
            room = data.get("room")
            if event == "room:join" and isinstance(room, str):
                await ws_manager.join_room(websocket, room)
            elif event == "room:leave" and isinstance(room, str):
                await ws_manager.leave_room(websocket, room)
            elif event in ("typing:start", "typing:stop") and isinstance(room, str):
                await ws_manager.broadcast_to_room(
                    room,
                    {
                        "type": event,
                        "room": room,
                        "user_id": user_id,
                        "user_name": user_name,
                    },
                    exclude=websocket,
                )
            elif event == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        await ws_manager.disconnect(websocket)
    except Exception as exc:
        logger.debug("WebSocket error for user %s: %s", user_id, exc)
        await ws_manager.disconnect(websocket)
