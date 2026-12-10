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
    require_workspace_owner,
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
    ws = p.workspace if "workspace" in p.__dict__ and p.workspace is not None else db.get(Workspace, p.workspace_id)
    owner_id = (ws.owner_id if ws else None) or p.created_by_id
    owner_user = db.get(User, owner_id) if owner_id else None
    is_shared = bool(user_id and owner_id and owner_id != user_id)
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
        owner_id=owner_id,
        owner_name=owner_user.full_name if owner_user else None,
        owner_username=owner_user.username if owner_user else None,
        owner_avatar_url=owner_user.avatar_url if owner_user else None,
        is_shared=is_shared,
        created_at=p.created_at,
        updated_at=p.updated_at,
        member_count=member_count,
        task_count=task_count,
        channel_count=channel_count,
        current_user_role_name=role_name,
        current_user_role_color=role_color,
        current_user_permissions=perms,
    )


def _serialize_projects_batch(
    db: Session,
    projects: list[Project],
    current_user_id: str,
    include_readme: bool = False,
) -> List[ProjectOut]:
    if not projects:
        return []
    vis_ids = [p.id for p in projects]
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
        db, projects, None, None, current_user_id
    )
    owner_ids = {
        (p.workspace.owner_id if p.workspace else None) or p.created_by_id
        for p in projects
    }
    owner_ids.discard(None)
    owners_by_id = (
        {u.id: u for u in db.query(User).filter(User.id.in_(owner_ids)).all()}
        if owner_ids
        else {}
    )
    if db.new or db.dirty:
        db.commit()

    out: List[ProjectOut] = []
    for p in projects:
        owner_id = (p.workspace.owner_id if p.workspace else None) or p.created_by_id
        owner_user = owners_by_id.get(owner_id) if owner_id else None
        out.append(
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
                owner_id=owner_id,
                owner_name=owner_user.full_name if owner_user else None,
                owner_username=owner_user.username if owner_user else None,
                owner_avatar_url=owner_user.avatar_url if owner_user else None,
                is_shared=bool(owner_id and owner_id != current_user_id),
                created_at=p.created_at,
                updated_at=p.updated_at,
                member_count=member_counts.get(p.id, 0),
                task_count=task_counts.get(p.id, 0),
                channel_count=channel_counts.get(p.id, 0),
                current_user_role_name=ctx_map[p.id][0].name if ctx_map[p.id][0] else None,
                current_user_role_color=ctx_map[p.id][0].color if ctx_map[p.id][0] else None,
                current_user_permissions=sorted(ctx_map[p.id][1]),
            )
        )
    return out


@router.get("/projects", response_model=List[ProjectOut])
def list_my_accessible_projects(
    scope: str = Query(default="all", pattern=r"^(all|owned|shared)$"),
    include_readme: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    from sqlalchemy import or_

    owned_ws_ids = [
        row[0]
        for row in db.query(Workspace.id).filter(Workspace.owner_id == current_user.id).all()
    ]
    pm_proj_ids = [
        row[0]
        for row in db.query(ProjectMember.project_id)
        .filter(ProjectMember.user_id == current_user.id)
        .all()
    ]
    proj_query = db.query(Project).options(joinedload(Project.workspace))
    if not include_readme:
        proj_query = proj_query.options(defer(Project.readme))

    if scope == "owned":
        conds = []
        if owned_ws_ids:
            conds.append(Project.workspace_id.in_(owned_ws_ids))
        conds.append(Project.created_by_id == current_user.id)
        proj_query = proj_query.filter(or_(*conds))
    elif scope == "shared":
        if not pm_proj_ids:
            return []
        proj_query = proj_query.filter(
            Project.id.in_(pm_proj_ids),
            Project.created_by_id != current_user.id,
            ~Project.workspace_id.in_(owned_ws_ids) if owned_ws_ids else True,
        )
    else:
        conds = [Project.created_by_id == current_user.id]
        if owned_ws_ids:
            conds.append(Project.workspace_id.in_(owned_ws_ids))
        if pm_proj_ids:
            conds.append(Project.id.in_(pm_proj_ids))
        proj_query = proj_query.filter(or_(*conds))

    projects = proj_query.order_by(Project.created_at.desc()).all()
    return _serialize_projects_batch(db, projects, current_user.id, include_readme=include_readme)


@router.get("/projects/shared", response_model=List[ProjectOut])
def list_shared_projects(
    include_readme: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return list_my_accessible_projects(
        scope="shared", include_readme=include_readme, db=db, current_user=current_user
    )


@router.get("/workspaces/{workspace_id}/projects", response_model=List[ProjectOut])
def list_projects(
    workspace_id: str,
    include_readme: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_workspace_owner(db, workspace_id, current_user.id)
    proj_query = (
        db.query(Project)
        .options(joinedload(Project.workspace))
        .filter(Project.workspace_id == workspace_id)
    )
    if not include_readme:
        proj_query = proj_query.options(defer(Project.readme))
    projects = proj_query.order_by(Project.created_at.desc()).all()
    return _serialize_projects_batch(db, projects, current_user.id, include_readme=include_readme)


@router.post("/workspaces/{workspace_id}/projects", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(
    workspace_id: str,
    payload: ProjectCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    from app.core.deps import require_workspace_owner

    require_workspace_owner(db, workspace_id, current_user.id)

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
    owner_role = roles_by_slug["owner"]
    db.add(
        ProjectMember(
            project_id=proj.id,
            user_id=current_user.id,
            role=owner_role.slug,
            role_id=owner_role.id,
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
    proj, _, _, role, _ = get_effective_project_context(db, project_id, current_user.id)
    is_owner = (
        role.is_owner
        or proj.created_by_id == current_user.id
        or (proj.workspace and proj.workspace.owner_id == current_user.id)
    )
    if not is_owner:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the project owner can delete this project",
        )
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
    proj, _, _, actor_role, allowed = require_project_permission(
        db, project_id, current_user.id, "invite_members"
    )

    target_user = db.get(User, payload.user_id)
    if not target_user or not target_user.is_active:
        raise HTTPException(status_code=404, detail="Target user not found")
    roles_by_slug = ensure_project_default_roles(db, project_id)
    role_obj: Optional[ProjectRole] = None
    if payload.role_id:
        role_obj = db.get(ProjectRole, payload.role_id)
        if not role_obj or role_obj.project_id != project_id:
            raise HTTPException(status_code=404, detail="Role not found")
    else:
        req_slug = (payload.role or "editor").strip().lower()
        if req_slug == "lead":
            req_slug = "admin"
        role_obj = roles_by_slug.get(req_slug) or roles_by_slug.get("editor") or roles_by_slug["member"]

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
        if "manage_roles" not in allowed and not actor_role.is_owner:
            raise HTTPException(
                status_code=403,
                detail="Permission denied: 'manage_roles' is required to update an existing member's role",
            )
        if payload.user_id == current_user.id and not actor_role.is_owner:
            raise HTTPException(status_code=403, detail="You cannot modify your own role")
        existing_ws = db.get(Workspace, proj.workspace_id)
        is_target_owner = (
            (existing_ws and existing_ws.owner_id == payload.user_id)
            or proj.created_by_id == payload.user_id
        )
        if is_target_owner and not role_obj.is_owner:
            raise HTTPException(status_code=403, detail="Cannot demote the project owner")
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
