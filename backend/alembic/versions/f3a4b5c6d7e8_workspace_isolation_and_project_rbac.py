"""workspace_isolation_and_project_rbac

Revision ID: f3a4b5c6d7e8
Revises: e2b3c4d5f6a7
Create Date: 2026-12-10 15:25:00.000000

Enforces private 1-owner workspaces, removes shared workspace memberships,
migrates unambiguous accepted workspace invitations to project memberships,
adds the Editor system role across existing projects, and applies Supabase
PostgreSQL RLS policies when running against PostgreSQL with auth.uid().
"""
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f3a4b5c6d7e8"
down_revision: Union[str, None] = "e2b3c4d5f6a7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_EDITOR_PERMISSIONS = {
    "view_project": True,
    "view_tasks": True,
    "create_tasks": True,
    "edit_own_tasks": True,
    "edit_all_tasks": True,
    "delete_tasks": True,
    "change_task_status": True,
    "assign_tasks": True,
    "view_files": True,
    "upload_files": True,
    "download_files": True,
    "delete_files": True,
    "send_messages": True,
    "edit_own_messages": True,
    "delete_messages": False,
    "comment_on_tasks": True,
    "manage_labels": True,
    "invite_members": False,
    "remove_members": False,
    "manage_roles": False,
    "manage_project_settings": False,
}


def upgrade() -> None:
    conn = op.get_bind()
    now = datetime.now(timezone.utc)

    # 1. Ensure every user owns at least one private workspace
    users = conn.execute(sa.text("SELECT id, username, full_name FROM users")).fetchall()
    existing_ws_owners = {
        row[0] for row in conn.execute(sa.text("SELECT DISTINCT owner_id FROM workspaces")).fetchall()
    }
    used_slugs = {
        row[0] for row in conn.execute(sa.text("SELECT slug FROM workspaces")).fetchall()
    }
    for uid, username, full_name in users:
        if uid in existing_ws_owners:
            continue
        base_slug = f"{username}-workspace"
        slug = base_slug
        idx = 1
        while slug in used_slugs:
            slug = f"{base_slug}-{idx}"
            idx += 1
        used_slugs.add(slug)
        first_name = (full_name or username or "My").split()[0]
        ws_id = str(uuid.uuid4())
        conn.execute(
            sa.text(
                "INSERT INTO workspaces (id, name, slug, description, icon_color, owner_id, created_at, updated_at) "
                "VALUES (:id, :name, :slug, :desc, :color, :owner_id, :ts, :ts)"
            ),
            {
                "id": ws_id,
                "name": f"{first_name}'s Workspace",
                "slug": slug,
                "desc": "Personal developer workspace",
                "color": "#6366f1",
                "owner_id": uid,
                "ts": now,
            },
        )
        conn.execute(
            sa.text(
                "INSERT INTO workspace_members (id, workspace_id, user_id, role, joined_at) "
                "VALUES (:id, :ws_id, :uid, 'owner', :ts)"
            ),
            {"id": str(uuid.uuid4()), "ws_id": ws_id, "uid": uid, "ts": now},
        )

    # 2. Ensure Editor role exists on every project (and return role lookup per project)
    proj_rows = conn.execute(sa.text("SELECT id, workspace_id, created_by_id FROM projects")).fetchall()
    proj_roles: dict[str, dict[str, str]] = {}
    for pid, _ws_id, _creator in proj_rows:
        roles = conn.execute(
            sa.text("SELECT id, slug FROM project_roles WHERE project_id = :pid"),
            {"pid": pid},
        ).fetchall()
        slug_map = {slug: rid for rid, slug in roles}
        if "editor" not in slug_map:
            ed_id = str(uuid.uuid4())
            conn.execute(
                sa.text(
                    "INSERT INTO project_roles (id, project_id, name, slug, color, is_system, is_owner, position, created_at, updated_at) "
                    "VALUES (:id, :pid, 'Editor', 'editor', '#0ea5e9', true, false, 2, :ts, :ts)"
                )
                if conn.dialect.name == "postgresql"
                else sa.text(
                    "INSERT INTO project_roles (id, project_id, name, slug, color, is_system, is_owner, position, created_at, updated_at) "
                    "VALUES (:id, :pid, 'Editor', 'editor', '#0ea5e9', 1, 0, 2, :ts, :ts)"
                ),
                {"id": ed_id, "pid": pid, "ts": now},
            )
            for perm, allowed in _EDITOR_PERMISSIONS.items():
                conn.execute(
                    sa.text(
                        "INSERT INTO role_permissions (id, role_id, permission, allowed) "
                        "VALUES (:id, :rid, :perm, :allowed)"
                    ),
                    {
                        "id": str(uuid.uuid4()),
                        "rid": ed_id,
                        "perm": perm,
                        "allowed": bool(allowed) if conn.dialect.name == "postgresql" else (1 if allowed else 0),
                    },
                )
            slug_map["editor"] = ed_id
        proj_roles[pid] = slug_map

    # 3. Migrate unambiguous accepted workspace_invitations -> project_members
    ws_projects: dict[str, list[str]] = {}
    for pid, ws_id, _ in proj_rows:
        ws_projects.setdefault(ws_id, []).append(pid)

    accepted_ws_invs = conn.execute(
        sa.text(
            "SELECT wi.workspace_id, u.id, wi.role "
            "FROM workspace_invitations wi "
            "JOIN users u ON LOWER(u.email) = LOWER(wi.email) "
            "WHERE wi.status = 'accepted'"
        )
    ).fetchall()
    for ws_id, uid, inv_role in accepted_ws_invs:
        pids = ws_projects.get(ws_id, [])
        if len(pids) != 1:
            # Ambiguous multi-project or empty workspace: never grant broad project access
            continue
        pid = pids[0]
        exists_pm = conn.execute(
            sa.text(
                "SELECT id FROM project_members WHERE project_id = :pid AND user_id = :uid"
            ),
            {"pid": pid, "uid": uid},
        ).fetchone()
        if not exists_pm:
            target_slug = "admin" if inv_role == "admin" else "editor"
            rid = proj_roles.get(pid, {}).get(target_slug)
            conn.execute(
                sa.text(
                    "INSERT INTO project_members (id, project_id, user_id, role, role_id, added_at) "
                    "VALUES (:id, :pid, :uid, :role, :rid, :ts)"
                ),
                {
                    "id": str(uuid.uuid4()),
                    "pid": pid,
                    "uid": uid,
                    "role": target_slug,
                    "rid": rid,
                    "ts": now,
                },
            )

    # 4. Revoke any remaining pending workspace-wide invitations
    conn.execute(
        sa.text("UPDATE workspace_invitations SET status = 'revoked' WHERE status = 'pending'")
    )

    # 5. Enforce 1-owner private workspaces: remove non-owner workspace_members
    conn.execute(
        sa.text(
            "DELETE FROM workspace_members "
            "WHERE user_id <> (SELECT w.owner_id FROM workspaces w WHERE w.id = workspace_members.workspace_id)"
        )
    )

    # Ensure every workspace owner has an 'owner' row in workspace_members
    ws_rows = conn.execute(sa.text("SELECT id, owner_id FROM workspaces")).fetchall()
    for ws_id, owner_id in ws_rows:
        existing_owner_row = conn.execute(
            sa.text(
                "SELECT id FROM workspace_members WHERE workspace_id = :ws_id AND user_id = :uid"
            ),
            {"ws_id": ws_id, "uid": owner_id},
        ).fetchone()
        if not existing_owner_row:
            conn.execute(
                sa.text(
                    "INSERT INTO workspace_members (id, workspace_id, user_id, role, joined_at) "
                    "VALUES (:id, :ws_id, :uid, 'owner', :ts)"
                ),
                {"id": str(uuid.uuid4()), "ws_id": ws_id, "uid": owner_id, "ts": now},
            )

    # 6. Apply Supabase RLS policies automatically when PostgreSQL has auth schema
    if conn.dialect.name == "postgresql":
        has_auth_uid = conn.execute(
            sa.text(
                "SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace "
                "WHERE n.nspname = 'auth' AND p.proname = 'uid')"
            )
        ).scalar()
        if has_auth_uid:
            rls_path = Path(__file__).resolve().parents[2] / "supabase" / "rls_policies.sql"
            if rls_path.exists():
                conn.exec_driver_sql(rls_path.read_text(encoding="utf-8"))


def downgrade() -> None:
    pass
