import asyncio
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone

import jwt
from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import inspect, text
from sqlalchemy.orm import Session

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.deps import get_effective_project_context, get_workspace_membership, require_workspace_owner, verify_project_access
from app.core.logging import logger
from app.core.security import decode_token
from app.db.seed import seed_demo_data
from app.db.session import SessionLocal, engine
from app.models import Base
from app.models.chat import Channel, DirectMessageThread
from app.models.project import Project, ProjectMember
from app.models.user import User, UserPresence
from app.models.workspace import Workspace, WorkspaceMember
from app.services.websocket import ws_manager

settings = get_settings()

_INSECURE_JWT_PREFIX = "devspace-local-insecure"
_last_heartbeat_persist: dict[str, float] = {}


def _ensure_dev_user_columns() -> None:
    """Ensure new profile columns exist on pre-existing dev SQLite databases."""
    try:
        inspector = inspect(engine)
        if "users" not in inspector.get_table_names():
            return
        existing = {col["name"] for col in inspector.get_columns("users")}
        alters = []
        if "cover_url" not in existing:
            alters.append("ALTER TABLE users ADD COLUMN cover_url VARCHAR(500)")
        if "department" not in existing:
            alters.append("ALTER TABLE users ADD COLUMN department VARCHAR(100)")
        if "location" not in existing:
            alters.append("ALTER TABLE users ADD COLUMN location VARCHAR(120)")
        if "show_email" not in existing:
            alters.append("ALTER TABLE users ADD COLUMN show_email BOOLEAN NOT NULL DEFAULT 0")
        if alters:
            with engine.begin() as conn:
                for stmt in alters:
                    conn.execute(text(stmt))
    except Exception as exc:
        logger.warning("Could not verify dev user columns: %s", exc)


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
        _ensure_dev_user_columns()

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

app.add_middleware(GZipMiddleware, minimum_size=800)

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
        user_id = payload.get("sub")
        if not user_id:
            raise HTTPException(status_code=401, detail="Invalid token")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")

    online_ids = ws_manager.get_online_users(workspace_id)
    online_set = set(online_ids)
    statuses: dict[str, str] = {}
    db = SessionLocal()
    try:
        require_workspace_owner(db, workspace_id, user_id)
        rows = (
            db.query(
                User.id,
                User.presence_status,
                UserPresence.manual_status,
                UserPresence.is_online,
            )
            .join(Workspace, Workspace.owner_id == User.id)
            .outerjoin(UserPresence, UserPresence.user_id == User.id)
            .filter(Workspace.id == workspace_id)
            .all()
        )
        for uid, u_status, manual_status, pres_online in rows:
            if uid in online_set or uid in ws_manager.user_connections:
                statuses[uid] = manual_status or u_status or "online"
            else:
                statuses[uid] = "offline" if not pres_online else (u_status or "online")
    finally:
        db.close()

    return {"online_user_ids": online_ids, "statuses": statuses}


@app.get(f"{settings.API_V1_PREFIX}/projects/{{project_id}}/presence")
def get_project_presence(project_id: str, token: str = Query(...)):
    try:
        payload = decode_token(token, expected_type="access")
        user_id = payload.get("sub")
        if not user_id:
            raise HTTPException(status_code=401, detail="Invalid token")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")

    db = SessionLocal()
    try:
        verify_project_access(db, project_id, user_id)
        rows = (
            db.query(
                User.id,
                User.presence_status,
                UserPresence.manual_status,
                UserPresence.is_online,
            )
            .join(ProjectMember, ProjectMember.user_id == User.id)
            .outerjoin(UserPresence, UserPresence.user_id == User.id)
            .filter(ProjectMember.project_id == project_id)
            .all()
        )
        statuses: dict[str, str] = {}
        online_ids: list[str] = []
        for uid, u_status, manual_status, pres_online in rows:
            connected_now = uid in ws_manager.user_connections
            if connected_now:
                online_ids.append(uid)
                statuses[uid] = manual_status or u_status or "online"
            else:
                statuses[uid] = "offline" if not pres_online else (u_status or "online")
    finally:
        db.close()

    return {"online_user_ids": online_ids, "statuses": statuses}


def _can_join_ws_room(user_id: str, room: str) -> bool:
    if ":" not in room:
        return False
    kind, target_id = room.split(":", 1)
    db = SessionLocal()
    try:
        if kind == "project":
            get_effective_project_context(db, target_id, user_id)
            return True
        if kind == "channel":
            ch = db.get(Channel, target_id)
            if not ch:
                return False
            if ch.project_id:
                get_effective_project_context(db, ch.project_id, user_id)
            else:
                get_workspace_membership(db, ch.workspace_id, user_id)
            return True
        if kind == "dm":
            thread = db.get(DirectMessageThread, target_id)
            return bool(thread and user_id in (thread.user_a_id, thread.user_b_id))
        return False
    except HTTPException:
        return False
    finally:
        db.close()


def _get_project_collaborator_ids(db: Session, user_id: str) -> list[str]:
    proj_ids = [
        r[0]
        for r in db.query(ProjectMember.project_id)
        .filter(ProjectMember.user_id == user_id)
        .all()
    ]
    if not proj_ids:
        return []
    peers = {
        r[0]
        for r in db.query(ProjectMember.user_id)
        .filter(ProjectMember.project_id.in_(proj_ids), ProjectMember.user_id != user_id)
        .all()
    }
    return list(peers)


def _persist_ws_connect_presence(user_id: str) -> tuple[list[str], str, str, list[str]] | None:
    db = SessionLocal()
    try:
        user = db.get(User, user_id)
        if not user or not user.is_active:
            return None
        ws_ids = [
            w.id
            for w in db.query(Workspace).filter(Workspace.owner_id == user_id).all()
        ]
        now = datetime.now(timezone.utc)
        pres = db.get(UserPresence, user_id)
        if not pres:
            pres = UserPresence(
                user_id=user_id,
                manual_status=user.presence_status or "online",
                is_online=True,
                last_seen_at=now,
            )
            db.add(pres)
        else:
            pres.is_online = True
            pres.last_seen_at = now
        effective = pres.manual_status if pres.manual_status in ("online", "away", "busy", "dnd", "offline") else "online"
        user.presence_status = effective
        user_name = user.full_name
        collaborators = _get_project_collaborator_ids(db, user_id)
        db.commit()
        return ws_ids, user_name, effective, collaborators
    finally:
        db.close()


def _persist_ws_status_change(user_id: str, new_status: str) -> tuple[list[str], list[str]]:
    if new_status == "idle":
        new_status = "away"
    if new_status not in ("online", "away", "busy", "dnd", "offline"):
        return [], []
    db = SessionLocal()
    try:
        user = db.get(User, user_id)
        if not user:
            return [], []
        now = datetime.now(timezone.utc)
        pres = db.get(UserPresence, user_id)
        if not pres:
            pres = UserPresence(
                user_id=user_id,
                manual_status=new_status,
                is_online=new_status != "offline",
                last_seen_at=now,
            )
            db.add(pres)
        else:
            pres.manual_status = new_status
            pres.last_seen_at = now
            pres.is_online = new_status != "offline"
        user.presence_status = new_status
        ws_ids = [
            w.id
            for w in db.query(Workspace).filter(Workspace.owner_id == user_id).all()
        ]
        collaborators = _get_project_collaborator_ids(db, user_id)
        db.commit()
        return ws_ids, collaborators
    finally:
        db.close()


def _persist_ws_disconnect(user_id: str) -> None:
    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        pres = db.get(UserPresence, user_id)
        if pres:
            pres.is_online = False
            pres.last_seen_at = now
        user = db.get(User, user_id)
        if user:
            user.presence_status = "offline"
        db.commit()
    finally:
        db.close()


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

    conn_info = _persist_ws_connect_presence(user_id)
    if not conn_info:
        await websocket.close(code=4001)
        return
    ws_ids, user_name, initial_status, collaborators = conn_info

    try:
        await ws_manager.connect(websocket, user_id, ws_ids, status=initial_status)
        if collaborators:
            pres_pkt = {
                "type": "presence:update",
                "user_id": user_id,
                "status": initial_status,
                "is_online": initial_status != "offline",
            }
            await asyncio.gather(
                *(ws_manager.send_to_user(cid, pres_pkt) for cid in collaborators),
                return_exceptions=True,
            )
        await websocket.send_json({"type": "connected", "user_id": user_id, "status": initial_status})
        while True:
            data = await websocket.receive_json()
            event = data.get("type")
            room = data.get("room")
            if event == "room:join" and isinstance(room, str):
                if _can_join_ws_room(user_id, room):
                    await ws_manager.join_room(websocket, room)
                else:
                    await websocket.send_json({"type": "error", "detail": "Unauthorized room", "room": room})
            elif event == "room:leave" and isinstance(room, str):
                await ws_manager.leave_room(websocket, room)
            elif event == "presence:status" and isinstance(data.get("status"), str):
                new_st = "away" if data["status"] == "idle" else data["status"]
                target_ws_ids, target_collabs = _persist_ws_status_change(user_id, new_st)
                pres_pkt = {
                    "type": "presence:update",
                    "user_id": user_id,
                    "status": new_st,
                    "is_online": new_st != "offline",
                }
                coros = [ws_manager.broadcast_to_workspace(wid, pres_pkt) for wid in target_ws_ids]
                coros.extend(ws_manager.send_to_user(cid, pres_pkt) for cid in target_collabs)
                if coros:
                    await asyncio.gather(*coros, return_exceptions=True)
            elif event == "presence:heartbeat":
                now_mono = time.monotonic()
                if now_mono - _last_heartbeat_persist.get(user_id, 0.0) >= 90.0:
                    _last_heartbeat_persist[user_id] = now_mono
                    db = SessionLocal()
                    try:
                        db.query(UserPresence).filter(UserPresence.user_id == user_id).update(
                            {"last_seen_at": datetime.now(timezone.utc)},
                            synchronize_session=False,
                        )
                        db.commit()
                    finally:
                        db.close()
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
        disc_uid, offline_ws = await ws_manager.disconnect(websocket)
        if disc_uid and offline_ws:
            _persist_ws_disconnect(disc_uid)
    except Exception as exc:
        logger.debug("WebSocket error for user %s: %s", user_id, exc)
        disc_uid, offline_ws = await ws_manager.disconnect(websocket)
        if disc_uid and offline_ws:
            _persist_ws_disconnect(disc_uid)
