from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class UserSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: EmailStr
    username: str
    full_name: str
    avatar_url: Optional[str] = None
    role_title: Optional[str] = None
    status_text: Optional[str] = None
    presence_status: str = "online"


class UserSearchResultOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    username: str
    full_name: str
    avatar_url: Optional[str] = None
    role_title: Optional[str] = None
    presence_status: str = "online"


class UserProfileOut(UserSummary):
    cover_url: Optional[str] = None
    bio: Optional[str] = None
    department: Optional[str] = None
    location: Optional[str] = None
    show_email: bool = False
    theme_preference: str = "system"
    is_active: bool = True
    created_at: datetime


class UserUpdateIn(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    username: Optional[str] = Field(default=None, min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    avatar_url: Optional[str] = Field(default=None, max_length=500)
    cover_url: Optional[str] = Field(default=None, max_length=500)
    bio: Optional[str] = Field(default=None, max_length=1000)
    role_title: Optional[str] = Field(default=None, max_length=100)
    department: Optional[str] = Field(default=None, max_length=100)
    location: Optional[str] = Field(default=None, max_length=120)
    status_text: Optional[str] = Field(default=None, max_length=140)
    show_email: Optional[bool] = None
    presence_status: Optional[str] = Field(default=None, pattern=r"^(online|away|busy|dnd|offline|idle)$")
    theme_preference: Optional[str] = Field(default=None, pattern=r"^(system|dark|light)$")


class ProfilePublicUserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    username: str
    full_name: str
    email: Optional[EmailStr] = None
    avatar_url: Optional[str] = None
    cover_url: Optional[str] = None
    bio: Optional[str] = None
    role_title: Optional[str] = None
    department: Optional[str] = None
    location: Optional[str] = None
    status_text: Optional[str] = None
    show_email: bool = False
    presence_status: str = "online"
    created_at: datetime


class ProfileWorkspaceOut(BaseModel):
    id: str
    name: str
    slug: str
    description: Optional[str] = None
    icon_color: str
    role: str
    joined_at: datetime


class ProfileProjectOut(BaseModel):
    id: str
    workspace_id: str
    workspace_name: str
    name: str
    key: str
    description: Optional[str] = None
    color: str
    status: str
    role_name: Optional[str] = None
    role_color: Optional[str] = None
    member_count: int = 0
    task_count: int = 0
    updated_at: datetime


class ProfileTaskOut(BaseModel):
    id: str
    project_id: str
    project_name: str
    project_key: str
    title: str
    status: str
    priority: str
    due_date: Optional[datetime] = None
    labels: List[str] = []
    updated_at: datetime
    created_at: datetime


class ProfileStatsOut(BaseModel):
    project_count: int = 0
    task_count: int = 0
    completed_task_count: int = 0
    active_task_count: int = 0
    activity_count: int = 0


class UserProfileDetailOut(BaseModel):
    user: ProfilePublicUserOut
    is_self: bool = False
    current_workspace: Optional[ProfileWorkspaceOut] = None
    workspaces: List[ProfileWorkspaceOut] = []
    projects: List[ProfileProjectOut] = []
    tasks: List[ProfileTaskOut] = []
    activities: List["ActivityLogOut"] = []
    stats: ProfileStatsOut


class UsernameAvailabilityOut(BaseModel):
    username: str
    available: bool
    message: str


class RegisterIn(BaseModel):
    email: EmailStr
    username: str = Field(min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    full_name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=8, max_length=128)


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class RefreshIn(BaseModel):
    refresh_token: str


class TokenPairOut(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    user: UserProfileOut


class PasswordResetRequestIn(BaseModel):
    email: EmailStr


class PasswordResetConfirmIn(BaseModel):
    token: str
    new_password: str = Field(min_length=8, max_length=128)


class WorkspaceCreateIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: Optional[str] = Field(default=None, max_length=1000)
    icon_color: str = Field(default="#6366f1", max_length=32)


class WorkspaceUpdateIn(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    description: Optional[str] = Field(default=None, max_length=1000)
    icon_color: Optional[str] = Field(default=None, max_length=32)


class WorkspaceMemberOut(BaseModel):
    id: str
    workspace_id: str
    user_id: str
    role: str
    joined_at: datetime
    user: UserSummary


class WorkspaceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    slug: str
    description: Optional[str] = None
    icon_color: str
    owner_id: str
    created_at: datetime
    current_user_role: Optional[str] = None
    member_count: int = 0
    project_count: int = 0


class WorkspaceInviteIn(BaseModel):
    identifier: Optional[str] = Field(default=None, max_length=255)
    username: Optional[str] = Field(default=None, max_length=64)
    email: Optional[EmailStr] = None
    role: str = Field(default="member", pattern=r"^(admin|member)$")


class WorkspaceInvitationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    workspace_id: str
    workspace_name: Optional[str] = None
    email: EmailStr
    role: str
    token: str
    status: str
    expires_at: datetime
    created_at: datetime


class MemberRoleUpdateIn(BaseModel):
    role: str = Field(pattern=r"^(admin|member)$")


class ProjectCreateIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    key: str = Field(min_length=2, max_length=16, pattern=r"^[A-Za-z0-9]+$")
    description: Optional[str] = Field(default=None, max_length=2000)
    readme: Optional[str] = None
    color: str = Field(default="#3b82f6", max_length=32)


class ProjectUpdateIn(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    description: Optional[str] = Field(default=None, max_length=2000)
    readme: Optional[str] = None
    color: Optional[str] = Field(default=None, max_length=32)
    status: Optional[str] = Field(default=None, pattern=r"^(active|archived)$")


class ProjectMemberOut(BaseModel):
    id: str
    project_id: str
    user_id: str
    role: str
    role_id: Optional[str] = None
    role_name: Optional[str] = None
    role_color: Optional[str] = None
    added_at: datetime
    user: UserSummary


class ProjectMemberAddIn(BaseModel):
    user_id: str
    role: Optional[str] = None
    role_id: Optional[str] = None


class ProjectMemberRoleUpdateIn(BaseModel):
    role_id: str


class ProjectRoleOut(BaseModel):
    id: str
    project_id: str
    name: str
    slug: str
    color: str
    is_system: bool
    is_owner: bool
    position: int
    permissions: Dict[str, bool]
    member_count: int = 0


class ProjectRoleCreateIn(BaseModel):
    name: str = Field(min_length=2, max_length=64)
    color: str = Field(default="#7c3aed", max_length=32)
    permissions: Optional[Dict[str, bool]] = None
    copy_from_role_id: Optional[str] = None


class ProjectRoleUpdateIn(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=64)
    color: Optional[str] = Field(default=None, max_length=32)
    permissions: Optional[Dict[str, bool]] = None


class ProjectInvitationCreateIn(BaseModel):
    identifier: Optional[str] = Field(default=None, max_length=255)
    user_id: Optional[str] = None
    email: Optional[EmailStr] = None
    username: Optional[str] = None
    role_id: Optional[str] = None


class ProjectInvitationOut(BaseModel):
    id: str
    project_id: str
    project_name: Optional[str] = None
    workspace_id: str
    inviter_id: Optional[str] = None
    invited_user_id: Optional[str] = None
    invited_username: Optional[str] = None
    invited_email: Optional[str] = None
    role_id: Optional[str] = None
    role_name: str
    token: str
    status: str
    expires_at: datetime
    created_at: datetime
    inviter: Optional[UserSummary] = None
    invited_user: Optional[UserSearchResultOut] = None


class ProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    workspace_id: str
    name: str
    key: str
    description: Optional[str] = None
    readme: Optional[str] = None
    color: str
    status: str
    created_by_id: Optional[str] = None
    owner_id: Optional[str] = None
    owner_name: Optional[str] = None
    owner_username: Optional[str] = None
    owner_avatar_url: Optional[str] = None
    is_shared: bool = False
    created_at: datetime
    updated_at: datetime
    member_count: int = 0
    task_count: int = 0
    channel_count: int = 0
    current_user_role_name: Optional[str] = None
    current_user_role_color: Optional[str] = None
    current_user_permissions: List[str] = []


class ActivityLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    workspace_id: str
    project_id: Optional[str] = None
    actor_id: Optional[str] = None
    actor: Optional[UserSummary] = None
    action_type: str
    summary: str
    entity_type: Optional[str] = None
    entity_id: Optional[str] = None
    metadata_json: Optional[Dict[str, Any]] = None
    created_at: datetime
