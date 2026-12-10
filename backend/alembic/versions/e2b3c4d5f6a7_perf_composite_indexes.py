"""add_composite_performance_indexes

Revision ID: e2b3c4d5f6a7
Revises: d1a2b3c4d5e6
Create Date: 2026-12-10 08:00:00.000000

"""
from typing import Sequence, Union

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e2b3c4d5f6a7"
down_revision: Union[str, None] = "d1a2b3c4d5e6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_index(
        "ix_messages_channel_sender_created",
        "messages",
        ["channel_id", "sender_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_messages_dm_sender_created",
        "messages",
        ["dm_thread_id", "sender_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_notifications_user_created",
        "notifications",
        ["user_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_ws_members_user_ws",
        "workspace_members",
        ["user_id", "workspace_id"],
        unique=False,
    )
    op.create_index(
        "ix_proj_members_user_proj",
        "project_members",
        ["user_id", "project_id"],
        unique=False,
    )
    op.create_index(
        "ix_activity_logs_actor_ws_created",
        "activity_logs",
        ["actor_id", "workspace_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_folders_proj_parent_name",
        "folders",
        ["project_id", "parent_id", "name"],
        unique=False,
    )
    op.create_index(
        "ix_file_items_proj_folder_created",
        "file_items",
        ["project_id", "folder_id", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_file_items_proj_folder_created", table_name="file_items")
    op.drop_index("ix_folders_proj_parent_name", table_name="folders")
    op.drop_index("ix_activity_logs_actor_ws_created", table_name="activity_logs")
    op.drop_index("ix_proj_members_user_proj", table_name="project_members")
    op.drop_index("ix_ws_members_user_ws", table_name="workspace_members")
    op.drop_index("ix_notifications_user_created", table_name="notifications")
    op.drop_index("ix_messages_dm_sender_created", table_name="messages")
    op.drop_index("ix_messages_channel_sender_created", table_name="messages")
