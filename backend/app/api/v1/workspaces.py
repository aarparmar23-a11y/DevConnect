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
    workspaces = (
        db.query(Workspace)
        .filter(Workspace.owner_id == current_user.id)
        .order_by(Workspace.created_at.asc())
        .all()
    )
    if not workspaces:
        return []

    ws_ids = [ws.id for ws in workspaces]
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
            current_user_role="owner",
            member_count=1,
            project_count=project_counts.get(ws.id, 0),
        )
        for ws in workspaces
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
    return []


@router.post("/invitations/{token}/accept", response_model=WorkspaceOut)
def accept_invitation(
    token: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail="Workspace-wide invitations are disabled. Ask the project owner for a project invitation.",
    )


@router.post("/invitations/{token}/decline")
def decline_invitation(
    token: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail="Workspace-wide invitations are disabled.",
    )


@router.get("/{workspace_id}", response_model=WorkspaceOut)
def get_workspace(
    workspace_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ws = get_workspace_or_404(db, workspace_id)
    membership = require_workspace_owner(db, workspace_id, current_user.id)
    return _serialize_workspace(db, ws, membership.role)


@router.patch("/{workspace_id}", response_model=WorkspaceOut)
def update_workspace(
    workspace_id: str,
    payload: WorkspaceUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ws = get_workspace_or_404(db, workspace_id)
    membership = require_workspace_owner(db, workspace_id, current_user.id)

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
    owner_member = require_workspace_owner(db, workspace_id, current_user.id)
    return [
        WorkspaceMemberOut(
            id=owner_member.id,
            workspace_id=owner_member.workspace_id,
            user_id=current_user.id,
            role="owner",
            joined_at=owner_member.joined_at,
            user=UserSummary.model_validate(current_user),
        )
    ]


@router.patch("/{workspace_id}/members/{member_user_id}", response_model=WorkspaceMemberOut)
def update_member_role(
    workspace_id: str,
    member_user_id: str,
    payload: MemberRoleUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail="Private workspaces belong to a single owner and do not support workspace members.",
    )


@router.delete("/{workspace_id}/members/{member_user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(
    workspace_id: str,
    member_user_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail="Private workspaces belong to a single owner and do not support workspace members.",
    )


@router.get("/{workspace_id}/invitations", response_model=List[WorkspaceInvitationOut])
def list_workspace_invitations(
    workspace_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_workspace_owner(db, workspace_id, current_user.id)
    return []


@router.post("/{workspace_id}/invitations", response_model=WorkspaceInvitationOut, status_code=status.HTTP_201_CREATED)
def invite_member(
    workspace_id: str,
    payload: WorkspaceInviteIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail="Workspace-wide invitations are disabled. Invite collaborators to a specific project instead.",
    )


@router.get("/{workspace_id}/activity", response_model=List[ActivityLogOut])
def workspace_activity(
    workspace_id: str,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_workspace_owner(db, workspace_id, current_user.id)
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
