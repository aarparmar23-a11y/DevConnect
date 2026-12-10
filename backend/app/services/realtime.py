import asyncio
import re
from typing import Any, Dict, Optional

import anyio
from sqlalchemy.orm import Session

from app.models.notification import Notification
from app.models.project import ProjectMember
from app.models.user import User
from app.services.websocket import ws_manager

MENTION_RE = re.compile(r"@([a-zA-Z0-9_-]{2,64})")


def dispatch_ws(coro_fn, *args) -> None:
    """Safely dispatch an async WS manager call from either an async loop or a sync thread."""
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(coro_fn(*args))
        return
    except RuntimeError:
        pass
    try:
        anyio.from_thread.run(coro_fn, *args)
    except RuntimeError:
        pass


def broadcast_project_event(
    project_id: str, event_type: str, data: Optional[Dict[str, Any]] = None
) -> None:
    payload: Dict[str, Any] = {
        "type": event_type,
        "room": f"project:{project_id}",
        "project_id": project_id,
    }
    if data:
        payload.update(data)
    dispatch_ws(ws_manager.broadcast_to_room, f"project:{project_id}", payload)


def push_notification_ws(
    notif: Notification,
    actor: Optional[User] = None,
    invitation: Any = None,
    project_name: Optional[str] = None,
) -> None:
    invitation_payload = None
    if invitation is not None:
        invitation_payload = {
            "id": invitation.id,
            "project_id": invitation.project_id,
            "project_name": project_name,
            "role_name": invitation.role_name,
            "token": invitation.token,
            "status": invitation.status,
            "inviter_id": invitation.inviter_id,
            "created_at": invitation.created_at.isoformat() if invitation.created_at else None,
            "expires_at": invitation.expires_at.isoformat() if invitation.expires_at else None,
        }
    payload = {
        "type": "notification:new",
        "notification": {
            "id": notif.id,
            "user_id": notif.user_id,
            "workspace_id": notif.workspace_id,
            "project_id": notif.project_id,
            "actor_id": notif.actor_id,
            "actor": (
                {
                    "id": actor.id,
                    "email": actor.email,
                    "username": actor.username,
                    "full_name": actor.full_name,
                    "avatar_url": actor.avatar_url,
                    "role_title": actor.role_title,
                    "status_text": actor.status_text,
                    "presence_status": actor.presence_status,
                }
                if actor
                else None
            ),
            "type": notif.type,
            "title": notif.title,
            "body": notif.body,
            "link": notif.link,
            "invitation": invitation_payload,
            "is_read": notif.is_read,
            "created_at": notif.created_at.isoformat() if notif.created_at else None,
        },
    }
    dispatch_ws(ws_manager.send_to_user, notif.user_id, payload)


def resolve_mentioned_project_users(
    db: Session,
    project_id: str,
    text: str,
    explicit_user_ids: Optional[list[str]] = None,
    exclude_user_id: Optional[str] = None,
) -> list[User]:
    """Find authorized project members mentioned via @username in text or explicit user IDs."""
    usernames = {m.lower() for m in MENTION_RE.findall(text or "")}
    clean_ids = {uid for uid in (explicit_user_ids or []) if uid}
    if not usernames and not clean_ids:
        return []

    from sqlalchemy import func, or_

    conditions = []
    if usernames:
        conditions.append(func.lower(User.username).in_(usernames))
    if clean_ids:
        conditions.append(User.id.in_(clean_ids))

    members = (
        db.query(User)
        .join(ProjectMember, ProjectMember.user_id == User.id)
        .filter(
            ProjectMember.project_id == project_id,
            User.is_active.is_(True),
            or_(*conditions),
        )
        .all()
    )
    return [u for u in members if u.id != exclude_user_id]
