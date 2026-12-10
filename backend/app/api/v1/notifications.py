from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.deps import get_current_user
from app.db.session import get_db
from app.models.notification import Notification
from app.models.project import Project
from app.models.role import ProjectInvitation
from app.models.user import User
from app.models.workspace import Workspace
from app.schemas.core import UserSummary
from app.schemas.domain import NotificationInvitationOut, NotificationOut

router = APIRouter(prefix="/notifications", tags=["notifications"])


def _extract_invite_token(link: Optional[str]) -> Optional[str]:
    if not link or "/project-invite/" not in link:
        return None
    token = link.split("/project-invite/", 1)[1].split("?", 1)[0].strip("/")
    return token or None


@router.get("", response_model=List[NotificationOut])
def list_notifications(
    unread_only: bool = Query(default=False),
    limit: int = Query(default=60, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = (
        db.query(Notification)
        .options(joinedload(Notification.actor))
        .filter(Notification.user_id == current_user.id)
    )
    if unread_only:
        q = q.filter(Notification.is_read.is_(False))
    items = q.order_by(Notification.created_at.desc()).offset(offset).limit(limit).all()

    # Resolve invitation details and inviter profiles for all invitation notifications in one batch
    invite_tokens: set[str] = set()
    for n in items:
        if n.type == "invitation":
            tok = _extract_invite_token(n.link)
            if tok:
                invite_tokens.add(tok)

    inv_by_token: dict[str, ProjectInvitation] = {}
    if invite_tokens:
        inv_rows = (
            db.query(ProjectInvitation)
            .options(
                selectinload(ProjectInvitation.project),
                selectinload(ProjectInvitation.inviter),
            )
            .filter(ProjectInvitation.token.in_(invite_tokens))
            .all()
        )
        for inv in inv_rows:
            if (
                inv.invited_user_id == current_user.id
                or (inv.invited_email and inv.invited_email.lower() == current_user.email.lower())
            ):
                inv_by_token[inv.token] = inv

    now = datetime.now(timezone.utc)
    result: List[NotificationOut] = []
    for n in items:
        actor = n.actor
        actor_id = n.actor_id
        inv_meta: Optional[NotificationInvitationOut] = None
        if n.type == "invitation":
            tok = _extract_invite_token(n.link)
            inv = inv_by_token.get(tok) if tok else None
            if inv:
                if not actor and inv.inviter:
                    actor = inv.inviter
                    actor_id = inv.inviter.id
                eff_status = inv.status
                if eff_status == "pending" and inv.expires_at:
                    exp = inv.expires_at if inv.expires_at.tzinfo else inv.expires_at.replace(tzinfo=timezone.utc)
                    if exp < now:
                        eff_status = "expired"
                inv_meta = NotificationInvitationOut(
                    id=inv.id,
                    project_id=inv.project_id,
                    project_name=inv.project.name if inv.project else None,
                    role_name=inv.role_name,
                    token=inv.token,
                    status=eff_status,
                    inviter_id=inv.inviter_id,
                    created_at=inv.created_at,
                    expires_at=inv.expires_at,
                )
            elif not actor and n.project_id:
                proj = db.get(Project, n.project_id)
                if proj and proj.created_by_id:
                    actor = db.get(User, proj.created_by_id)
                    actor_id = actor.id if actor else actor_id
                elif proj:
                    ws = db.get(Workspace, proj.workspace_id)
                    if ws and ws.owner_id:
                        actor = db.get(User, ws.owner_id)
                        actor_id = actor.id if actor else actor_id

        result.append(
            NotificationOut(
                id=n.id,
                user_id=n.user_id,
                workspace_id=n.workspace_id,
                project_id=n.project_id,
                actor_id=actor_id,
                actor=UserSummary.model_validate(actor) if actor else None,
                type=n.type,
                title=n.title,
                body=n.body,
                link=n.link,
                invitation=inv_meta,
                is_read=n.is_read,
                created_at=n.created_at,
            )
        )
    return result


@router.get("/unread-count")
def unread_count(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    count = (
        db.query(func.count(Notification.id))
        .filter(Notification.user_id == current_user.id, Notification.is_read.is_(False))
        .scalar()
        or 0
    )
    return {"count": count}


@router.post("/{notification_id}/read")
def mark_read(
    notification_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    n = db.get(Notification, notification_id)
    if not n or n.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Notification not found")
    n.is_read = True
    db.commit()
    return {"status": "ok"}


@router.post("/read-all")
def mark_all_read(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db.query(Notification).filter(
        Notification.user_id == current_user.id, Notification.is_read.is_(False)
    ).update({"is_read": True})
    db.commit()
    return {"status": "ok"}
