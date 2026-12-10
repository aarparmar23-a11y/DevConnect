from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, defer, joinedload

from app.core.deps import (
    get_current_user,
    get_effective_project_context,
    get_workspace_membership,
    require_project_permission,
    require_workspace_admin,
    verify_project_access,
)
from app.db.session import get_db
from app.models.chat import Channel
from app.models.project import ActivityLog, Project, ProjectMember
from app.models.role import ProjectRole
from app.models.task import Task, TaskLabel
from app.models.user import User
from app.models.workspace import Workspace, WorkspaceMember
from app.schemas.core import (
    ActivityLogOut,
    ProjectCreateIn,
    ProjectMemberAddIn,
    ProjectMemberOut,
    ProjectOut,
    ProjectUpdateIn,
    UserSummary,
)
from app.services.activity import create_notification, record_activity
from app.services.rbac import (
    ensure_project_default_roles,
    get_effective_project_context_batch,
    get_role_permission_map,
    resolve_member_role,
)
from app.services.realtime import broadcast_project_event, push_notification_ws

router = APIRouter(tags=["projects"])


def _serialize_project(
    db: Session,
    p: Project,
    user_id: Optional[str] = None,
    ctx: Optional[tuple[Optional[ProjectRole], set[str]]] = None,
) -> ProjectOut:
    counts = db.execute(
        select(
            select(func.count(ProjectMember.id)).where(ProjectMember.project_id == p.id).scalar_subquery(),
            select(func.count(Task.id)).where(Task.project_id == p.id).scalar_subquery(),
            select(func.count(Channel.id)).where(Channel.project_id == p.id).scalar_subquery(),
        )
    ).one()
    member_count = counts[0] or 0
    task_count = counts[1] or 0
    channel_count = counts[2] or 0
    role_name: Optional[str] = None
    role_color: Optional[str] = None
    perms: List[str] = []
    if ctx is not None:
        role_obj, allowed = ctx
        role_name = role_obj.name if role_obj else None
        role_color = role_obj.color if role_obj else None
        perms = sorted(allowed)
    elif user_id:
        try:
            _, _, _, role, allowed = get_effective_project_context(db, p.id, user_id)
            role_name = role.name
            role_color = role.color
            perms = sorted(allowed)
        except HTTPException:
            pass
    return ProjectOut(
        id=p.id,
        workspace_id=p.workspace_id,
        name=p.name,
        key=p.key,
        description=p.description,
        readme=p.readme,
        color=p.color,
        status=p.status,
        created_by_id=p.created_by_id,
        created_at=p.created_at,
        updated_at=p.updated_at,
        member_count=member_count,
        task_count=task_count,
        channel_count=channel_count,
        current_user_role_name=role_name,
        current_user_role_color=role_color,
        current_user_permissions=perms,
    )


@router.get("/workspaces/{workspace_id}/projects", response_model=List[ProjectOut])
def list_projects(
    workspace_id: str,
    include_readme: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ws_member = (
        db.query(WorkspaceMember)
        .options(joinedload(WorkspaceMember.workspace))
        .filter(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == current_user.id,
        )
        .first()
    )
    if not ws_member:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this workspace",
        )
    workspace = ws_member.workspace
    proj_query = db.query(Project).filter(Project.workspace_id == workspace_id)
    if not include_readme:
        proj_query = proj_query.options(defer(Project.readme))
    projects = proj_query.order_by(Project.created_at.desc()).all()
    if not projects:
        return []

    if ws_member.role in ("owner", "admin"):
        visible_projects = projects
    else:
        member_proj_ids = {
            row[0]
            for row in db.query(ProjectMember.project_id)
            .filter(
                ProjectMember.project_id.in_([p.id for p in projects]),
                ProjectMember.user_id == current_user.id,
            )
            .all()
        }
        visible_projects = [p for p in projects if p.id in member_proj_ids]

    if not visible_projects:
        return []

    vis_ids = [p.id for p in visible_projects]
    member_counts = dict(
        db.query(ProjectMember.project_id, func.count(ProjectMember.id))
        .filter(ProjectMember.project_id.in_(vis_ids))
        .group_by(ProjectMember.project_id)
        .all()
    )
    task_counts = dict(
        db.query(Task.project_id, func.count(Task.id))
        .filter(Task.project_id.in_(vis_ids))
        .group_by(Task.project_id)
        .all()
    )
    channel_counts = dict(
        db.query(Channel.project_id, func.count(Channel.id))
        .filter(Channel.project_id.in_(vis_ids))
        .group_by(Channel.project_id)
        .all()
    )
    ctx_map = get_effective_project_context_batch(
        db, visible_projects, ws_member, workspace, current_user.id
    )
    if db.new or db.dirty:
        db.commit()

    return [
        ProjectOut(
            id=p.id,
            workspace_id=p.workspace_id,
            name=p.name,
            key=p.key,
            description=p.description,
            readme=p.readme if include_readme else None,
            color=p.color,
            status=p.status,
            created_by_id=p.created_by_id,
            created_at=p.created_at,
            updated_at=p.updated_at,
            member_count=member_counts.get(p.id, 0),
            task_count=task_counts.get(p.id, 0),
            channel_count=channel_counts.get(p.id, 0),
            current_user_role_name=ctx_map[p.id][0].name if ctx_map[p.id][0] else None,
            current_user_role_color=ctx_map[p.id][0].color if ctx_map[p.id][0] else None,
            current_user_permissions=sorted(ctx_map[p.id][1]),
        )
        for p in visible_projects
    ]


@router.post("/workspaces/{workspace_id}/projects", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(
    workspace_id: str,
    payload: ProjectCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_workspace_membership(db, workspace_id, current_user.id)

    proj = Project(
        workspace_id=workspace_id,
        name=payload.name.strip(),
        key=payload.key.upper(),
        description=payload.description,
        readme=payload.readme or f"# {payload.name.strip()}\n\nProject overview and engineering notes.",
        color=payload.color,
        created_by_id=current_user.id,
    )
    db.add(proj)
    db.flush()

    roles_by_slug = ensure_project_default_roles(db, proj.id)

    # Add workspace members to the newly created project with default role hierarchy
    ws_members = db.query(WorkspaceMember).filter(WorkspaceMember.workspace_id == workspace_id).all()
    for m in ws_members:
        if m.user_id == current_user.id:
            role_obj = roles_by_slug["owner"]
        elif m.role in ("owner", "admin"):
            role_obj = roles_by_slug["admin"]
        else:
            role_obj = roles_by_slug["developer"]
        db.add(
            ProjectMember(
                project_id=proj.id,
                user_id=m.user_id,
                role=role_obj.slug,
                role_id=role_obj.id,
            )
        )

    # Default #general channel & default labels
    db.add(
        Channel(
            workspace_id=workspace_id,
            project_id=proj.id,
            name="general",
            topic=f"General discussion for {proj.name}",
            created_by_id=current_user.id,
        )
    )
    db.add_all([
        TaskLabel(project_id=proj.id, name="feature", color="#6366f1"),
        TaskLabel(project_id=proj.id, name="bug", color="#ef4444"),
        TaskLabel(project_id=proj.id, name="docs", color="#10b981"),
    ])

    record_activity(
        db,
        workspace_id=workspace_id,
        project_id=proj.id,
        actor_id=current_user.id,
        action_type="project.created",
        summary=f"{current_user.full_name} created project {proj.name} ({proj.key})",
        entity_type="project",
        entity_id=proj.id,
    )
    db.commit()
    db.refresh(proj)
    return _serialize_project(db, proj, current_user.id)


@router.get("/projects/{project_id}", response_model=ProjectOut)
def get_project(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _, _, role, allowed = require_project_permission(
        db, project_id, current_user.id, "view_project"
    )
    out = _serialize_project(db, proj, user_id=current_user.id, ctx=(role, allowed))
    if db.new or db.dirty:
        db.commit()
    return out


@router.patch("/projects/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: str,
    payload: ProjectUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _, _, _, _ = require_project_permission(
        db, project_id, current_user.id, "manage_project_settings"
    )

    for field in ("name", "description", "readme", "color", "status"):
        val = getattr(payload, field)
        if val is not None:
            setattr(proj, field, val)

    record_activity(
        db,
        workspace_id=proj.workspace_id,
        project_id=proj.id,
        actor_id=current_user.id,
        action_type="project.updated",
        summary=f"{current_user.full_name} updated settings for {proj.name}",
        entity_type="project",
        entity_id=proj.id,
    )
    db.commit()
    db.refresh(proj)
    out = _serialize_project(db, proj, current_user.id)
    broadcast_project_event(project_id, "project:updated", {"project_id": project_id})
    return out


@router.delete("/projects/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _ = verify_project_access(db, project_id, current_user.id)
    require_workspace_admin(db, proj.workspace_id, current_user.id)
    db.delete(proj)
    db.commit()


@router.get("/projects/{project_id}/members", response_model=List[ProjectMemberOut])
def list_project_members(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _, _, _, _ = require_project_permission(db, project_id, current_user.id, "view_project")
    roles_by_slug: Optional[dict[str, ProjectRole]] = None
    members = (
        db.query(ProjectMember)
        .options(
            joinedload(ProjectMember.user),
            joinedload(ProjectMember.project_role),
        )
        .filter(ProjectMember.project_id == project_id)
        .all()
    )
    out = []
    for pm in members:
        if pm.user is not None:
            if pm.role_id and pm.project_role and pm.project_role.project_id == proj.id:
                role_obj = pm.project_role
            else:
                if roles_by_slug is None:
                    roles_by_slug = ensure_project_default_roles(db, project_id)
                role_obj = resolve_member_role(db, proj, pm, roles_by_slug=roles_by_slug)
            out.append(
                ProjectMemberOut(
                    id=pm.id,
                    project_id=pm.project_id,
                    user_id=pm.user_id,
                    role=pm.role,
                    role_id=role_obj.id,
                    role_name=role_obj.name,
                    role_color=role_obj.color,
                    added_at=pm.added_at,
                    user=UserSummary.model_validate(pm.user),
                )
            )
    if db.new or db.dirty:
        db.commit()
    return out


@router.post("/projects/{project_id}/members", response_model=ProjectMemberOut, status_code=status.HTTP_201_CREATED)
def add_project_member(
    project_id: str,
    payload: ProjectMemberAddIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _, _, actor_role, _ = require_project_permission(
        db, project_id, current_user.id, "invite_members"
    )

    # Ensure user belongs to workspace
    get_workspace_membership(db, proj.workspace_id, payload.user_id)
    roles_by_slug = ensure_project_default_roles(db, project_id)
    role_obj: Optional[ProjectRole] = None
    if payload.role_id:
        role_obj = db.get(ProjectRole, payload.role_id)
        if not role_obj or role_obj.project_id != project_id:
            raise HTTPException(status_code=404, detail="Role not found")
    else:
        req_slug = (payload.role or "member").strip().lower()
        if req_slug == "lead":
            req_slug = "admin"
        role_obj = roles_by_slug.get(req_slug) or roles_by_slug["member"]

    if (role_obj.is_owner or get_role_permission_map(db, role_obj).get("manage_roles")) and not actor_role.is_owner:
        raise HTTPException(
            status_code=403,
            detail="Only project owner can assign Owner or manage_roles privileges",
        )

    existing = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == payload.user_id)
        .first()
    )
    if existing:
        existing.role = role_obj.slug
        existing.role_id = role_obj.id
        pm = existing
        event_type = "member:updated"
    else:
        pm = ProjectMember(
            project_id=project_id,
            user_id=payload.user_id,
            role=role_obj.slug,
            role_id=role_obj.id,
        )
        db.add(pm)
        event_type = "member:added"

    notif = None
    if payload.user_id != current_user.id:
        notif = create_notification(
            db,
            user_id=payload.user_id,
            workspace_id=proj.workspace_id,
            project_id=proj.id,
            actor_id=current_user.id,
            type="member",
            title=f"Added to {proj.name}",
            body=f"{current_user.full_name} added you to '{proj.name}' as {role_obj.name}.",
            link=f"/app/projects/{proj.id}",
        )
    db.commit()
    db.refresh(pm)
    if notif:
        push_notification_ws(notif, actor=current_user)
    broadcast_project_event(
        project_id,
        event_type,
        {"user_id": pm.user_id, "role_id": role_obj.id, "role_name": role_obj.name},
    )
    u = db.get(User, pm.user_id)
    return ProjectMemberOut(
        id=pm.id,
        project_id=pm.project_id,
        user_id=pm.user_id,
        role=pm.role,
        role_id=role_obj.id,
        role_name=role_obj.name,
        role_color=role_obj.color,
        added_at=pm.added_at,
        user=UserSummary.model_validate(u),
    )


@router.delete("/projects/{project_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_project_member(
    project_id: str,
    user_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _, _, _, _ = require_project_permission(
        db, project_id, current_user.id, "remove_members"
    )
    workspace = db.get(Workspace, proj.workspace_id)
    if (workspace and workspace.owner_id == user_id) or proj.created_by_id == user_id:
        raise HTTPException(
            status_code=403, detail="Cannot remove the project or workspace owner"
        )
    pm = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == user_id)
        .first()
    )
    if not pm:
        raise HTTPException(status_code=404, detail="Project member not found")
    db.delete(pm)
    notif = None
    if user_id != current_user.id:
        notif = create_notification(
            db,
            user_id=user_id,
            workspace_id=proj.workspace_id,
            project_id=proj.id,
            actor_id=current_user.id,
            type="member",
            title=f"Removed from {proj.name}",
            body=f"{current_user.full_name} removed you from '{proj.name}'.",
            link="/app/dashboard",
        )
    db.commit()
    if notif:
        push_notification_ws(notif, actor=current_user)
    broadcast_project_event(project_id, "member:removed", {"user_id": user_id})


@router.get("/projects/{project_id}/activity", response_model=List[ActivityLogOut])
def project_activity(
    project_id: str,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    verify_project_access(db, project_id, current_user.id)
    logs = (
        db.query(ActivityLog)
        .options(joinedload(ActivityLog.actor))
        .filter(ActivityLog.project_id == project_id)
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
