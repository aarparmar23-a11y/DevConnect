from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models.project import Project, ProjectMember
from app.models.role import ALL_PERMISSIONS, DEFAULT_ROLE_TEMPLATES, ProjectRole, RolePermission
from app.models.workspace import Workspace, WorkspaceMember

_ALL_PERMISSION_SET = set(ALL_PERMISSIONS)
_DEFAULT_SLUGS = {tmpl["slug"] for tmpl in DEFAULT_ROLE_TEMPLATES}
_SEEDED_DEFAULT_ROLE_PROJECTS: set[str] = set()


def ensure_project_default_roles(db: Session, project_id: str) -> dict[str, ProjectRole]:
    """Ensure a project has the standard default role hierarchy and permissions."""
    existing = (
        db.query(ProjectRole)
        .options(selectinload(ProjectRole.permissions))
        .filter(ProjectRole.project_id == project_id)
        .all()
    )
    by_slug: dict[str, ProjectRole] = {r.slug: r for r in existing}
    if _DEFAULT_SLUGS.issubset(by_slug.keys()):
        _SEEDED_DEFAULT_ROLE_PROJECTS.add(project_id)
        return by_slug

    for tmpl in DEFAULT_ROLE_TEMPLATES:
        slug = tmpl["slug"]
        role = by_slug.get(slug)
        if role is None:
            role = ProjectRole(
                project_id=project_id,
                name=tmpl["name"],
                slug=slug,
                color=tmpl["color"],
                is_system=tmpl["is_system"],
                is_owner=tmpl["is_owner"],
                position=tmpl["position"],
            )
            db.add(role)
            db.flush()
            for perm, allowed in tmpl["permissions"].items():
                db.add(RolePermission(role_id=role.id, permission=perm, allowed=allowed))
            by_slug[slug] = role
    _SEEDED_DEFAULT_ROLE_PROJECTS.add(project_id)
    return by_slug


def get_role_permission_map(db: Session, role: ProjectRole) -> dict[str, bool]:
    if role.is_owner:
        return {p: True for p in ALL_PERMISSIONS}
    rows = (
        role.permissions
        if "permissions" in role.__dict__
        else db.query(RolePermission).filter(RolePermission.role_id == role.id).all()
    )
    perms = {p: False for p in ALL_PERMISSIONS}
    for row in rows:
        if row.permission in perms:
            perms[row.permission] = bool(row.allowed)
    return perms


def resolve_member_role(
    db: Session,
    project: Project,
    pm: Optional[ProjectMember],
    roles_by_slug: Optional[dict[str, ProjectRole]] = None,
) -> ProjectRole:
    if pm and pm.role_id:
        r = (
            pm.project_role
            if "project_role" in pm.__dict__ and pm.project_role is not None
            else db.get(ProjectRole, pm.role_id)
        )
        if r and r.project_id == project.id:
            return r
    by_slug = roles_by_slug if roles_by_slug is not None else ensure_project_default_roles(db, project.id)
    if pm:
        legacy = (pm.role or "").lower()
        if legacy == "lead":
            slug = "owner" if pm.user_id == project.created_by_id else "admin"
        elif legacy in by_slug:
            slug = legacy
        else:
            slug = "developer"
        role = by_slug[slug]
        pm.role_id = role.id
        pm.role = role.slug
        return role
    return by_slug["viewer"]


def get_effective_project_context_batch(
    db: Session,
    projects: list[Project],
    ws_member: WorkspaceMember,
    workspace: Optional[Workspace],
    user_id: str,
) -> dict[str, tuple[Optional[ProjectRole], set[str]]]:
    """Batch-resolve role and effective permissions for a list of projects in 2 queries."""
    if not projects:
        return {}

    project_ids = [p.id for p in projects]
    all_roles = (
        db.query(ProjectRole)
        .options(selectinload(ProjectRole.permissions))
        .filter(ProjectRole.project_id.in_(project_ids))
        .all()
    )
    roles_by_proj_slug: dict[str, dict[str, ProjectRole]] = {pid: {} for pid in project_ids}
    roles_by_id: dict[str, ProjectRole] = {}
    for r in all_roles:
        roles_by_proj_slug.setdefault(r.project_id, {})[r.slug] = r
        roles_by_id[r.id] = r

    for pid in project_ids:
        if not _DEFAULT_SLUGS.issubset(roles_by_proj_slug.get(pid, {}).keys()):
            roles_by_proj_slug[pid] = ensure_project_default_roles(db, pid)
            for r in roles_by_proj_slug[pid].values():
                roles_by_id[r.id] = r

    is_ws_owner = (workspace and workspace.owner_id == user_id) or ws_member.role == "owner"
    pm_rows = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id.in_(project_ids), ProjectMember.user_id == user_id)
        .all()
    )
    pm_by_proj = {pm.project_id: pm for pm in pm_rows}

    resolved: dict[str, tuple[Optional[ProjectRole], set[str]]] = {}
    for proj in projects:
        by_slug = roles_by_proj_slug[proj.id]
        if is_ws_owner or proj.created_by_id == user_id:
            resolved[proj.id] = (by_slug.get("owner"), set(_ALL_PERMISSION_SET))
            continue

        pm = pm_by_proj.get(proj.id)
        if pm is not None:
            role = (
                roles_by_id.get(pm.role_id)
                if pm.role_id and pm.role_id in roles_by_id
                else resolve_member_role(db, proj, pm, roles_by_slug=by_slug)
            )
            if role is None:
                role = resolve_member_role(db, proj, pm, roles_by_slug=by_slug)
            perm_map = get_role_permission_map(db, role)
            resolved[proj.id] = (role, {p for p, ok in perm_map.items() if ok})
            continue

        if ws_member.role == "admin":
            admin_role = by_slug["admin"]
            perm_map = get_role_permission_map(db, admin_role)
            resolved[proj.id] = (admin_role, {p for p, ok in perm_map.items() if ok})
        else:
            resolved[proj.id] = (None, set())

    return resolved


def get_effective_project_context(
    db: Session, project_id: str, user_id: str
) -> tuple[Project, WorkspaceMember, Optional[ProjectMember], ProjectRole, set[str]]:
    project = (
        db.query(Project)
        .options(joinedload(Project.workspace))
        .filter(Project.id == project_id)
        .first()
    )
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    ws_member = (
        db.query(WorkspaceMember)
        .filter(
            WorkspaceMember.workspace_id == project.workspace_id,
            WorkspaceMember.user_id == user_id,
        )
        .first()
    )
    if not ws_member:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this workspace",
        )

    workspace = project.workspace

    # Workspace owner or project creator always retains full Owner permissions
    if (workspace and workspace.owner_id == user_id) or ws_member.role == "owner" or project.created_by_id == user_id:
        pm = (
            db.query(ProjectMember)
            .options(joinedload(ProjectMember.project_role))
            .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == user_id)
            .first()
        )
        if pm and pm.project_role:
            return project, ws_member, pm, pm.project_role, set(_ALL_PERMISSION_SET)
        roles_by_slug = ensure_project_default_roles(db, project_id)
        owner_role = roles_by_slug["owner"]
        return project, ws_member, pm, owner_role, set(_ALL_PERMISSION_SET)

    pm = (
        db.query(ProjectMember)
        .options(joinedload(ProjectMember.project_role).selectinload(ProjectRole.permissions))
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == user_id)
        .first()
    )
    if pm is not None:
        role = resolve_member_role(db, project, pm)
        perm_map = get_role_permission_map(db, role)
        allowed = {p for p, ok in perm_map.items() if ok}
        return project, ws_member, pm, role, allowed

    if ws_member.role == "admin":
        roles_by_slug = ensure_project_default_roles(db, project_id)
        admin_role = roles_by_slug["admin"]
        perm_map = get_role_permission_map(db, admin_role)
        allowed = {p for p, ok in perm_map.items() if ok}
        return project, ws_member, None, admin_role, allowed

    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="You are not a member of this project",
    )


def require_project_permission(
    db: Session, project_id: str, user_id: str, permission: str
) -> tuple[Project, WorkspaceMember, Optional[ProjectMember], ProjectRole, set[str]]:
    ctx = get_effective_project_context(db, project_id, user_id)
    _, _, _, _, allowed = ctx
    if permission not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Permission denied: '{permission}' is required for this action",
        )
    return ctx
