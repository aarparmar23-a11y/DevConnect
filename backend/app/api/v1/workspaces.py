import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.core.deps import (
    get_current_user,
    get_workspace_membership,
    get_workspace_or_404,
    require_workspace_admin,
    require_workspace_owner,
)
from app.db.session import get_db
from app.models.project import ActivityLog, Project
from app.models.user import User
from app.models.workspace import Workspace, WorkspaceInvitation, WorkspaceMember
from app.schemas.core import (
    ActivityLogOut,
    MemberRoleUpdateIn,
    UserSummary,
    WorkspaceCreateIn,
    WorkspaceInvitationOut,
    WorkspaceInviteIn,
    WorkspaceMemberOut,
    WorkspaceOut,
    WorkspaceUpdateIn,
)
from app.services.activity import create_notification, record_activity
from app.services.realtime import push_notification_ws

router = APIRouter(prefix="/workspaces", tags=["workspaces"])


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or "workspace"


def _serialize_workspace(db: Session, ws: Workspace, role: str) -> WorkspaceOut:
    member_count = db.query(WorkspaceMember).filter(WorkspaceMember.workspace_id == ws.id).count()
    project_count = db.query(Project).filter(Project.workspace_id == ws.id).count()
    return WorkspaceOut(
        id=ws.id,
        name=ws.name,
        slug=ws.slug,
        description=ws.description,
        icon_color=ws.icon_color,
        owner_id=ws.owner_id,
        created_at=ws.created_at,
        current_user_role=role,
        member_count=member_count,
        project_count=project_count,
    )


@router.get("", response_model=List[WorkspaceOut])
def list_workspaces(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rows = (
        db.query(WorkspaceMember, Workspace)
        .join(Workspace, Workspace.id == WorkspaceMember.workspace_id)
        .filter(WorkspaceMember.user_id == current_user.id)
        .all()
    )
    if not rows:
        return []

    ws_ids = [ws.id for _, ws in rows]
    member_counts = dict(
        db.query(WorkspaceMember.workspace_id, func.count(WorkspaceMember.id))
        .filter(WorkspaceMember.workspace_id.in_(ws_ids))
        .group_by(WorkspaceMember.workspace_id)
        .all()
    )
    project_counts = dict(
        db.query(Project.workspace_id, func.count(Project.id))
        .filter(Project.workspace_id.in_(ws_ids))
        .group_by(Project.workspace_id)
        .all()
    )
    return [
        WorkspaceOut(
            id=ws.id,
            name=ws.name,
            slug=ws.slug,
            description=ws.description,
            icon_color=ws.icon_color,
            owner_id=ws.owner_id,
            created_at=ws.created_at,
            current_user_role=m.role,
            member_count=member_counts.get(ws.id, 0),
            project_count=project_counts.get(ws.id, 0),
        )
        for m, ws in rows
    ]


@router.post("", response_model=WorkspaceOut, status_code=status.HTTP_201_CREATED)
def create_workspace(
    payload: WorkspaceCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    base = _slugify(payload.name)
    slug = base
    i = 1
    while db.query(Workspace).filter(Workspace.slug == slug).first():
        slug = f"{base}-{i}"
        i += 1

    ws = Workspace(
        name=payload.name.strip(),
        slug=slug,
        description=payload.description,
        icon_color=payload.icon_color,
        owner_id=current_user.id,
    )
    db.add(ws)
    db.flush()
    db.add(WorkspaceMember(workspace_id=ws.id, user_id=current_user.id, role="owner"))
    record_activity(
        db,
        workspace_id=ws.id,
        actor_id=current_user.id,
        action_type="workspace.created",
        summary=f"{current_user.full_name} created workspace {ws.name}",
        entity_type="workspace",
        entity_id=ws.id,
    )
    db.commit()
    db.refresh(ws)
    return _serialize_workspace(db, ws, "owner")


@router.get("/invitations/pending", response_model=List[WorkspaceInvitationOut])
def my_pending_invitations(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    now = datetime.now(timezone.utc)
    invites = (
        db.query(WorkspaceInvitation)
        .options(joinedload(WorkspaceInvitation.workspace))
        .filter(
            func.lower(WorkspaceInvitation.email) == current_user.email.lower(),
            WorkspaceInvitation.status == "pending",
        )
        .order_by(WorkspaceInvitation.created_at.desc())
        .all()
    )
    active = []
    expired_any = False
    for inv in invites:
        exp = inv.expires_at if inv.expires_at.tzinfo else inv.expires_at.replace(tzinfo=timezone.utc)
        if exp < now:
            inv.status = "expired"
            expired_any = True
        else:
            active.append(inv)
    if expired_any:
        db.commit()
    return [
        WorkspaceInvitationOut(
            id=inv.id,
            workspace_id=inv.workspace_id,
            workspace_name=inv.workspace.name if inv.workspace else None,
            email=inv.email,
            role=inv.role,
            token=inv.token,
            status=inv.status,
            expires_at=inv.expires_at,
            created_at=inv.created_at,
        )
        for inv in active
    ]


@router.post("/invitations/{token}/accept", response_model=WorkspaceOut)
def accept_invitation(
    token: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    inv = db.query(WorkspaceInvitation).filter(WorkspaceInvitation.token == token).first()
    if not inv:
        raise HTTPException(status_code=404, detail="Invitation not found")
    if inv.status != "pending":
        raise HTTPException(status_code=400, detail=f"Invitation is already {inv.status}")

    expires_at = inv.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < datetime.now(timezone.utc):
        inv.status = "expired"
        db.commit()
        raise HTTPException(status_code=400, detail="Invitation has expired")

    if inv.email.lower() != current_user.email.lower():
        raise HTTPException(
            status_code=403,
            detail="This invitation was sent to a different email address",
        )

    existing = (
        db.query(WorkspaceMember)
        .filter(
            WorkspaceMember.workspace_id == inv.workspace_id,
            WorkspaceMember.user_id == current_user.id,
        )
        .first()
    )
    if not existing:
        db.add(
            WorkspaceMember(
                workspace_id=inv.workspace_id,
                user_id=current_user.id,
                role=inv.role,
            )
        )
    inv.status = "accepted"
    ws = get_workspace_or_404(db, inv.workspace_id)
    record_activity(
        db,
        workspace_id=ws.id,
        actor_id=current_user.id,
        action_type="member.joined",
        summary=f"{current_user.full_name} joined the workspace as {inv.role}",
        entity_type="workspace",
        entity_id=ws.id,
    )
    db.commit()
    return _serialize_workspace(db, ws, existing.role if existing else inv.role)


@router.post("/invitations/{token}/decline")
def decline_invitation(
    token: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    inv = db.query(WorkspaceInvitation).filter(WorkspaceInvitation.token == token).first()
    if not inv:
        raise HTTPException(status_code=404, detail="Invitation not found")
    if inv.email.lower() != current_user.email.lower():
        raise HTTPException(status_code=403, detail="Not authorized for this invitation")
    inv.status = "declined"
    db.commit()
    return {"message": "Invitation declined"}


@router.get("/{workspace_id}", response_model=WorkspaceOut)
def get_workspace(
    workspace_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ws = get_workspace_or_404(db, workspace_id)
    membership = get_workspace_membership(db, workspace_id, current_user.id)
    return _serialize_workspace(db, ws, membership.role)


@router.patch("/{workspace_id}", response_model=WorkspaceOut)
def update_workspace(
    workspace_id: str,
    payload: WorkspaceUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ws = get_workspace_or_404(db, workspace_id)
    membership = require_workspace_admin(db, workspace_id, current_user.id)

    if payload.name is not None:
        ws.name = payload.name.strip()
    if payload.description is not None:
        ws.description = payload.description
    if payload.icon_color is not None:
        ws.icon_color = payload.icon_color

    db.commit()
    db.refresh(ws)
    return _serialize_workspace(db, ws, membership.role)


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workspace(
    workspace_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ws = get_workspace_or_404(db, workspace_id)
    require_workspace_owner(db, workspace_id, current_user.id)
    db.delete(ws)
    db.commit()


@router.get("/{workspace_id}/members", response_model=List[WorkspaceMemberOut])
def list_members(
    workspace_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_workspace_membership(db, workspace_id, current_user.id)
    members = (
        db.query(WorkspaceMember)
        .options(joinedload(WorkspaceMember.user))
        .filter(WorkspaceMember.workspace_id == workspace_id)
        .all()
    )
    return [
        WorkspaceMemberOut(
            id=m.id,
            workspace_id=m.workspace_id,
            user_id=m.user_id,
            role=m.role,
            joined_at=m.joined_at,
            user=UserSummary.model_validate(m.user),
        )
        for m in members
        if m.user is not None
    ]


@router.patch("/{workspace_id}/members/{member_user_id}", response_model=WorkspaceMemberOut)
def update_member_role(
    workspace_id: str,
    member_user_id: str,
    payload: MemberRoleUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_workspace_admin(db, workspace_id, current_user.id)
    target = (
        db.query(WorkspaceMember)
        .filter(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == member_user_id,
        )
        .first()
    )
    if not target:
        raise HTTPException(status_code=404, detail="Member not found")
    if target.role == "owner":
        raise HTTPException(status_code=400, detail="Cannot change the workspace owner's role")
    target.role = payload.role
    db.commit()
    db.refresh(target)
    user = db.get(User, target.user_id)
    return WorkspaceMemberOut(
        id=target.id,
        workspace_id=target.workspace_id,
        user_id=target.user_id,
        role=target.role,
        joined_at=target.joined_at,
        user=UserSummary.model_validate(user),
    )


@router.delete("/{workspace_id}/members/{member_user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(
    workspace_id: str,
    member_user_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if member_user_id != current_user.id:
        require_workspace_admin(db, workspace_id, current_user.id)
    else:
        get_workspace_membership(db, workspace_id, current_user.id)

    target = (
        db.query(WorkspaceMember)
        .filter(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == member_user_id,
        )
        .first()
    )
    if not target:
        raise HTTPException(status_code=404, detail="Member not found")
    if target.role == "owner":
        raise HTTPException(status_code=400, detail="Workspace owner cannot be removed")
    db.delete(target)
    db.commit()


@router.get("/{workspace_id}/invitations", response_model=List[WorkspaceInvitationOut])
def list_workspace_invitations(
    workspace_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_workspace_admin(db, workspace_id, current_user.id)
    ws = get_workspace_or_404(db, workspace_id)
    invites = (
        db.query(WorkspaceInvitation)
        .filter(WorkspaceInvitation.workspace_id == workspace_id)
        .order_by(WorkspaceInvitation.created_at.desc())
        .all()
    )
    return [
        WorkspaceInvitationOut(
            id=inv.id,
            workspace_id=inv.workspace_id,
            workspace_name=ws.name,
            email=inv.email,
            role=inv.role,
            token=inv.token,
            status=inv.status,
            expires_at=inv.expires_at,
            created_at=inv.created_at,
        )
        for inv in invites
    ]


@router.post("/{workspace_id}/invitations", response_model=WorkspaceInvitationOut, status_code=status.HTTP_201_CREATED)
def invite_member(
    workspace_id: str,
    payload: WorkspaceInviteIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_workspace_admin(db, workspace_id, current_user.id)
    ws = get_workspace_or_404(db, workspace_id)

    raw_identifier = (
        payload.identifier
        or payload.username
        or (str(payload.email) if payload.email else "")
    ).strip()
    if not raw_identifier:
        raise HTTPException(status_code=400, detail="Provide a username or email address")

    clean = raw_identifier.lstrip("@").strip()
    invited_user = None
    if "@" in clean and "." in clean.split("@", 1)[1]:
        email = clean.lower()
        invited_user = (
            db.query(User)
            .filter(func.lower(User.email) == email, User.is_active == True)  # noqa: E712
            .first()
        )
    else:
        invited_user = (
            db.query(User)
            .filter(func.lower(User.username) == clean.lower(), User.is_active == True)  # noqa: E712
            .first()
        )
        if not invited_user:
            raise HTTPException(
                status_code=404,
                detail=f"No active user found with username '{clean}'",
            )
        email = invited_user.email.lower()

    if email == current_user.email.lower() or (invited_user and invited_user.id == current_user.id):
        raise HTTPException(status_code=400, detail="You cannot invite yourself")

    if invited_user:
        already_member = (
            db.query(WorkspaceMember)
            .filter(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == invited_user.id,
            )
            .first()
        )
        if already_member:
            raise HTTPException(status_code=400, detail="User is already a member of this workspace")

    now = datetime.now(timezone.utc)
    existing_invites = (
        db.query(WorkspaceInvitation)
        .filter(
            WorkspaceInvitation.workspace_id == workspace_id,
            func.lower(WorkspaceInvitation.email) == email,
            WorkspaceInvitation.status == "pending",
        )
        .all()
    )
    for existing_invite in existing_invites:
        exp = (
            existing_invite.expires_at
            if existing_invite.expires_at.tzinfo
            else existing_invite.expires_at.replace(tzinfo=timezone.utc)
        )
        if exp < now:
            existing_invite.status = "expired"
        else:
            raise HTTPException(
                status_code=400,
                detail="A pending invitation already exists for this user",
            )

    inv = WorkspaceInvitation(
        workspace_id=workspace_id,
        inviter_id=current_user.id,
        email=email,
        role=payload.role,
        token=secrets.token_urlsafe(24),
        expires_at=now + timedelta(days=7),
    )
    db.add(inv)

    notif = None
    if invited_user:
        notif = create_notification(
            db,
            user_id=invited_user.id,
            workspace_id=workspace_id,
            actor_id=current_user.id,
            type="invitation",
            title=f"Invitation to {ws.name}",
            body=f"{current_user.full_name} (@{current_user.username}) invited you to join {ws.name} as {payload.role}.",
            link=f"/invite/{inv.token}",
        )

    db.commit()
    db.refresh(inv)
    if notif:
        push_notification_ws(notif, actor=current_user)
    return WorkspaceInvitationOut(
        id=inv.id,
        workspace_id=inv.workspace_id,
        workspace_name=ws.name,
        email=inv.email,
        role=inv.role,
        token=inv.token,
        status=inv.status,
        expires_at=inv.expires_at,
        created_at=inv.created_at,
    )


@router.get("/{workspace_id}/activity", response_model=List[ActivityLogOut])
def workspace_activity(
    workspace_id: str,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_workspace_membership(db, workspace_id, current_user.id)
    logs = (
        db.query(ActivityLog)
        .options(joinedload(ActivityLog.actor))
        .filter(ActivityLog.workspace_id == workspace_id)
        .order_by(ActivityLog.created_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return [
        ActivityLogOut(
            id=item.id,
            workspace_id=item.workspace_id,
            project_id=item.project_id,
            actor_id=item.actor_id,
            actor=UserSummary.model_validate(item.actor) if item.actor else None,
            action_type=item.action_type,
            summary=item.summary,
            entity_type=item.entity_type,
            entity_id=item.entity_id,
            metadata_json=item.metadata_json,
            created_at=item.created_at,
        )
        for item in logs
    ]
