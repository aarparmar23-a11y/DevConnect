from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.core import UserSearchResultOut, UserSummary


# --- Chat ---
class ChannelCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=80, pattern=r"^[a-z0-9-]+$")
    topic: Optional[str] = Field(default=None, max_length=255)
    is_private: bool = False


class ChannelOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    workspace_id: str
    project_id: Optional[str] = None
    name: str
    topic: Optional[str] = None
    is_private: bool
    created_at: datetime
    unread_count: int = 0


class DMThreadCreateIn(BaseModel):
    workspace_id: Optional[str] = None
    recipient_id: str


class DMThreadOut(BaseModel):
    id: str
    workspace_id: Optional[str] = None
    other_user: UserSearchResultOut
    created_at: datetime
    unread_count: int = 0
    last_message_preview: Optional[str] = None


class ReactionSummary(BaseModel):
    emoji: str
    count: int
    user_ids: List[str]


class AttachmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    file_id: Optional[str] = None
    filename: str
    content_type: str
    size_bytes: int


class ReplyPreviewOut(BaseModel):
    id: str
    sender_name: str
    content: str


class MessageOut(BaseModel):
    id: str
    workspace_id: Optional[str] = None
    channel_id: Optional[str] = None
    dm_thread_id: Optional[str] = None
    sender_id: str
    sender: UserSummary
    content: str
    reply_to_id: Optional[str] = None
    reply_preview: Optional[ReplyPreviewOut] = None
    is_edited: bool
    created_at: datetime
    updated_at: datetime
    reactions: List[ReactionSummary] = []
    attachments: List[AttachmentOut] = []


class MessageCreateIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    reply_to_id: Optional[str] = None
    attachment_file_ids: List[str] = []


class MessageUpdateIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)


class ReactionToggleIn(BaseModel):
    emoji: str = Field(min_length=1, max_length=32)


# --- Files ---
class FolderCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    parent_id: Optional[str] = None


class FolderRenameIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)


class FolderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    workspace_id: str
    project_id: str
    parent_id: Optional[str] = None
    name: str
    created_by_id: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class FilePermissionIn(BaseModel):
    user_id: str
    access_level: str = Field(pattern=r"^(view|edit|admin)$")


class FilePermissionOut(BaseModel):
    id: str
    file_id: str
    user_id: str
    access_level: str
    user: UserSummary
    created_at: datetime


class FileUpdateIn(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=255)
    visibility: Optional[str] = Field(default=None, pattern=r"^(workspace|project|restricted)$")
    folder_id: Optional[str] = None


class FileItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    workspace_id: str
    project_id: str
    folder_id: Optional[str] = None
    name: str
    original_name: str
    mime_type: str
    size_bytes: int
    visibility: str
    uploaded_by_id: Optional[str] = None
    uploaded_by: Optional[UserSummary] = None
    created_at: datetime
    updated_at: datetime
    permissions: List[FilePermissionOut] = []


class FileActivityOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    file_id: Optional[str] = None
    file_name: str
    actor_id: Optional[str] = None
    actor: Optional[UserSummary] = None
    action: str
    details: Optional[str] = None
    created_at: datetime


# --- Tasks ---
class TaskCreateIn(BaseModel):
    title: str = Field(min_length=1, max_length=240)
    description: Optional[str] = None
    status: str = Field(default="backlog", pattern=r"^(backlog|todo|in_progress|review|done)$")
    priority: str = Field(default="medium", pattern=r"^(low|medium|high|urgent)$")
    assignee_id: Optional[str] = None
    due_date: Optional[datetime] = None
    labels: List[str] = []
    mentioned_user_ids: List[str] = []


class TaskUpdateIn(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=240)
    description: Optional[str] = None
    status: Optional[str] = Field(default=None, pattern=r"^(backlog|todo|in_progress|review|done)$")
    priority: Optional[str] = Field(default=None, pattern=r"^(low|medium|high|urgent)$")
    position: Optional[int] = None
    assignee_id: Optional[str] = None
    due_date: Optional[datetime] = None
    labels: Optional[List[str]] = None
    mentioned_user_ids: Optional[List[str]] = None


class TaskCommentCreateIn(BaseModel):
    content: str = Field(min_length=1, max_length=2000)
    mentioned_user_ids: List[str] = []


class TaskCommentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    task_id: str
    author_id: Optional[str] = None
    author: Optional[UserSummary] = None
    content: str
    mentioned_user_ids: List[str] = []
    created_at: datetime


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    workspace_id: str
    project_id: str
    title: str
    description: Optional[str] = None
    status: str
    priority: str
    position: int
    assignee_id: Optional[str] = None
    assignee: Optional[UserSummary] = None
    reporter_id: Optional[str] = None
    reporter: Optional[UserSummary] = None
    due_date: Optional[datetime] = None
    labels: List[str] = []
    mentioned_user_ids: List[str] = []
    comment_count: int = 0
    created_at: datetime
    updated_at: datetime


class TaskLabelCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    color: str = Field(default="#7c3aed", max_length=32)


class TaskLabelUpdateIn(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=40)
    color: Optional[str] = Field(default=None, max_length=32)


class TaskLabelOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    name: str
    color: str


# --- GitHub ---
class GitHubStatusOut(BaseModel):
    oauth_configured: bool
    connected: bool
    github_username: Optional[str] = None
    avatar_url: Optional[str] = None
    connected_at: Optional[datetime] = None
    setup_instructions: Optional[str] = None


class GitHubCallbackIn(BaseModel):
    code: str
    state: Optional[str] = None


class LinkRepoIn(BaseModel):
    full_name: str = Field(min_length=3, max_length=285, pattern=r"^[^/]+/[^/]+$")


class LinkedRepoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    owner: str
    repo_name: str
    full_name: str
    default_branch: str
    html_url: str
    description: Optional[str] = None
    is_private: bool
    last_synced_at: Optional[datetime] = None
    created_at: datetime


# --- Notifications & Search ---
class NotificationInvitationOut(BaseModel):
    id: str
    project_id: str
    project_name: Optional[str] = None
    role_name: str
    token: str
    status: str
    inviter_id: Optional[str] = None
    created_at: datetime
    expires_at: Optional[datetime] = None


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: str
    workspace_id: Optional[str] = None
    project_id: Optional[str] = None
    actor_id: Optional[str] = None
    actor: Optional[UserSummary] = None
    type: str
    title: str
    body: str
    link: Optional[str] = None
    invitation: Optional[NotificationInvitationOut] = None
    is_read: bool
    created_at: datetime


class SearchResultItem(BaseModel):
    kind: str  # project | message | task | file
    id: str
    title: str
    subtitle: Optional[str] = None
    project_id: Optional[str] = None
    workspace_id: str
    link: str
    created_at: Optional[datetime] = None


class GlobalSearchOut(BaseModel):
    query: str
    projects: List[SearchResultItem] = []
    messages: List[SearchResultItem] = []
    tasks: List[SearchResultItem] = []
    files: List[SearchResultItem] = []


class AIStatusOut(BaseModel):
    enabled: bool
    provider: str
    base_url: str
    model: str
    connected: bool
    available_models: List[str] = []
    capabilities: List[str] = []
    message: str


class AISummarizeIn(BaseModel):
    project_id: Optional[str] = None
    file_id: Optional[str] = None
    extra_context: Optional[Dict[str, Any]] = None
