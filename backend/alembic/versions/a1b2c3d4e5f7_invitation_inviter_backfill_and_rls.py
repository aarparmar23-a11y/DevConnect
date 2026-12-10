"""invitation_inviter_backfill_and_rls

Revision ID: a1b2c3d4e5f7
Revises: f3a4b5c6d7e8
Create Date: 2026-12-10 15:40:00.000000

Ensures project_invitations and invitation notifications retain valid inviter /
actor references for historical records, indexes project_invitations.inviter_id,
and refreshes Supabase PostgreSQL RLS policies for secure inviter profile lookup.
"""
from pathlib import Path
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a1b2c3d4e5f7"
down_revision: Union[str, None] = "f3a4b5c6d7e8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)

    # 1. Index project_invitations.inviter_id for fast inviter joins & RLS filters
    existing_indexes = {
        idx["name"] for idx in inspector.get_indexes("project_invitations")
    }
    if "ix_proj_invites_inviter_id" not in existing_indexes:
        op.create_index(
            "ix_proj_invites_inviter_id",
            "project_invitations",
            ["inviter_id"],
            unique=False,
        )

    # 2. Link legacy email-only project invitations to matching registered users
    unlinked_invs = conn.execute(
        sa.text(
            "SELECT id, invited_email FROM project_invitations "
            "WHERE invited_user_id IS NULL AND invited_email IS NOT NULL"
        )
    ).fetchall()
    for inv_id, email in unlinked_invs:
        u_row = conn.execute(
            sa.text("SELECT id, username FROM users WHERE LOWER(email) = LOWER(:em) LIMIT 1"),
            {"em": email.strip()},
        ).fetchone()
        if u_row:
            conn.execute(
                sa.text(
                    "UPDATE project_invitations "
                    "SET invited_user_id = :uid, invited_username = COALESCE(invited_username, :uname) "
                    "WHERE id = :iid"
                ),
                {"uid": u_row[0], "uname": u_row[1], "iid": inv_id},
            )

    # 3. Backfill missing or orphaned inviter_id from activity logs -> project creator -> workspace owner
    bad_inviters = conn.execute(
        sa.text(
            "SELECT pi.id, pi.project_id, pi.workspace_id "
            "FROM project_invitations pi "
            "LEFT JOIN users u ON u.id = pi.inviter_id "
            "WHERE pi.inviter_id IS NULL OR u.id IS NULL"
        )
    ).fetchall()
    for inv_id, proj_id, ws_id in bad_inviters:
        actor_row = conn.execute(
            sa.text(
                "SELECT actor_id FROM activity_logs "
                "WHERE entity_type = 'invitation' AND entity_id = :eid AND actor_id IS NOT NULL "
                "ORDER BY created_at DESC LIMIT 1"
            ),
            {"eid": inv_id},
        ).fetchone()
        fallback_uid = actor_row[0] if actor_row else None
        if not fallback_uid:
            p_row = conn.execute(
                sa.text("SELECT created_by_id FROM projects WHERE id = :pid"),
                {"pid": proj_id},
            ).fetchone()
            fallback_uid = p_row[0] if p_row and p_row[0] else None
        if not fallback_uid:
            w_row = conn.execute(
                sa.text("SELECT owner_id FROM workspaces WHERE id = :ws_id"),
                {"ws_id": ws_id},
            ).fetchone()
            fallback_uid = w_row[0] if w_row else None
        if fallback_uid:
            conn.execute(
                sa.text("UPDATE project_invitations SET inviter_id = :uid WHERE id = :iid"),
                {"uid": fallback_uid, "iid": inv_id},
            )

    # 4. Backfill actor_id on legacy invitation notifications missing an actor
    legacy_notifs = conn.execute(
        sa.text(
            "SELECT id, project_id, link FROM notifications "
            "WHERE type = 'invitation' AND actor_id IS NULL"
        )
    ).fetchall()
    for nid, proj_id, link in legacy_notifs:
        recovered_actor = None
        if link and "/project-invite/" in link:
            token = link.split("/project-invite/", 1)[1].split("?", 1)[0].strip("/")
            inv_row = conn.execute(
                sa.text("SELECT inviter_id FROM project_invitations WHERE token = :tok LIMIT 1"),
                {"tok": token},
            ).fetchone()
            if inv_row and inv_row[0]:
                recovered_actor = inv_row[0]
        if not recovered_actor and proj_id:
            p_row = conn.execute(
                sa.text(
                    "SELECT COALESCE(p.created_by_id, w.owner_id) "
                    "FROM projects p LEFT JOIN workspaces w ON w.id = p.workspace_id "
                    "WHERE p.id = :pid"
                ),
                {"pid": proj_id},
            ).fetchone()
            if p_row and p_row[0]:
                recovered_actor = p_row[0]
        if recovered_actor:
            conn.execute(
                sa.text("UPDATE notifications SET actor_id = :aid WHERE id = :nid"),
                {"aid": recovered_actor, "nid": nid},
            )

    # 5. Refresh Supabase PostgreSQL RLS policies if running against Postgres with auth schema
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
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    existing_indexes = {
        idx["name"] for idx in inspector.get_indexes("project_invitations")
    }
    if "ix_proj_invites_inviter_id" in existing_indexes:
        op.drop_index("ix_proj_invites_inviter_id", table_name="project_invitations")
