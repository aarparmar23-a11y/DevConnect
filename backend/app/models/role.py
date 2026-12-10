from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, UUIDMixin, utcnow


ALL_PERMISSIONS: list[str] = [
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

DEFAULT_ROLE_TEMPLATES: list[dict] = [
    {
        "name": "Owner",
        "slug": "owner",
        "color": "#7c3aed",
        "is_system": True,
        "is_owner": True,
        "position": 0,
        "permissions": {p: True for p in ALL_PERMISSIONS},
    },
    {
        "name": "Admin",
        "slug": "admin",
        "color": "#6366f1",
        "is_system": True,
        "is_owner": False,
        "position": 1,
        "permissions": {
            **{p: True for p in ALL_PERMISSIONS},
            "manage_roles": False,
        },
    },
    {
        "name": "Editor",
        "slug": "editor",
        "color": "#0ea5e9",
        "is_system": True,
        "is_owner": False,
        "position": 2,
        "permissions": {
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
        },
    },
    {
        "name": "Developer",
        "slug": "developer",
        "color": "#10b981",
        "is_system": False,
        "is_owner": False,
        "position": 3,
        "permissions": {
            "view_project": True,
            "view_tasks": True,
            "create_tasks": True,
            "edit_own_tasks": True,
            "edit_all_tasks": False,
            "delete_tasks": False,
            "change_task_status": True,
            "assign_tasks": True,
            "view_files": True,
            "upload_files": True,
            "download_files": True,
            "delete_files": False,
            "send_messages": True,
            "edit_own_messages": True,
            "delete_messages": False,
            "comment_on_tasks": True,
            "manage_labels": False,
            "invite_members": False,
            "remove_members": False,
            "manage_roles": False,
            "manage_project_settings": False,
        },
    },
    {
        "name": "Designer",
        "slug": "designer",
        "color": "#ec4899",
        "is_system": False,
        "is_owner": False,
        "position": 4,
        "permissions": {
            "view_project": True,
            "view_tasks": True,
            "create_tasks": True,
            "edit_own_tasks": True,
            "edit_all_tasks": False,
            "delete_tasks": False,
            "change_task_status": True,
            "assign_tasks": False,
            "view_files": True,
            "upload_files": True,
            "download_files": True,
            "delete_files": False,
            "send_messages": True,
            "edit_own_messages": True,
            "delete_messages": False,
            "comment_on_tasks": True,
            "manage_labels": False,
            "invite_members": False,
            "remove_members": False,
            "manage_roles": False,
            "manage_project_settings": False,
        },
    },
    {
        "name": "Tester",
        "slug": "tester",
        "color": "#f59e0b",
        "is_system": False,
        "is_owner": False,
        "position": 4,
        "permissions": {
            "view_project": True,
            "view_tasks": True,
            "create_tasks": True,
            "edit_own_tasks": True,
            "edit_all_tasks": False,
            "delete_tasks": False,
            "change_task_status": True,
            "assign_tasks": False,
            "view_files": True,
            "upload_files": True,
            "download_files": True,
            "delete_files": False,
            "send_messages": True,
            "edit_own_messages": True,
            "delete_messages": False,
            "comment_on_tasks": True,
            "manage_labels": False,
            "invite_members": False,
            "remove_members": False,
            "manage_roles": False,
            "manage_project_settings": False,
        },
    },
    {
        "name": "Member",
        "slug": "member",
        "color": "#3b82f6",
        "is_system": False,
        "is_owner": False,
        "position": 5,
        "permissions": {
            "view_project": True,
            "view_tasks": True,
            "create_tasks": False,
            "edit_own_tasks": False,
            "edit_all_tasks": False,
            "delete_tasks": False,
            "change_task_status": False,
            "assign_tasks": False,
            "view_files": True,
            "upload_files": False,
            "download_files": True,
            "delete_files": False,
            "send_messages": True,
            "edit_own_messages": True,
            "delete_messages": False,
            "comment_on_tasks": True,
            "manage_labels": False,
            "invite_members": False,
            "remove_members": False,
            "manage_roles": False,
            "manage_project_settings": False,
        },
    },
    {
        "name": "Viewer",
        "slug": "viewer",
        "color": "#64748b",
        "is_system": True,
        "is_owner": False,
        "position": 7,
        "permissions": {
            "view_project": True,
            "view_tasks": True,
            "create_tasks": False,
            "edit_own_tasks": False,
            "edit_all_tasks": False,
            "delete_tasks": False,
            "change_task_status": False,
            "assign_tasks": False,
            "view_files": True,
            "upload_files": False,
            "download_files": True,
            "delete_files": False,
            "send_messages": False,
            "edit_own_messages": False,
            "delete_messages": False,
            "comment_on_tasks": False,
            "manage_labels": False,
            "invite_members": False,
            "remove_members": False,
            "manage_roles": False,
            "manage_project_settings": False,
        },
    },
]


class ProjectRole(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "project_roles"
    __table_args__ = (UniqueConstraint("project_id", "name", name="uq_project_role_name"),)

    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    slug: Mapped[str] = mapped_column(String(64), nullable=False)
    color: Mapped[str] = mapped_column(String(32), default="#7c3aed", nullable=False)
    is_system: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_owner: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    position: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    permissions = relationship(
        "RolePermission", back_populates="role", cascade="all, delete-orphan"
    )


class RolePermission(Base, UUIDMixin):
    __tablename__ = "role_permissions"
    __table_args__ = (UniqueConstraint("role_id", "permission", name="uq_role_permission"),)

    role_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("project_roles.id", ondelete="CASCADE"), nullable=False, index=True
    )
    permission: Mapped[str] = mapped_column(String(64), nullable=False)
    allowed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    role = relationship("ProjectRole", back_populates="permissions")


class ProjectInvitation(Base, UUIDMixin):
    __tablename__ = "project_invitations"
    __table_args__ = (
        Index("ix_proj_invites_user_status", "invited_user_id", "status"),
    )

    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    workspace_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True
    )
    inviter_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    invited_user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    invited_email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True, index=True)
    invited_username: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    role_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("project_roles.id", ondelete="SET NULL"), nullable=True
    )
    role_name: Mapped[str] = mapped_column(String(64), default="Member", nullable=False)
    token: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="pending", nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    project = relationship("Project")
    inviter = relationship("User", foreign_keys=[inviter_id])
    invited_user = relationship("User", foreign_keys=[invited_user_id])
    role = relationship("ProjectRole")
