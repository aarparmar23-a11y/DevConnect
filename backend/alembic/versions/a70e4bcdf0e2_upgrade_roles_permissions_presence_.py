"""upgrade_roles_permissions_presence_invitations

Revision ID: a70e4bcdf0e2
Revises: e6687cf4d49f
Create Date: 2026-12-05 19:18:29.056382

"""
from datetime import datetime, timezone
from typing import Sequence, Union
import uuid

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a70e4bcdf0e2'
down_revision: Union[str, None] = 'e6687cf4d49f'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


ALL_PERMISSIONS = [
    "view_project",
    "view_tasks",
    "create_tasks",
    "edit_own_tasks",
    "edit_all_tasks",
    "delete_tasks",
    "change_task_status",
    "assign_tasks",
    "view_files",
    "upload_files",
    "download_files",
    "delete_files",
    "send_messages",
    "edit_own_messages",
    "delete_messages",
    "comment_on_tasks",
    "manage_labels",
    "invite_members",
    "remove_members",
    "manage_roles",
    "manage_project_settings",
]

DEFAULT_ROLE_DEFS = [
    ("Owner", "owner", "#7c3aed", True, True, 0, {p: True for p in ALL_PERMISSIONS}),
    ("Admin", "admin", "#6366f1", True, False, 1, {**{p: True for p in ALL_PERMISSIONS}, "manage_roles": False}),
    ("Developer", "developer", "#10b981", False, False, 2, {
        "view_project": True, "view_tasks": True, "create_tasks": True, "edit_own_tasks": True,
        "edit_all_tasks": False, "delete_tasks": False, "change_task_status": True, "assign_tasks": True,
        "view_files": True, "upload_files": True, "download_files": True, "delete_files": False,
        "send_messages": True, "edit_own_messages": True, "delete_messages": False, "comment_on_tasks": True,
        "manage_labels": False, "invite_members": False, "remove_members": False, "manage_roles": False,
        "manage_project_settings": False,
    }),
    ("Designer", "designer", "#ec4899", False, False, 3, {
        "view_project": True, "view_tasks": True, "create_tasks": True, "edit_own_tasks": True,
        "edit_all_tasks": False, "delete_tasks": False, "change_task_status": True, "assign_tasks": False,
        "view_files": True, "upload_files": True, "download_files": True, "delete_files": False,
        "send_messages": True, "edit_own_messages": True, "delete_messages": False, "comment_on_tasks": True,
        "manage_labels": False, "invite_members": False, "remove_members": False, "manage_roles": False,
        "manage_project_settings": False,
    }),
    ("Tester", "tester", "#f59e0b", False, False, 4, {
        "view_project": True, "view_tasks": True, "create_tasks": True, "edit_own_tasks": True,
        "edit_all_tasks": False, "delete_tasks": False, "change_task_status": True, "assign_tasks": False,
        "view_files": True, "upload_files": True, "download_files": True, "delete_files": False,
        "send_messages": True, "edit_own_messages": True, "delete_messages": False, "comment_on_tasks": True,
        "manage_labels": False, "invite_members": False, "remove_members": False, "manage_roles": False,
        "manage_project_settings": False,
    }),
    ("Member", "member", "#3b82f6", False, False, 5, {
        "view_project": True, "view_tasks": True, "create_tasks": False, "edit_own_tasks": False,
        "edit_all_tasks": False, "delete_tasks": False, "change_task_status": False, "assign_tasks": False,
        "view_files": True, "upload_files": False, "download_files": True, "delete_files": False,
        "send_messages": True, "edit_own_messages": True, "delete_messages": False, "comment_on_tasks": True,
        "manage_labels": False, "invite_members": False, "remove_members": False, "manage_roles": False,
        "manage_project_settings": False,
    }),
    ("Viewer", "viewer", "#64748b", False, False, 6, {
        "view_project": True, "view_tasks": True, "create_tasks": False, "edit_own_tasks": False,
        "edit_all_tasks": False, "delete_tasks": False, "change_task_status": False, "assign_tasks": False,
        "view_files": True, "upload_files": False, "download_files": True, "delete_files": False,
        "send_messages": False, "edit_own_messages": False, "delete_messages": False, "comment_on_tasks": False,
        "manage_labels": False, "invite_members": False, "remove_members": False, "manage_roles": False,
        "manage_project_settings": False,
    }),
]


def upgrade() -> None:
    op.create_table(
        'user_presence',
        sa.Column('user_id', sa.String(length=36), nullable=False),
        sa.Column('manual_status', sa.String(length=20), nullable=False),
        sa.Column('is_online', sa.Boolean(), nullable=False),
        sa.Column('last_seen_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('user_id'),
    )
    op.create_table(
        'project_roles',
        sa.Column('project_id', sa.String(length=36), nullable=False),
        sa.Column('name', sa.String(length=64), nullable=False),
        sa.Column('slug', sa.String(length=64), nullable=False),
        sa.Column('color', sa.String(length=32), nullable=False),
        sa.Column('is_system', sa.Boolean(), nullable=False),
        sa.Column('is_owner', sa.Boolean(), nullable=False),
        sa.Column('position', sa.Integer(), nullable=False),
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('project_id', 'name', name='uq_project_role_name'),
    )
    with op.batch_alter_table('project_roles', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_project_roles_project_id'), ['project_id'], unique=False)

    op.create_table(
        'project_invitations',
        sa.Column('project_id', sa.String(length=36), nullable=False),
        sa.Column('workspace_id', sa.String(length=36), nullable=False),
        sa.Column('inviter_id', sa.String(length=36), nullable=False),
        sa.Column('invited_user_id', sa.String(length=36), nullable=True),
        sa.Column('invited_email', sa.String(length=255), nullable=True),
        sa.Column('invited_username', sa.String(length=64), nullable=True),
        sa.Column('role_id', sa.String(length=36), nullable=True),
        sa.Column('role_name', sa.String(length=64), nullable=False),
        sa.Column('token', sa.String(length=128), nullable=False),
        sa.Column('status', sa.String(length=20), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.ForeignKeyConstraint(['invited_user_id'], ['users.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['inviter_id'], ['users.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['role_id'], ['project_roles.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    with op.batch_alter_table('project_invitations', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_project_invitations_invited_email'), ['invited_email'], unique=False)
        batch_op.create_index(batch_op.f('ix_project_invitations_invited_user_id'), ['invited_user_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_project_invitations_invited_username'), ['invited_username'], unique=False)
        batch_op.create_index(batch_op.f('ix_project_invitations_project_id'), ['project_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_project_invitations_token'), ['token'], unique=True)
        batch_op.create_index(batch_op.f('ix_project_invitations_workspace_id'), ['workspace_id'], unique=False)

    op.create_table(
        'role_permissions',
        sa.Column('role_id', sa.String(length=36), nullable=False),
        sa.Column('permission', sa.String(length=64), nullable=False),
        sa.Column('allowed', sa.Boolean(), nullable=False),
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.ForeignKeyConstraint(['role_id'], ['project_roles.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('role_id', 'permission', name='uq_role_permission'),
    )
    with op.batch_alter_table('role_permissions', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_role_permissions_role_id'), ['role_id'], unique=False)

    with op.batch_alter_table('project_members', schema=None) as batch_op:
        batch_op.add_column(sa.Column('role_id', sa.String(length=36), nullable=True))
        batch_op.alter_column(
            'role',
            existing_type=sa.VARCHAR(length=20),
            type_=sa.String(length=64),
            existing_nullable=False,
        )
        batch_op.create_index(batch_op.f('ix_project_members_role_id'), ['role_id'], unique=False)
        batch_op.create_foreign_key(
            'fk_project_members_role_id', 'project_roles', ['role_id'], ['id'], ondelete='SET NULL'
        )

    conn = op.get_bind()

    # Deduplicate any pre-existing task_labels with identical (project_id, name) before unique constraint
    existing_labels = conn.execute(
        sa.text("SELECT id, project_id, name FROM task_labels ORDER BY project_id, name, id")
    ).fetchall()
    seen_labels: set[tuple[str, str]] = set()
    for lb_id, pid, lb_name in existing_labels:
        key = (pid, lb_name)
        if key in seen_labels:
            conn.execute(sa.text("DELETE FROM task_labels WHERE id = :id"), {"id": lb_id})
        else:
            seen_labels.add(key)

    with op.batch_alter_table('task_labels', schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                'created_at',
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.text('CURRENT_TIMESTAMP'),
            )
        )
        batch_op.create_unique_constraint('uq_project_label_name', ['project_id', 'name'])

    # --- Data Backfill for existing records ---
    now = datetime.now(timezone.utc)

    # 1. Backfill user_presence
    users = conn.execute(sa.text("SELECT id, presence_status FROM users")).fetchall()
    for uid, pstatus in users:
        mapped_status = "away" if pstatus == "idle" else (pstatus or "online")
        conn.execute(
            sa.text(
                "INSERT INTO user_presence (user_id, manual_status, is_online, last_seen_at, updated_at) "
                "VALUES (:uid, :ms, :online, :ts, :ts)"
            ),
            {"uid": uid, "ms": mapped_status, "online": False, "ts": now},
        )

    # 2. Backfill default roles & permissions for existing projects
    projects = conn.execute(sa.text("SELECT id, created_by_id FROM projects")).fetchall()
    for proj_id, created_by_id in projects:
        role_id_by_slug = {}
        for name, slug, color, is_sys, is_own, pos, perms in DEFAULT_ROLE_DEFS:
            rid = str(uuid.uuid4())
            role_id_by_slug[slug] = rid
            conn.execute(
                sa.text(
                    "INSERT INTO project_roles (id, project_id, name, slug, color, is_system, is_owner, position, created_at, updated_at) "
                    "VALUES (:id, :pid, :name, :slug, :color, :is_sys, :is_own, :pos, :ts, :ts)"
                ),
                {
                    "id": rid,
                    "pid": proj_id,
                    "name": name,
                    "slug": slug,
                    "color": color,
                    "is_sys": is_sys,
                    "is_own": is_own,
                    "pos": pos,
                    "ts": now,
                },
            )
            for perm, allowed in perms.items():
                conn.execute(
                    sa.text(
                        "INSERT INTO role_permissions (id, role_id, permission, allowed) "
                        "VALUES (:id, :rid, :perm, :allowed)"
                    ),
                    {"id": str(uuid.uuid4()), "rid": rid, "perm": perm, "allowed": allowed},
                )

        members = conn.execute(
            sa.text("SELECT id, user_id, role FROM project_members WHERE project_id = :pid"),
            {"pid": proj_id},
        ).fetchall()
        for pm_id, uid, legacy_role in members:
            if legacy_role == "lead":
                target_slug = "owner" if uid == created_by_id else "admin"
            elif legacy_role == "viewer":
                target_slug = "viewer"
            elif legacy_role in role_id_by_slug:
                target_slug = legacy_role
            else:
                target_slug = "developer"
            conn.execute(
                sa.text("UPDATE project_members SET role_id = :rid, role = :slug WHERE id = :pmid"),
                {"rid": role_id_by_slug[target_slug], "slug": target_slug, "pmid": pm_id},
            )

    # 3. Enable Supabase PostgreSQL Row Level Security (RLS) on production Postgres
    if conn.dialect.name == "postgresql":
        rls_tables = [
            "users",
            "user_presence",
            "workspaces",
            "workspace_members",
            "projects",
            "project_members",
            "project_roles",
            "role_permissions",
            "project_invitations",
            "tasks",
            "task_labels",
            "task_comments",
            "file_items",
            "file_permissions",
            "folders",
            "channels",
            "messages",
            "notifications",
        ]
        for tbl in rls_tables:
            op.execute(sa.text(f"ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY"))
            # Deny unauthenticated anon/authenticated PostgREST access when Supabase roles exist
            op.execute(
                sa.text(
                    f"DO $$ BEGIN "
                    f"IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon', 'authenticated')) "
                    f"AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = '{tbl}' AND policyname = 'deny_public_postgrest_{tbl}') THEN "
                    f"CREATE POLICY deny_public_postgrest_{tbl} ON {tbl} FOR ALL TO anon, authenticated USING (false) WITH CHECK (false); "
                    f"END IF; "
                    f"END $$;"
                )
            )


def downgrade() -> None:
    conn = op.get_bind()
    if conn.dialect.name == "postgresql":
        for tbl in [
            "users", "user_presence", "workspaces", "workspace_members", "projects",
            "project_members", "project_roles", "role_permissions", "project_invitations",
            "tasks", "task_labels", "task_comments", "file_items", "file_permissions",
            "folders", "channels", "messages", "notifications",
        ]:
            op.execute(sa.text(f"DROP POLICY IF EXISTS deny_public_postgrest_{tbl} ON {tbl}"))
            op.execute(sa.text(f"ALTER TABLE {tbl} DISABLE ROW LEVEL SECURITY"))

    with op.batch_alter_table('task_labels', schema=None) as batch_op:
        batch_op.drop_constraint('uq_project_label_name', type_='unique')
        batch_op.drop_column('created_at')

    with op.batch_alter_table('project_members', schema=None) as batch_op:
        batch_op.drop_constraint('fk_project_members_role_id', type_='foreignkey')
        batch_op.drop_index(batch_op.f('ix_project_members_role_id'))
        batch_op.alter_column(
            'role',
            existing_type=sa.String(length=64),
            type_=sa.VARCHAR(length=20),
            existing_nullable=False,
        )
        batch_op.drop_column('role_id')

    with op.batch_alter_table('role_permissions', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_role_permissions_role_id'))

    op.drop_table('role_permissions')
    with op.batch_alter_table('project_invitations', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_project_invitations_workspace_id'))
        batch_op.drop_index(batch_op.f('ix_project_invitations_token'))
        batch_op.drop_index(batch_op.f('ix_project_invitations_project_id'))
        batch_op.drop_index(batch_op.f('ix_project_invitations_invited_username'))
        batch_op.drop_index(batch_op.f('ix_project_invitations_invited_user_id'))
        batch_op.drop_index(batch_op.f('ix_project_invitations_invited_email'))

    op.drop_table('project_invitations')
    with op.batch_alter_table('project_roles', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_project_roles_project_id'))

    op.drop_table('project_roles')
    op.drop_table('user_presence')
