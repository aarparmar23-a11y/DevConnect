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


class UserProfileOut(UserSummary):
    bio: Optional[str] = None
    theme_preference: str = "system"
    is_active: bool = True
    created_at: datetime


class UserUpdateIn(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    username: Optional[str] = Field(default=None, min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    avatar_url: Optional[str] = Field(default=None, max_length=500)
    bio: Optional[str] = Field(default=None, max_length=1000)
    role_title: Optional[str] = Field(default=None, max_length=100)
    status_text: Optional[str] = Field(default=None, max_length=140)
    presence_status: Optional[str] = Field(default=None, pattern=r"^(online|idle|dnd|offline)$")
    theme_preference: Optional[str] = Field(default=None, pattern=r"^(system|dark|light)$")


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
    email: EmailStr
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
    added_at: datetime
    user: UserSummary


class ProjectMemberAddIn(BaseModel):
    user_id: str
    role: str = Field(default="member", pattern=r"^(lead|member|viewer)$")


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
    created_at: datetime
    updated_at: datetime
    member_count: int = 0
    task_count: int = 0
    channel_count: int = 0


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
