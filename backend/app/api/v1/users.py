from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.db.session import get_db
from app.models.user import User, UserPresence
from app.models.workspace import WorkspaceMember
from app.schemas.core import UserProfileOut, UserSummary, UserUpdateIn
from app.services.realtime import dispatch_ws
from app.services.websocket import ws_manager

router = APIRouter(prefix="/users", tags=["users"])


class PresenceUpdateIn(BaseModel):
    status: str = Field(pattern=r"^(online|away|busy|dnd|offline|idle)$")
    status_text: Optional[str] = Field(default=None, max_length=140)


def _sync_user_presence(db: Session, user: User, raw_status: str) -> UserPresence:
    normalized = "away" if raw_status == "idle" else raw_status
    now = datetime.now(timezone.utc)
    pres = db.get(UserPresence, user.id)
    if not pres:
        pres = UserPresence(
            user_id=user.id,
            manual_status=normalized,
            is_online=normalized != "offline",
            last_seen_at=now,
        )
        db.add(pres)
    else:
        pres.manual_status = normalized
        pres.last_seen_at = now
        if normalized != "offline":
            pres.is_online = True
    user.presence_status = normalized
    return pres


def _broadcast_presence(db: Session, user_id: str, status: str, is_online: bool) -> None:
    ws_ids = [
        m.workspace_id
        for m in db.query(WorkspaceMember).filter(WorkspaceMember.user_id == user_id).all()
    ]
    payload = {
        "type": "presence:update",
        "user_id": user_id,
        "status": status,
        "is_online": is_online,
    }
    for ws_id in ws_ids:
        dispatch_ws(ws_manager.broadcast_to_workspace, ws_id, payload)


@router.get("/me", response_model=UserProfileOut)
def read_profile(current_user: User = Depends(get_current_user)):
    return UserProfileOut.model_validate(current_user)


@router.patch("/me", response_model=UserProfileOut)
def update_profile(
    payload: UserUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if payload.username and payload.username.lower() != current_user.username:
        exists = db.query(User).filter(User.username == payload.username.lower()).first()
        if exists:
            raise HTTPException(status_code=400, detail="Username is already taken")
        current_user.username = payload.username.lower()

    for field in ("full_name", "avatar_url", "bio", "role_title", "status_text", "theme_preference"):
        val = getattr(payload, field)
        if val is not None:
            setattr(current_user, field, val)

    pres: Optional[UserPresence] = None
    if payload.presence_status is not None:
        pres = _sync_user_presence(db, current_user, payload.presence_status)

    db.commit()
    db.refresh(current_user)
    if pres is not None:
        _broadcast_presence(db, current_user.id, current_user.presence_status, pres.is_online)
    return UserProfileOut.model_validate(current_user)


@router.patch("/me/presence", response_model=UserProfileOut)
def update_my_presence(
    payload: PresenceUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    pres = _sync_user_presence(db, current_user, payload.status)
    if payload.status_text is not None:
        current_user.status_text = payload.status_text
    is_online = pres.is_online and current_user.presence_status != "offline"
    db.commit()
    db.refresh(current_user)
    _broadcast_presence(db, current_user.id, current_user.presence_status, is_online)
    return UserProfileOut.model_validate(current_user)


@router.get("/search", response_model=List[UserSummary])
def search_users(
    q: str = Query(min_length=1, max_length=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    pattern = f"%{q.strip()}%"
    users = (
        db.query(User)
        .filter(
            User.is_active.is_(True),
            or_(
                User.username.ilike(pattern),
                User.full_name.ilike(pattern),
                User.email.ilike(pattern),
            ),
        )
        .limit(15)
        .all()
    )
    return [UserSummary.model_validate(u) for u in users]
