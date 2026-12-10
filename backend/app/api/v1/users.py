import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload

from app.core.deps import get_current_user
from app.db.session import get_db
from app.models.chat import Channel
from app.models.project import ActivityLog, Project, ProjectMember
from app.models.role import ProjectRole
from app.models.task import Task
from app.models.user import User, UserPresence
from app.models.workspace import Workspace, WorkspaceMember
from app.schemas.core import (
    ActivityLogOut,
    ProfileProjectOut,
    ProfilePublicUserOut,
    ProfileStatsOut,
    ProfileTaskOut,
    ProfileWorkspaceOut,
    UserProfileDetailOut,
    UserProfileOut,
    UserSearchResultOut,
    UserSummary,
    UserUpdateIn,
    UsernameAvailabilityOut,
)
from app.services.rbac import get_effective_project_context_batch
from app.services.realtime import dispatch_ws
from app.services.storage import get_storage_backend
from app.services.websocket import ws_manager

router = APIRouter(prefix="/users", tags=["users"])

_ALLOWED_IMAGE_EXTS: Dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}
_ALLOWED_IMAGE_MIMES = set(_ALLOWED_IMAGE_EXTS.values())
_MAX_AVATAR_BYTES = 5 * 1024 * 1024
_MAX_COVER_BYTES = 8 * 1024 * 1024
_MEDIA_FILENAME_RE = re.compile(r"^[a-f0-9-]+\.(png|jpg|jpeg|webp|gif)$")
_USERNAME_RE = re.compile(r"^[a-zA-Z0-9_-]{2,64}$")


class PresenceUpdateIn(BaseModel):
    status: str = Field(pattern=r"^(online|away|busy|dnd|offline|idle)$")
    status_text: Optional[str] = Field(default=None, max_length=140)


def _detect_image_type(data: bytes) -> Optional[str]:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _extract_managed_media_key(url: Optional[str], user_id: str, kind: str) -> Optional[str]:
    if not url:
        return None
    prefix = f"/api/v1/users/media/{user_id}/{kind}/"
    if not url.startswith(prefix):
        return None
    filename = url[len(prefix):].split("?", 1)[0]
    if not _MEDIA_FILENAME_RE.match(filename):
        return None
    return f"profile_media/{user_id}/{kind}/{filename}"


def _delete_managed_media(url: Optional[str], user_id: str, kind: str) -> None:
    key = _extract_managed_media_key(url, user_id, kind)
    if key:
        try:
            get_storage_backend().delete(key)
        except Exception:
            pass


async def _validate_and_save_profile_image(
    file: UploadFile,
    *,
    user_id: str,
    kind: str,
    max_bytes: int,
) -> Tuple[str, str]:
    raw_name = file.filename or "image.png"
    ext = Path(raw_name).suffix.lower()
    if ext not in _ALLOWED_IMAGE_EXTS:
        raise HTTPException(
            status_code=400,
            detail="Unsupported image format. Upload PNG, JPG, WEBP, or GIF.",
        )

    if file.content_type and file.content_type.lower() not in _ALLOWED_IMAGE_MIMES:
        raise HTTPException(
            status_code=400,
            detail="Unsupported image content type. Upload PNG, JPG, WEBP, or GIF.",
        )

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty.")
    if len(data) > max_bytes:
        mb = max_bytes // (1024 * 1024)
        raise HTTPException(status_code=400, detail=f"Image exceeds {mb} MB size limit.")

    detected_mime = _detect_image_type(data)
    if not detected_mime:
        raise HTTPException(
            status_code=400,
            detail="Invalid image file contents. Please upload a valid PNG, JPG, WEBP, or GIF.",
        )

    canonical_ext = {
        "image/png": ".png",
        "image/jpeg": ".jpg",
        "image/gif": ".gif",
        "image/webp": ".webp",
    }[detected_mime]
    asset_name = f"{uuid.uuid4().hex}{canonical_ext}"
    storage_key = f"profile_media/{user_id}/{kind}/{asset_name}"
    get_storage_backend().save(storage_key, data, content_type=detected_mime)
    return f"/api/v1/users/media/{user_id}/{kind}/{asset_name}", storage_key


def _sync_user_presence(db: Session, user: User, raw_status: str) -> UserPresence:
    normalized = "away" if raw_status == "idle" else raw_status
    now = datetime.now(timezone.utc)
    pres = db.get(UserPresence, user.id)
    if not pres:
        pres = UserPresence(
            user_id=user.id,
            manual_status=normalized,
            is_online=normalized != "offline",
            last_seen_at=now,
        )
        db.add(pres)
    else:
        pres.manual_status = normalized
        pres.last_seen_at = now
        if normalized != "offline":
            pres.is_online = True
    user.presence_status = normalized
    return pres


def _broadcast_presence(db: Session, user_id: str, status: str, is_online: bool) -> None:
    ws_ids = [
        m.workspace_id
        for m in db.query(WorkspaceMember).filter(WorkspaceMember.user_id == user_id).all()
    ]
    payload = {
        "type": "presence:update",
        "user_id": user_id,
        "status": status,
        "is_online": is_online,
    }
    for ws_id in ws_ids:
        dispatch_ws(ws_manager.broadcast_to_workspace, ws_id, payload)


@router.get("/me", response_model=UserProfileOut)
def read_profile(current_user: User = Depends(get_current_user)):
    return UserProfileOut.model_validate(current_user)


@router.patch("/me", response_model=UserProfileOut)
def update_profile(
    payload: UserUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if payload.username is not None:
        clean_username = payload.username.strip().lower()
        if clean_username != current_user.username:
            exists = (
                db.query(User)
                .filter(func.lower(User.username) == clean_username, User.id != current_user.id)
                .first()
            )
            if exists:
                raise HTTPException(status_code=400, detail="Username is already taken")
            current_user.username = clean_username

    if payload.full_name is not None:
        clean_name = payload.full_name.strip()
        if not clean_name:
            raise HTTPException(status_code=400, detail="Display name cannot be empty")
        current_user.full_name = clean_name

    for field in ("avatar_url", "cover_url", "bio", "role_title", "department", "location", "status_text"):
        val = getattr(payload, field)
        if val is not None:
            cleaned = val.strip()
            setattr(current_user, field, cleaned if cleaned else None)

    if payload.theme_preference is not None:
        current_user.theme_preference = payload.theme_preference

    if payload.show_email is not None:
        current_user.show_email = payload.show_email

    pres: Optional[UserPresence] = None
    if payload.presence_status is not None:
        pres = _sync_user_presence(db, current_user, payload.presence_status)

    db.commit()
    db.refresh(current_user)
    if pres is not None:
        _broadcast_presence(db, current_user.id, current_user.presence_status, pres.is_online)
    return UserProfileOut.model_validate(current_user)


@router.post("/me/avatar", response_model=UserProfileOut)
async def upload_avatar(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    old_url = current_user.avatar_url
    new_url, _ = await _validate_and_save_profile_image(
        file,
        user_id=current_user.id,
        kind="avatar",
        max_bytes=_MAX_AVATAR_BYTES,
    )
    current_user.avatar_url = new_url
    db.commit()
    db.refresh(current_user)
    if old_url and old_url != new_url:
        _delete_managed_media(old_url, current_user.id, "avatar")
    return UserProfileOut.model_validate(current_user)


@router.delete("/me/avatar", response_model=UserProfileOut)
def delete_avatar(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    old_url = current_user.avatar_url
    current_user.avatar_url = None
    db.commit()
    db.refresh(current_user)
    _delete_managed_media(old_url, current_user.id, "avatar")
    return UserProfileOut.model_validate(current_user)


@router.post("/me/cover", response_model=UserProfileOut)
async def upload_cover(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    old_url = current_user.cover_url
    new_url, _ = await _validate_and_save_profile_image(
        file,
        user_id=current_user.id,
        kind="cover",
        max_bytes=_MAX_COVER_BYTES,
    )
    current_user.cover_url = new_url
    db.commit()
    db.refresh(current_user)
    if old_url and old_url != new_url:
        _delete_managed_media(old_url, current_user.id, "cover")
    return UserProfileOut.model_validate(current_user)


@router.delete("/me/cover", response_model=UserProfileOut)
def delete_cover(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    old_url = current_user.cover_url
    current_user.cover_url = None
    db.commit()
    db.refresh(current_user)
    _delete_managed_media(old_url, current_user.id, "cover")
    return UserProfileOut.model_validate(current_user)


@router.get("/media/{user_id}/{kind}/{filename}")
def get_profile_media(user_id: str, kind: str, filename: str):
    if kind not in ("avatar", "cover"):
        raise HTTPException(status_code=404, detail="Media not found")
    if not _MEDIA_FILENAME_RE.match(filename):
        raise HTTPException(status_code=404, detail="Media not found")

    ext = Path(filename).suffix.lower()
    mime = _ALLOWED_IMAGE_EXTS.get(ext, "application/octet-stream")
    key = f"profile_media/{user_id}/{kind}/{filename}"
    try:
        data = get_storage_backend().read(key)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Media not found")

    return Response(
        content=data,
        media_type=mime,
        headers={
            "Cache-Control": "public, max-age=86400",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/check-username", response_model=UsernameAvailabilityOut)
def check_username_availability(
    username: str = Query(min_length=1, max_length=64),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    clean = username.strip().lower()
    if not _USERNAME_RE.match(clean):
        return UsernameAvailabilityOut(
            username=clean,
            available=False,
            message="Use 2–64 letters, numbers, underscores, or hyphens.",
        )
    if clean == current_user.username.lower():
        return UsernameAvailabilityOut(
            username=clean,
            available=True,
            message="This is your current username.",
        )
    exists = (
        db.query(User.id)
        .filter(func.lower(User.username) == clean, User.id != current_user.id)
        .first()
    )
    if exists:
        return UsernameAvailabilityOut(
            username=clean,
            available=False,
            message="Username is already taken.",
        )
    return UsernameAvailabilityOut(
        username=clean,
        available=True,
        message="Username is available.",
    )


@router.get("/profile/{username}", response_model=UserProfileDetailOut)
def get_user_profile_by_username(
    username: str,
    workspace_id: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    clean_username = username.strip().lstrip("@").lower()
    target = (
        db.query(User)
        .filter(func.lower(User.username) == clean_username, User.is_active.is_(True))
        .first()
    )
    if not target:
        raise HTTPException(status_code=404, detail="User profile not found")

    is_self = target.id == current_user.id

    # Privacy-aware user summary (hide email from other users unless explicitly enabled)
    public_user = ProfilePublicUserOut(
        id=target.id,
        username=target.username,
        full_name=target.full_name,
        email=target.email if (is_self or target.show_email) else None,
        avatar_url=target.avatar_url,
        cover_url=target.cover_url,
        bio=target.bio,
        role_title=target.role_title,
        department=target.department,
        location=target.location,
        status_text=target.status_text,
        show_email=target.show_email,
        presence_status=target.presence_status,
        created_at=target.created_at,
    )

    # Workspaces visible to viewer & shared with target
    viewer_ws_members = (
        db.query(WorkspaceMember)
        .filter(WorkspaceMember.user_id == current_user.id)
        .all()
    )
    viewer_ws_map = {m.workspace_id: m for m in viewer_ws_members}

    if is_self:
        shared_ws_ids = list(viewer_ws_map.keys())
        target_ws_map = viewer_ws_map
    else:
        target_ws_members = (
            db.query(WorkspaceMember)
            .filter(
                WorkspaceMember.user_id == target.id,
                WorkspaceMember.workspace_id.in_(list(viewer_ws_map.keys()) or ["__none__"]),
            )
            .all()
        )
        target_ws_map = {m.workspace_id: m for m in target_ws_members}
        shared_ws_ids = [m.workspace_id for m in target_ws_members]

    workspaces_out: List[ProfileWorkspaceOut] = []
    ws_name_map: Dict[str, str] = {}
    ws_obj_map: Dict[str, Workspace] = {}
    if shared_ws_ids:
        ws_rows = (
            db.query(Workspace)
            .filter(Workspace.id.in_(shared_ws_ids))
            .order_by(Workspace.created_at.asc())
            .all()
        )
        for ws in ws_rows:
            ws_name_map[ws.id] = ws.name
            ws_obj_map[ws.id] = ws
            tm = target_ws_map[ws.id]
            workspaces_out.append(
                ProfileWorkspaceOut(
                    id=ws.id,
                    name=ws.name,
                    slug=ws.slug,
                    description=ws.description,
                    icon_color=ws.icon_color,
                    role=tm.role,
                    joined_at=tm.joined_at,
                )
            )

    current_ws: Optional[ProfileWorkspaceOut] = None
    if workspace_id:
        current_ws = next((w for w in workspaces_out if w.id == workspace_id), None)
    if not current_ws and workspaces_out:
        current_ws = workspaces_out[0]

    # Authorized projects inside shared workspaces
    projects_out: List[ProfileProjectOut] = []
    authorized_project_ids: List[str] = []
    task_view_project_ids: List[str] = []
    project_meta_map: Dict[str, Project] = {}

    if shared_ws_ids:
        candidate_projects = (
            db.query(Project)
            .filter(Project.workspace_id.in_(shared_ws_ids))
            .order_by(Project.updated_at.desc())
            .all()
        )
        if candidate_projects:
            cand_ids = [p.id for p in candidate_projects]
            # Check viewer's effective project permissions across all candidate projects per workspace
            viewer_contexts: Dict[str, tuple[Optional[ProjectRole], set[str]]] = {}
            projs_by_ws: Dict[str, List[Project]] = {}
            for p in candidate_projects:
                projs_by_ws.setdefault(p.workspace_id, []).append(p)
            for ws_id, ws_projs in projs_by_ws.items():
                ws_member = viewer_ws_map.get(ws_id)
                if not ws_member:
                    continue
                viewer_contexts.update(
                    get_effective_project_context_batch(
                        db, ws_projs, ws_member, ws_obj_map.get(ws_id), current_user.id
                    )
                )

            # Target's explicit memberships in candidate projects
            target_pms = (
                db.query(ProjectMember)
                .options(joinedload(ProjectMember.project_role))
                .filter(
                    ProjectMember.user_id == target.id,
                    ProjectMember.project_id.in_(cand_ids),
                )
                .all()
            )
            target_pm_map = {pm.project_id: pm for pm in target_pms}

            visible_to_viewer: List[Project] = []
            for p in candidate_projects:
                ctx = viewer_contexts.get(p.id)
                if not ctx:
                    continue
                _, allowed = ctx
                if "view_project" not in allowed:
                    continue
                authorized_project_ids.append(p.id)
                project_meta_map[p.id] = p
                if "view_tasks" in allowed:
                    task_view_project_ids.append(p.id)

                # Include in target's Projects tab if target is an explicit ProjectMember
                # or is owner/admin of the project's workspace
                tm_ws = target_ws_map.get(p.workspace_id)
                if p.id in target_pm_map or (tm_ws and tm_ws.role in ("owner", "admin")):
                    visible_to_viewer.append(p)

            if visible_to_viewer:
                vis_ids = [p.id for p in visible_to_viewer]
                member_counts = dict(
                    db.query(ProjectMember.project_id, func.count(ProjectMember.id))
                    .filter(ProjectMember.project_id.in_(vis_ids))
                    .group_by(ProjectMember.project_id)
                    .all()
                )
                task_counts = dict(
                    db.query(Task.project_id, func.count(Task.id))
                    .filter(Task.project_id.in_(vis_ids))
                    .group_by(Task.project_id)
                    .all()
                )
                for p in visible_to_viewer:
                    pm = target_pm_map.get(p.id)
                    tm_ws = target_ws_map.get(p.workspace_id)
                    role_name = None
                    role_color = None
                    if pm:
                        role_name = pm.project_role.name if pm.project_role else pm.role
                        role_color = pm.project_role.color if pm.project_role else None
                    elif tm_ws:
                        role_name = f"Workspace {tm_ws.role.title()}"
                    projects_out.append(
                        ProfileProjectOut(
                            id=p.id,
                            workspace_id=p.workspace_id,
                            workspace_name=ws_name_map.get(p.workspace_id, "Workspace"),
                            name=p.name,
                            key=p.key,
                            description=p.description,
                            color=p.color,
                            status=p.status,
                            role_name=role_name,
                            role_color=role_color,
                            member_count=member_counts.get(p.id, 0),
                            task_count=task_counts.get(p.id, 0),
                            updated_at=p.updated_at,
                        )
                    )

    # Tasks assigned to target inside projects where viewer has view_tasks
    tasks_out: List[ProfileTaskOut] = []
    if task_view_project_ids:
        assigned_tasks = (
            db.query(Task)
            .filter(
                Task.assignee_id == target.id,
                Task.project_id.in_(task_view_project_ids),
            )
            .order_by(Task.updated_at.desc())
            .limit(100)
            .all()
        )
        for t in assigned_tasks:
            proj = project_meta_map.get(t.project_id)
            tasks_out.append(
                ProfileTaskOut(
                    id=t.id,
                    project_id=t.project_id,
                    project_name=proj.name if proj else "Project",
                    project_key=proj.key if proj else "PRJ",
                    title=t.title,
                    status=t.status,
                    priority=t.priority,
                    due_date=t.due_date,
                    labels=list(t.labels or []),
                    updated_at=t.updated_at,
                    created_at=t.created_at,
                )
            )

    # Activities performed by target inside shared workspaces & viewer-authorized projects
    activities_out: List[ActivityLogOut] = []
    if shared_ws_ids:
        act_query = (
            db.query(ActivityLog)
            .filter(
                ActivityLog.actor_id == target.id,
                ActivityLog.workspace_id.in_(shared_ws_ids),
            )
        )
        if authorized_project_ids:
            act_query = act_query.filter(
                or_(
                    ActivityLog.project_id.is_(None),
                    ActivityLog.project_id.in_(authorized_project_ids),
                )
            )
        else:
            act_query = act_query.filter(ActivityLog.project_id.is_(None))

        act_rows = act_query.order_by(ActivityLog.created_at.desc()).limit(30).all()
        target_actor_summary = UserSummary.model_validate(target)
        for a in act_rows:
            activities_out.append(
                ActivityLogOut(
                    id=a.id,
                    workspace_id=a.workspace_id,
                    project_id=a.project_id,
                    actor_id=a.actor_id,
                    actor=target_actor_summary,
                    action_type=a.action_type,
                    summary=a.summary,
                    entity_type=a.entity_type,
                    entity_id=a.entity_id,
                    metadata_json=a.metadata_json,
                    created_at=a.created_at,
                )
            )

    completed_count = sum(1 for t in tasks_out if t.status == "done")
    stats = ProfileStatsOut(
        project_count=len(projects_out),
        task_count=len(tasks_out),
        completed_task_count=completed_count,
        active_task_count=len(tasks_out) - completed_count,
        activity_count=len(activities_out),
    )

    return UserProfileDetailOut(
        user=public_user,
        is_self=is_self,
        current_workspace=current_ws,
        workspaces=workspaces_out,
        projects=projects_out,
        tasks=tasks_out,
        activities=activities_out,
        stats=stats,
    )


@router.patch("/me/presence", response_model=UserProfileOut)
def update_my_presence(
    payload: PresenceUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    pres = _sync_user_presence(db, current_user, payload.status)
    if payload.status_text is not None:
        current_user.status_text = payload.status_text
    is_online = pres.is_online and current_user.presence_status != "offline"
    db.commit()
    db.refresh(current_user)
    _broadcast_presence(db, current_user.id, current_user.presence_status, is_online)
    return UserProfileOut.model_validate(current_user)


@router.get("/search", response_model=List[UserSearchResultOut])
def search_users(
    q: str = Query(min_length=1, max_length=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    raw_q = q.strip()
    clean = raw_q.lstrip("@").strip().lower()
    if not clean:
        return []

    like_pattern = f"%{clean}%"
    is_exact_email = (
        "@" in raw_q
        and not raw_q.startswith("@")
        and " " not in raw_q
        and "." in raw_q.split("@", 1)[1]
        and len(raw_q.split("@", 1)[0]) >= 1
        and len(raw_q.split("@", 1)[1]) >= 3
    )
    filters = [
        func.lower(User.username).like(like_pattern),
        func.lower(User.full_name).like(like_pattern),
    ]
    if is_exact_email:
        filters.append(func.lower(User.email) == raw_q.lower())

    users = (
        db.query(User)
        .filter(
            User.is_active.is_(True),
            User.id != current_user.id,
            or_(*filters),
        )
        .order_by(User.full_name.asc())
        .limit(15)
        .all()
    )
    return [UserSearchResultOut.model_validate(u) for u in users]
