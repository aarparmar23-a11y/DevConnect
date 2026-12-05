from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models.project import Project, ProjectMember
from app.models.role import ALL_PERMISSIONS, DEFAULT_ROLE_TEMPLATES, ProjectRole, RolePermission
from app.models.workspace import Workspace, WorkspaceMember


def ensure_project_default_roles(db: Session, project_id: str) -> dict[str, ProjectRole]:
    """Ensure a project has the standard default role hierarchy and permissions."""
    existing = db.query(ProjectRole).filter(ProjectRole.project_id == project_id).all()
    by_slug: dict[str, ProjectRole] = {r.slug: r for r in existing}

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
    return by_slug


def get_role_permission_map(db: Session, role: ProjectRole) -> dict[str, bool]:
    if role.is_owner:
        return {p: True for p in ALL_PERMISSIONS}
    rows = db.query(RolePermission).filter(RolePermission.role_id == role.id).all()
    perms = {p: False for p in ALL_PERMISSIONS}
    for row in rows:
        if row.permission in perms:
            perms[row.permission] = bool(row.allowed)
    return perms


def resolve_member_role(db: Session, project: Project, pm: Optional[ProjectMember]) -> ProjectRole:
    roles_by_slug = ensure_project_default_roles(db, project.id)
    if pm and pm.role_id:
        r = db.get(ProjectRole, pm.role_id)
        if r and r.project_id == project.id:
            return r
    if pm:
        legacy = (pm.role or "").lower()
        if legacy == "lead":
            slug = "owner" if pm.user_id == project.created_by_id else "admin"
        elif legacy in roles_by_slug:
            slug = legacy
        else:
            slug = "developer"
        role = roles_by_slug[slug]
        pm.role_id = role.id
        pm.role = role.slug
        return role
    return roles_by_slug["viewer"]


def get_effective_project_context(
    db: Session, project_id: str, user_id: str
) -> tuple[Project, WorkspaceMember, Optional[ProjectMember], ProjectRole, set[str]]:
    project = db.get(Project, project_id)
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

    pm = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == user_id)
        .first()
    )
    roles_by_slug = ensure_project_default_roles(db, project_id)
    workspace = db.get(Workspace, project.workspace_id)

    # Workspace owner or project creator always retains full Owner permissions
    if (workspace and workspace.owner_id == user_id) or ws_member.role == "owner" or project.created_by_id == user_id:
        owner_role = roles_by_slug["owner"]
        return project, ws_member, pm, owner_role, set(ALL_PERMISSIONS)

    if pm is not None:
        role = resolve_member_role(db, project, pm)
        perm_map = get_role_permission_map(db, role)
        allowed = {p for p, ok in perm_map.items() if ok}
        return project, ws_member, pm, role, allowed

    if ws_member.role == "admin":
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
