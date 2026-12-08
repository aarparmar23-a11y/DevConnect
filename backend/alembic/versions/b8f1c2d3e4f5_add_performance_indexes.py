"""add_performance_indexes

Revision ID: b8f1c2d3e4f5
Revises: a70e4bcdf0e2
Create Date: 2026-12-08 22:55:00.000000

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = "b8f1c2d3e4f5"
down_revision: Union[str, None] = "a70e4bcdf0e2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


_INDEXES: list[tuple[str, str, list[str]]] = [
    ("ix_notifications_user_read_created", "notifications", ["user_id", "is_read", "created_at"]),
    ("ix_activity_logs_ws_created", "activity_logs", ["workspace_id", "created_at"]),
    ("ix_activity_logs_proj_created", "activity_logs", ["project_id", "created_at"]),
    ("ix_tasks_proj_status_pos", "tasks", ["project_id", "status", "position"]),
    ("ix_task_comments_task_created", "task_comments", ["task_id", "created_at"]),
    ("ix_ws_invites_email_status", "workspace_invitations", ["email", "status", "created_at"]),
    ("ix_proj_invites_user_status", "project_invitations", ["invited_user_id", "status"]),
]


def upgrade() -> None:
    for idx_name, table_name, columns in _INDEXES:
        op.create_index(idx_name, table_name, columns, unique=False, if_not_exists=True)


def downgrade() -> None:
    for idx_name, table_name, _ in reversed(_INDEXES):
        op.drop_index(idx_name, table_name=table_name, if_exists=True)
