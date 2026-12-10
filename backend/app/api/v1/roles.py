import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, selectinload

from app.core.deps import get_current_user, get_effective_project_context, require_project_permission
from app.db.session import get_db
from app.models.notification import Notification
from app.models.project import Project, ProjectMember
from app.models.role import (
    ALL_PERMISSIONS,
    ProjectInvitation,
    ProjectRole,
    RolePermission,
)
from app.models.user import User
from app.models.workspace import Workspace, WorkspaceMember
from app.schemas.core import (
    ProjectInvitationCreateIn,
    ProjectInvitationOut,
    ProjectMemberOut,
    ProjectMemberRoleUpdateIn,
    ProjectRoleCreateIn,
    ProjectRoleOut,
    ProjectRoleUpdateIn,
    UserSearchResultOut,
)
from app.services.activity import create_notification, record_activity
from app.services.rbac import ensure_project_default_roles, get_role_permission_map
from app.services.realtime import broadcast_project_event, push_notification_ws

router = APIRouter(tags=["roles", "project-invitations"])


def _slugify_role(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    return slug or "custom-role"


def _serialize_role(
    db: Session, role: ProjectRole, member_count: Optional[int] = None
) -> ProjectRoleOut:
    perms = get_role_permission_map(db, role)
    if member_count is None:
        member_count = (
            db.query(func.count(ProjectMember.id))
            .filter(ProjectMember.project_id == role.project_id, ProjectMember.role_id == role.id)
            .scalar()
            or 0
        )
    return ProjectRoleOut(
        id=role.id,
        project_id=role.project_id,
        name=role.name,
        slug=role.slug,
        color=role.color,
        is_system=role.is_system,
        is_owner=role.is_owner,
        position=role.position,
        permissions=perms,
        member_count=member_count,
    )


def _resolve_invitation_inviter(
    db: Session,
    inv: ProjectInvitation,
    proj: Optional[Project],
) -> Optional[User]:
    inviter = (
        inv.inviter
        if "inviter" in inv.__dict__ and inv.inviter is not None
        else (db.get(User, inv.inviter_id) if inv.inviter_id else None)
    )
    if inviter:
        return inviter
    # Fallback for legacy invitations: inspect activity log, project creator, or workspace owner
    act = (
        db.query(ActivityLog)
        .filter(
            ActivityLog.entity_type == "invitation",
            ActivityLog.entity_id == inv.id,
            ActivityLog.actor_id.isnot(None),
        )
        .order_by(ActivityLog.created_at.desc())
        .first()
    )
    if act and act.actor_id:
        u = db.get(User, act.actor_id)
        if u:
            return u
    if proj and proj.created_by_id:
        u = db.get(User, proj.created_by_id)
        if u:
            return u
    if proj:
        from app.models.workspace import Workspace

        ws = db.get(Workspace, proj.workspace_id)
        if ws and ws.owner_id:
            return db.get(User, ws.owner_id)
    return None


def _serialize_invitation(db: Session, inv: ProjectInvitation) -> ProjectInvitationOut:
    proj = inv.project if "project" in inv.__dict__ else db.get(Project, inv.project_id)
    inviter = _resolve_invitation_inviter(db, inv, proj)
    invited_user = (
        inv.invited_user
        if "invited_user" in inv.__dict__
        else (db.get(User, inv.invited_user_id) if inv.invited_user_id else None)
    )
    return ProjectInvitationOut(
        id=inv.id,
        project_id=inv.project_id,
        project_name=proj.name if proj else None,
        workspace_id=inv.workspace_id,
        inviter_id=inviter.id if inviter else inv.inviter_id,
        invited_user_id=inv.invited_user_id,
        invited_username=inv.invited_username or (invited_user.username if invited_user else None),
        invited_email=inv.invited_email,
        role_id=inv.role_id,
        role_name=inv.role_name,
        token=inv.token,
        status=inv.status,
        expires_at=inv.expires_at,
        created_at=inv.created_at,
        inviter=inviter,
        invited_user=UserSearchResultOut.model_validate(invited_user) if invited_user else None,
    )


@router.get("/projects/{project_id}/roles", response_model=list[ProjectRoleOut])
def list_project_roles(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_project_permission(db, project_id, current_user.id, "view_project")
    roles = (
        db.query(ProjectRole)
        .options(selectinload(ProjectRole.permissions))
        .filter(ProjectRole.project_id == project_id)
        .order_by(ProjectRole.position.asc(), ProjectRole.created_at.asc())
        .all()
    )
    default_slugs = {"owner", "admin", "developer", "designer", "tester", "member", "viewer"}
    if not default_slugs.issubset({r.slug for r in roles}):
        ensure_project_default_roles(db, project_id)
        if db.new or db.dirty:
            db.commit()
        roles = (
            db.query(ProjectRole)
            .options(selectinload(ProjectRole.permissions))
            .filter(ProjectRole.project_id == project_id)
            .order_by(ProjectRole.position.asc(), ProjectRole.created_at.asc())
            .all()
        )
    counts = dict(
        db.query(ProjectMember.role_id, func.count(ProjectMember.id))
        .filter(ProjectMember.project_id == project_id, ProjectMember.role_id.isnot(None))
        .group_by(ProjectMember.role_id)
        .all()
    )
    return [_serialize_role(db, r, member_count=counts.get(r.id, 0)) for r in roles]


@router.post(
    "/projects/{project_id}/roles",
    response_model=ProjectRoleOut,
    status_code=status.HTTP_201_CREATED,
)
def create_project_role(
    project_id: str,
    payload: ProjectRoleCreateIn,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project, _, _, actor_role, _ = require_project_permission(
        db, project_id, current_user.id, "manage_roles"
    )
    ensure_project_default_roles(db, project_id)
    clean_name = payload.name.strip()
    existing = (
        db.query(ProjectRole)
        .filter(
            ProjectRole.project_id == project_id,
            func.lower(ProjectRole.name) == clean_name.lower(),
        )
        .first()
    )
    if existing:
        raise HTTPException(status_code=400, detail="A role with this name already exists")

    base_perms = {p: False for p in ALL_PERMISSIONS}
    base_perms["view_project"] = True
    if payload.copy_from_role_id:
        src = db.get(ProjectRole, payload.copy_from_role_id)
        if not src or src.project_id != project_id:
            raise HTTPException(status_code=404, detail="Source role to duplicate not found")
        base_perms = get_role_permission_map(db, src)

    if payload.permissions:
        for perm, allowed in payload.permissions.items():
            if perm not in base_perms:
                raise HTTPException(status_code=400, detail=f"Unknown permission: {perm}")
            # Non-owners cannot create a role with manage_roles privilege
            if perm == "manage_roles" and allowed and not actor_role.is_owner:
                raise HTTPException(
                    status_code=403, detail="Only project owners can grant manage_roles"
                )
            base_perms[perm] = bool(allowed)

    if not actor_role.is_owner:
        base_perms["manage_roles"] = False

    max_pos = (
        db.query(func.max(ProjectRole.position))
        .filter(ProjectRole.project_id == project_id)
        .scalar()
        or 0
    )
    slug = _slugify_role(clean_name)
    if (
        db.query(ProjectRole)
        .filter(ProjectRole.project_id == project_id, ProjectRole.slug == slug)
        .first()
    ):
        slug = f"{slug}-{secrets.token_hex(2)}"

    role = ProjectRole(
        project_id=project_id,
        name=clean_name,
        slug=slug,
        color=payload.color,
        is_system=False,
        is_owner=False,
        position=max_pos + 1,
    )
    db.add(role)
    db.flush()
    for perm, allowed in base_perms.items():
        db.add(RolePermission(role_id=role.id, permission=perm, allowed=allowed))

    record_activity(
        db,
        workspace_id=project.workspace_id,
        project_id=project.id,
        actor_id=current_user.id,
        action_type="role.created",
        summary=f"created custom role '{role.name}'",
        entity_type="role",
        entity_id=role.id,
    )
    db.commit()
    db.refresh(role)
    out = _serialize_role(db, role)
    broadcast_project_event(project_id, "role:updated", {"role": out.model_dump(mode="json")})
    return out


@router.patch("/projects/{project_id}/roles/{role_id}", response_model=ProjectRoleOut)
def update_project_role(
    project_id: str,
    role_id: str,
    payload: ProjectRoleUpdateIn,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project, _, _, actor_role, _ = require_project_permission(
        db, project_id, current_user.id, "manage_roles"
    )
    role = db.get(ProjectRole, role_id)
    if not role or role.project_id != project_id:
        raise HTTPException(status_code=404, detail="Role not found")

    if role.is_owner:
        raise HTTPException(
            status_code=403, detail="Owner role permissions and identity are protected"
        )

    if payload.name is not None:
        clean_name = payload.name.strip()
        dup = (
            db.query(ProjectRole)
            .filter(
                ProjectRole.project_id == project_id,
                func.lower(ProjectRole.name) == clean_name.lower(),
                ProjectRole.id != role_id,
            )
            .first()
        )
        if dup:
            raise HTTPException(status_code=400, detail="Another role with this name already exists")
        role.name = clean_name

    if payload.color is not None:
        role.color = payload.color

    if payload.permissions is not None:
        if role.id == actor_role.id and payload.permissions.get("manage_roles") is False:
            raise HTTPException(
                status_code=400,
                detail="Cannot remove 'manage_roles' from your own active role",
            )
        existing_rows = {
            rp.permission: rp
            for rp in db.query(RolePermission).filter(RolePermission.role_id == role.id).all()
        }
        for perm, allowed in payload.permissions.items():
            if perm not in ALL_PERMISSIONS:
                raise HTTPException(status_code=400, detail=f"Unknown permission: {perm}")
            if perm == "manage_roles" and allowed and not actor_role.is_owner:
                raise HTTPException(
                    status_code=403, detail="Only project owners can grant manage_roles"
                )
            row = existing_rows.get(perm)
            if row:
                row.allowed = bool(allowed)
            else:
                db.add(RolePermission(role_id=role.id, permission=perm, allowed=bool(allowed)))

    record_activity(
        db,
        workspace_id=project.workspace_id,
        project_id=project.id,
        actor_id=current_user.id,
        action_type="role.updated",
        summary=f"updated permissions for role '{role.name}'",
        entity_type="role",
        entity_id=role.id,
    )
    db.commit()
    db.refresh(role)
    out = _serialize_role(db, role)
    broadcast_project_event(project_id, "role:updated", {"role": out.model_dump(mode="json")})
    return out


@router.delete("/projects/{project_id}/roles/{role_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project_role(
    project_id: str,
    role_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project, _, _, _, _ = require_project_permission(
        db, project_id, current_user.id, "manage_roles"
    )
    role = db.get(ProjectRole, role_id)
    if not role or role.project_id != project_id:
        raise HTTPException(status_code=404, detail="Role not found")
    if role.is_system or role.is_owner:
        raise HTTPException(status_code=400, detail="System roles cannot be deleted")

    roles_by_slug = ensure_project_default_roles(db, project_id)
    fallback = roles_by_slug["member"]
    affected = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.role_id == role.id)
        .all()
    )
    for pm in affected:
        pm.role_id = fallback.id
        pm.role = fallback.slug

    role_name = role.name
    db.delete(role)
    record_activity(
        db,
        workspace_id=project.workspace_id,
        project_id=project.id,
        actor_id=current_user.id,
        action_type="role.deleted",
        summary=f"deleted role '{role_name}'",
        entity_type="role",
        entity_id=role_id,
    )
    db.commit()
    broadcast_project_event(project_id, "role:updated", {"deleted_role_id": role_id})
    broadcast_project_event(project_id, "member:updated", {"reason": "role_deleted"})
    return None


@router.patch(
    "/projects/{project_id}/members/{target_user_id}/role",
    response_model=ProjectMemberOut,
)
def update_project_member_role(
    project_id: str,
    target_user_id: str,
    payload: ProjectMemberRoleUpdateIn,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project, _, _, actor_role, _ = require_project_permission(
        db, project_id, current_user.id, "manage_roles"
    )
    pm = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == target_user_id)
        .first()
    )
    if not pm:
        raise HTTPException(status_code=404, detail="Project member not found")

    new_role = db.get(ProjectRole, payload.role_id)
    if not new_role or new_role.project_id != project_id:
        raise HTTPException(status_code=404, detail="Target role not found")

    if target_user_id == current_user.id and not actor_role.is_owner:
        raise HTTPException(
            status_code=403, detail="You cannot modify your own role"
        )

    workspace = db.get(Workspace, project.workspace_id)
    is_target_owner = (
        (workspace and workspace.owner_id == target_user_id)
        or (project.created_by_id == target_user_id)
    )
    if is_target_owner and not new_role.is_owner:
        raise HTTPException(
            status_code=403, detail="Cannot demote the project or workspace owner"
        )

    if (new_role.is_owner or get_role_permission_map(db, new_role).get("manage_roles")) and not actor_role.is_owner:
        raise HTTPException(
            status_code=403,
            detail="Only the project owner can assign Owner or manage_roles privileges",
        )

    pm.role_id = new_role.id
    pm.role = new_role.slug
    target_user = db.get(User, target_user_id)

    record_activity(
        db,
        workspace_id=project.workspace_id,
        project_id=project.id,
        actor_id=current_user.id,
        action_type="member.role_changed",
        summary=f"changed {target_user.full_name if target_user else 'member'}'s role to {new_role.name}",
        entity_type="member",
        entity_id=pm.id,
    )
    notif: Optional[Notification] = None
    if target_user_id != current_user.id:
        notif = create_notification(
            db,
            user_id=target_user_id,
            workspace_id=project.workspace_id,
            project_id=project.id,
            actor_id=current_user.id,
            type="member",
            title=f"Role updated in {project.name}",
            body=f"{current_user.full_name} updated your project role to {new_role.name}.",
            link=f"/app/projects/{project.id}",
        )

    db.commit()
    db.refresh(pm)
    if notif:
        push_notification_ws(notif, actor=current_user)
    broadcast_project_event(
        project_id,
        "member:updated",
        {"user_id": target_user_id, "role_id": new_role.id, "role_name": new_role.name},
    )
    return ProjectMemberOut(
        id=pm.id,
        project_id=pm.project_id,
        user_id=pm.user_id,
        role=pm.role,
        role_id=new_role.id,
        role_name=new_role.name,
        role_color=new_role.color,
        added_at=pm.added_at,
        user=target_user,
    )


@router.get(
    "/projects/{project_id}/invitations/search-users",
    response_model=list[UserSearchResultOut],
)
def search_users_for_project_invite(
    project_id: str,
    q: str = Query(default="", min_length=1, max_length=120),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_project_permission(db, project_id, current_user.id, "invite_members")
    raw_q = q.strip()
    clean = raw_q.lstrip("@").strip().lower()
    if not clean:
        return []
    like_term = f"%{clean}%"
    is_exact_email = "@" in raw_q and not raw_q.startswith("@") and "." in raw_q.split("@", 1)[1]
    filters = [
        func.lower(User.username).like(like_term),
        func.lower(User.full_name).like(like_term),
    ]
    if is_exact_email:
        filters.append(func.lower(User.email) == raw_q.lower())

    users = (
        db.query(User)
        .filter(
            User.is_active == True,  # noqa: E712
            User.id != current_user.id,
            or_(*filters),
        )
        .order_by(User.full_name.asc())
        .limit(12)
        .all()
    )
    return [UserSearchResultOut.model_validate(u) for u in users]


@router.get("/projects/{project_id}/invitations", response_model=list[ProjectInvitationOut])
def list_project_invitations(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_project_permission(db, project_id, current_user.id, "invite_members")
    rows = (
        db.query(ProjectInvitation)
        .options(
            selectinload(ProjectInvitation.project),
            selectinload(ProjectInvitation.inviter),
            selectinload(ProjectInvitation.invited_user),
        )
        .filter(ProjectInvitation.project_id == project_id)
        .order_by(ProjectInvitation.created_at.desc())
        .limit(50)
        .all()
    )
    return [_serialize_invitation(db, inv) for inv in rows]


@router.post(
    "/projects/{project_id}/invitations",
    response_model=ProjectInvitationOut,
    status_code=status.HTTP_201_CREATED,
)
def create_project_invitation(
    project_id: str,
    payload: ProjectInvitationCreateIn,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project, _, _, actor_role, _ = require_project_permission(
        db, project_id, current_user.id, "invite_members"
    )
    roles_by_slug = ensure_project_default_roles(db, project_id)

    role = roles_by_slug["member"]
    if payload.role_id:
        r = db.get(ProjectRole, payload.role_id)
        if not r or r.project_id != project_id:
            raise HTTPException(status_code=404, detail="Selected role not found")
        if (r.is_owner or get_role_permission_map(db, r).get("manage_roles")) and not actor_role.is_owner:
            raise HTTPException(
                status_code=403,
                detail="Only the project owner can invite members with Owner or manage_roles privileges",
            )
        role = r

    target_user: Optional[User] = None
    raw_identifier = (payload.identifier or payload.username or payload.email or "").strip()

    if payload.user_id:
        target_user = db.get(User, payload.user_id)
        if not target_user or not target_user.is_active:
            raise HTTPException(status_code=404, detail="User not found")
    elif raw_identifier:
        clean = raw_identifier.lstrip("@").strip()
        if "@" in clean and "." in clean.split("@", 1)[1]:
            lookup_email = clean.lower()
            target_user = (
                db.query(User)
                .filter(func.lower(User.email) == lookup_email, User.is_active == True)  # noqa: E712
                .first()
            )
            if not target_user:
                raise HTTPException(
                    status_code=404,
                    detail=f"No active registered user found with email '{lookup_email}'",
                )
        else:
            target_user = (
                db.query(User)
                .filter(func.lower(User.username) == clean.lower(), User.is_active == True)  # noqa: E712
                .first()
            )
            if not target_user:
                raise HTTPException(
                    status_code=404,
                    detail=f"No active user found with username '{clean}'",
                )
    else:
        raise HTTPException(
            status_code=400, detail="Provide a username, email address, or user_id"
        )

    invited_email = target_user.email.lower()
    now = datetime.now(timezone.utc)
    if target_user.id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot invite yourself")
    existing_pm = (
        db.query(ProjectMember)
        .filter(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == target_user.id,
        )
        .first()
    )
    if existing_pm:
        raise HTTPException(
            status_code=409,
            detail=f"@{target_user.username} is already a member of this project",
        )
    pending_dups = (
        db.query(ProjectInvitation)
        .filter(
            ProjectInvitation.project_id == project_id,
            ProjectInvitation.invited_user_id == target_user.id,
            ProjectInvitation.status == "pending",
        )
        .all()
    )
    for dup_inv in pending_dups:
        exp = (
            dup_inv.expires_at
            if dup_inv.expires_at.tzinfo
            else dup_inv.expires_at.replace(tzinfo=timezone.utc)
        )
        if exp < now:
            dup_inv.status = "expired"
        else:
            raise HTTPException(
                status_code=409,
                detail=f"An active invitation for @{target_user.username} is already pending",
            )

    token = secrets.token_urlsafe(24)
    inv = ProjectInvitation(
        project_id=project_id,
        workspace_id=project.workspace_id,
        inviter_id=current_user.id,
        invited_user_id=target_user.id,
        invited_email=invited_email,
        invited_username=target_user.username,
        role_id=role.id,
        role_name=role.name,
        token=token,
        status="pending",
        expires_at=datetime.now(timezone.utc) + timedelta(days=7),
    )
    db.add(inv)

    record_activity(
        db,
        workspace_id=project.workspace_id,
        project_id=project.id,
        actor_id=current_user.id,
        action_type="member.invited",
        summary=(
            f"invited @{target_user.username} as {role.name}"
            if target_user
            else f"invited {invited_email} as {role.name}"
        ),
        entity_type="invitation",
        entity_id=inv.id,
    )

    notif: Optional[Notification] = None
    if target_user:
        notif = create_notification(
            db,
            user_id=target_user.id,
            workspace_id=project.workspace_id,
            project_id=project.id,
            actor_id=current_user.id,
            type="invitation",
            title=f"Project invitation: {project.name}",
            body=f"{current_user.full_name} invited you to join the project {project.name} as {role.name}.",
            link=f"/project-invite/{token}",
        )

    db.commit()
    db.refresh(inv)
    if notif:
        push_notification_ws(notif, actor=current_user, invitation=inv, project_name=project.name)
    broadcast_project_event(
        project_id,
        "member:updated",
        {"invitation_id": inv.id, "status": "pending"},
    )
    return _serialize_invitation(db, inv)


@router.delete(
    "/projects/{project_id}/invitations/{invitation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def revoke_project_invitation(
    project_id: str,
    invitation_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_project_permission(db, project_id, current_user.id, "invite_members")
    inv = db.get(ProjectInvitation, invitation_id)
    if not inv or inv.project_id != project_id:
        raise HTTPException(status_code=404, detail="Invitation not found")
    if inv.status == "pending":
        inv.status = "revoked"
        db.commit()
        broadcast_project_event(project_id, "member:updated", {"invitation_id": inv.id})
    return None


@router.get("/project-invitations/pending", response_model=list[ProjectInvitationOut])
def list_my_pending_project_invitations(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    rows = (
        db.query(ProjectInvitation)
        .options(
            selectinload(ProjectInvitation.project),
            selectinload(ProjectInvitation.inviter),
            selectinload(ProjectInvitation.invited_user),
        )
        .filter(
            ProjectInvitation.status == "pending",
            or_(
                ProjectInvitation.invited_user_id == current_user.id,
                func.lower(ProjectInvitation.invited_email) == current_user.email.lower(),
            ),
        )
        .order_by(ProjectInvitation.created_at.desc())
        .all()
    )
    active: list[ProjectInvitation] = []
    expired_any = False
    for inv in rows:
        exp = (
            inv.expires_at
            if inv.expires_at.tzinfo
            else inv.expires_at.replace(tzinfo=timezone.utc)
        )
        if exp < now:
            inv.status = "expired"
            expired_any = True
        else:
            active.append(inv)
    if expired_any:
        db.commit()
    return [_serialize_invitation(db, inv) for inv in active]


def _get_inv_for_user(db: Session, token: str, current_user: User) -> ProjectInvitation:
    inv = db.query(ProjectInvitation).filter(ProjectInvitation.token == token).first()
    if not inv:
        raise HTTPException(status_code=404, detail="Invitation not found")
    if inv.status != "pending":
        raise HTTPException(status_code=400, detail=f"Invitation is already {inv.status}")
    exp = inv.expires_at if inv.expires_at.tzinfo else inv.expires_at.replace(tzinfo=timezone.utc)
    if exp < datetime.now(timezone.utc):
        inv.status = "expired"
        db.commit()
        raise HTTPException(status_code=400, detail="Invitation has expired")

    if inv.invited_user_id and inv.invited_user_id != current_user.id:
        raise HTTPException(status_code=403, detail="This invitation belongs to another user")
    if inv.invited_email and inv.invited_email.lower() != current_user.email.lower():
        raise HTTPException(status_code=403, detail="This invitation was sent to another email")
    return inv


@router.get("/project-invitations/{token}", response_model=ProjectInvitationOut)
def get_project_invitation_by_token(
    token: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    inv = (
        db.query(ProjectInvitation)
        .options(
            selectinload(ProjectInvitation.project),
            selectinload(ProjectInvitation.inviter),
            selectinload(ProjectInvitation.invited_user),
        )
        .filter(ProjectInvitation.token == token)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="Invitation not found")
    if inv.invited_user_id and inv.invited_user_id != current_user.id:
        raise HTTPException(status_code=403, detail="This invitation belongs to another user")
    if inv.invited_email and inv.invited_email.lower() != current_user.email.lower():
        raise HTTPException(status_code=403, detail="This invitation was sent to another email")
    if inv.status == "pending":
        exp = inv.expires_at if inv.expires_at.tzinfo else inv.expires_at.replace(tzinfo=timezone.utc)
        if exp < datetime.now(timezone.utc):
            inv.status = "expired"
            db.commit()
    return _serialize_invitation(db, inv)


@router.post("/project-invitations/{token}/accept", response_model=ProjectMemberOut)
def accept_project_invitation(
    token: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    inv = _get_inv_for_user(db, token, current_user)
    project = db.get(Project, inv.project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project no longer exists")

    # Strict project-only collaboration: NEVER grant workspace membership when joining a project.
    roles_by_slug = ensure_project_default_roles(db, project.id)
    role = db.get(ProjectRole, inv.role_id) if inv.role_id else roles_by_slug["member"]
    if not role or role.project_id != project.id:
        role = roles_by_slug["member"]

    pm = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project.id, ProjectMember.user_id == current_user.id)
        .first()
    )
    if pm:
        pm.role_id = role.id
        pm.role = role.slug
    else:
        pm = ProjectMember(
            project_id=project.id,
            user_id=current_user.id,
            role=role.slug,
            role_id=role.id,
        )
        db.add(pm)

    inv.status = "accepted"
    if not inv.invited_user_id:
        inv.invited_user_id = current_user.id
    db.query(Notification).filter(
        Notification.user_id == current_user.id,
        Notification.type == "invitation",
        Notification.link == f"/project-invite/{token}",
        Notification.is_read.is_(False),
    ).update({"is_read": True})
    record_activity(
        db,
        workspace_id=project.workspace_id,
        project_id=project.id,
        actor_id=current_user.id,
        action_type="member.joined",
        summary=f"accepted invitation and joined as {role.name}",
        entity_type="member",
        entity_id=pm.id,
    )

    notif: Optional[Notification] = None
    if inv.inviter_id and inv.inviter_id != current_user.id:
        notif = create_notification(
            db,
            user_id=inv.inviter_id,
            workspace_id=project.workspace_id,
            project_id=project.id,
            actor_id=current_user.id,
            type="member",
            title=f"{current_user.full_name} joined {project.name}",
            body=f"@{current_user.username} accepted your invitation as {role.name}.",
            link=f"/app/projects/{project.id}",
        )

    db.commit()
    db.refresh(pm)
    if notif:
        push_notification_ws(notif, actor=current_user)
    broadcast_project_event(
        project.id,
        "member:added",
        {"user_id": current_user.id, "role_id": role.id, "role_name": role.name},
    )
    return ProjectMemberOut(
        id=pm.id,
        project_id=pm.project_id,
        user_id=pm.user_id,
        role=pm.role,
        role_id=role.id,
        role_name=role.name,
        role_color=role.color,
        added_at=pm.added_at,
        user=current_user,
    )


@router.post("/project-invitations/{token}/decline")
@router.post("/project-invitations/{token}/reject")
def decline_project_invitation(
    token: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    inv = _get_inv_for_user(db, token, current_user)
    project = db.get(Project, inv.project_id)
    inv.status = "rejected"
    if not inv.invited_user_id:
        inv.invited_user_id = current_user.id
    db.query(Notification).filter(
        Notification.user_id == current_user.id,
        Notification.type == "invitation",
        Notification.link == f"/project-invite/{token}",
        Notification.is_read.is_(False),
    ).update({"is_read": True})

    notif: Optional[Notification] = None
    if inv.inviter_id and inv.inviter_id != current_user.id and project:
        notif = create_notification(
            db,
            user_id=inv.inviter_id,
            workspace_id=project.workspace_id,
            project_id=project.id,
            actor_id=current_user.id,
            type="member",
            title=f"Invitation declined in {project.name}",
            body=f"@{current_user.username} declined your invitation to join '{project.name}'.",
            link=f"/app/projects/{project.id}",
        )
    db.commit()
    if notif:
        push_notification_ws(notif, actor=current_user)
    broadcast_project_event(inv.project_id, "member:updated", {"invitation_id": inv.id})
    return {"status": "declined"}
