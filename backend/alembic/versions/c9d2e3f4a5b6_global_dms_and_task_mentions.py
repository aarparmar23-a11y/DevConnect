"""global_dms_and_task_mentions

Revision ID: c9d2e3f4a5b6
Revises: b8f1c2d3e4f5
Create Date: 2026-12-09 15:40:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "c9d2e3f4a5b6"
down_revision: Union[str, None] = "b8f1c2d3e4f5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("direct_message_threads", schema=None) as batch_op:
        batch_op.alter_column(
            "workspace_id",
            existing_type=sa.String(length=36),
            nullable=True,
        )

    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.alter_column(
            "workspace_id",
            existing_type=sa.String(length=36),
            nullable=True,
        )

    op.create_index(
        "ix_dm_thread_users_pair",
        "direct_message_threads",
        ["user_a_id", "user_b_id"],
        unique=False,
        if_not_exists=True,
    )

    with op.batch_alter_table("tasks", schema=None) as batch_op:
        batch_op.add_column(sa.Column("mentioned_user_ids", sa.JSON(), nullable=True))

    with op.batch_alter_table("task_comments", schema=None) as batch_op:
        batch_op.add_column(sa.Column("mentioned_user_ids", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("task_comments", schema=None) as batch_op:
        batch_op.drop_column("mentioned_user_ids")

    with op.batch_alter_table("tasks", schema=None) as batch_op:
        batch_op.drop_column("mentioned_user_ids")

    op.drop_index("ix_dm_thread_users_pair", table_name="direct_message_threads", if_exists=True)

    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.alter_column(
            "workspace_id",
            existing_type=sa.String(length=36),
            nullable=False,
        )

    with op.batch_alter_table("direct_message_threads", schema=None) as batch_op:
        batch_op.alter_column(
            "workspace_id",
            existing_type=sa.String(length=36),
            nullable=False,
        )
