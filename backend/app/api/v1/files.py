import mimetypes
import uuid
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.config import get_settings
from app.core.deps import (
    get_current_user,
    get_effective_project_context,
    get_workspace_membership,
    require_project_permission,
)
from app.db.session import get_db
from app.models.chat import Channel, DirectMessageThread, Message, MessageAttachment
from app.models.file import FileActivity, FileItem, FilePermission, Folder
from app.models.notification import Notification
from app.models.project import ProjectMember
from app.models.user import User
from app.models.workspace import Workspace
from app.schemas.core import UserSummary
from app.schemas.domain import (
    FileActivityOut,
    FileItemOut,
    FilePermissionIn,
    FilePermissionOut,
    FileUpdateIn,
    FolderCreateIn,
    FolderOut,
    FolderRenameIn,
)
from app.services.activity import create_notification, record_activity
from app.services.realtime import broadcast_project_event, push_notification_ws
from app.services.storage import get_storage_backend

router = APIRouter(tags=["files"])


def _can_access_file(db: Session, file_item: FileItem, user_id: str, required: str = "view") -> bool:
    try:
        _, _, _, role, allowed = get_effective_project_context(
            db, file_item.project_id, user_id
        )
    except HTTPException:
        return False

    if required == "download" and "download_files" not in allowed:
        return False
    if required == "view" and "view_files" not in allowed:
        return False

    is_admin_or_owner = role.is_owner or (
        "manage_project_settings" in allowed and "delete_files" in allowed
    )
    if is_admin_or_owner:
        return True

    if required == "delete":
        return "delete_files" in allowed or (
            file_item.uploaded_by_id == user_id and "upload_files" in allowed
        )

    if file_item.uploaded_by_id == user_id:
        return True

    if file_item.visibility == "restricted":
        perm = (
            db.query(FilePermission)
            .filter(FilePermission.file_id == file_item.id, FilePermission.user_id == user_id)
            .first()
        )
        if not perm:
            return False
        rank = {"view": 1, "download": 1, "edit": 2, "admin": 3}
        return rank.get(perm.access_level, 0) >= rank.get(required, 1)

    if required == "edit":
        return "delete_files" in allowed or "upload_files" in allowed
    if required == "admin":
        return "delete_files" in allowed

    return True


def _serialize_file(db: Session, f: FileItem) -> FileItemOut:
    uploader = f.uploaded_by if "uploaded_by" in f.__dict__ else (db.get(User, f.uploaded_by_id) if f.uploaded_by_id else None)
    perms_out = []
    for p in f.permissions:
        u = p.user if "user" in p.__dict__ else db.get(User, p.user_id)
        if u:
            perms_out.append(
                FilePermissionOut(
                    id=p.id,
                    file_id=p.file_id,
                    user_id=p.user_id,
                    access_level=p.access_level,
                    user=UserSummary.model_validate(u),
                    created_at=p.created_at,
                )
            )
    return FileItemOut(
        id=f.id,
        workspace_id=f.workspace_id,
        project_id=f.project_id,
        folder_id=f.folder_id,
        name=f.name,
        original_name=f.original_name,
        mime_type=f.mime_type,
        size_bytes=f.size_bytes,
        visibility=f.visibility,
        uploaded_by_id=f.uploaded_by_id,
        uploaded_by=UserSummary.model_validate(uploader) if uploader else None,
        created_at=f.created_at,
        updated_at=f.updated_at,
        permissions=perms_out,
    )


@router.get("/projects/{project_id}/folders", response_model=List[FolderOut])
def list_folders(
    project_id: str,
    parent_id: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_project_permission(db, project_id, current_user.id, "view_files")
    q = db.query(Folder).filter(Folder.project_id == project_id)
    if parent_id:
        q = q.filter(Folder.parent_id == parent_id)
    elif parent_id == "":
        q = q.filter(Folder.parent_id.is_(None))
    folders = q.order_by(Folder.name.asc()).all()
    return [FolderOut.model_validate(fd) for fd in folders]


@router.post("/projects/{project_id}/folders", response_model=FolderOut, status_code=status.HTTP_201_CREATED)
def create_folder(
    project_id: str,
    payload: FolderCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _, _, _, _ = require_project_permission(db, project_id, current_user.id, "upload_files")
    if payload.parent_id:
        parent = db.get(Folder, payload.parent_id)
        if not parent or parent.project_id != project_id:
            raise HTTPException(status_code=404, detail="Parent folder not found")

    folder = Folder(
        workspace_id=proj.workspace_id,
        project_id=project_id,
        parent_id=payload.parent_id,
        name=payload.name.strip(),
        created_by_id=current_user.id,
    )
    db.add(folder)
    db.add(
        FileActivity(
            workspace_id=proj.workspace_id,
            project_id=project_id,
            file_name=folder.name,
            actor_id=current_user.id,
            action="folder_created",
            details=f"Created folder '{folder.name}'",
        )
    )
    db.commit()
    db.refresh(folder)
    out = FolderOut.model_validate(folder)
    broadcast_project_event(project_id, "file:updated", {"folder": out.model_dump(mode="json")})
    return out


@router.patch("/folders/{folder_id}", response_model=FolderOut)
def rename_folder(
    folder_id: str,
    payload: FolderRenameIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    folder = db.get(Folder, folder_id)
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    require_project_permission(db, folder.project_id, current_user.id, "upload_files")
    old_name = folder.name
    folder.name = payload.name.strip()
    db.add(
        FileActivity(
            workspace_id=folder.workspace_id,
            project_id=folder.project_id,
            file_name=folder.name,
            actor_id=current_user.id,
            action="renamed",
            details=f"Renamed folder '{old_name}' to '{folder.name}'",
        )
    )
    db.commit()
    db.refresh(folder)
    out = FolderOut.model_validate(folder)
    broadcast_project_event(folder.project_id, "file:updated", {"folder": out.model_dump(mode="json")})
    return out


@router.delete("/folders/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_folder(
    folder_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    folder = db.get(Folder, folder_id)
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    require_project_permission(db, folder.project_id, current_user.id, "delete_files")
    project_id = folder.project_id
    db.add(
        FileActivity(
            workspace_id=folder.workspace_id,
            project_id=folder.project_id,
            file_name=folder.name,
            actor_id=current_user.id,
            action="deleted",
            details=f"Deleted folder '{folder.name}'",
        )
    )
    db.delete(folder)
    db.commit()
    broadcast_project_event(project_id, "file:deleted", {"folder_id": folder_id})


@router.get("/projects/{project_id}/files", response_model=List[FileItemOut])
def list_files(
    project_id: str,
    folder_id: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _, ws_member, _, role, allowed = require_project_permission(
        db, project_id, current_user.id, "view_files"
    )
    query = (
        db.query(FileItem)
        .options(
            joinedload(FileItem.uploaded_by),
            selectinload(FileItem.permissions).joinedload(FilePermission.user),
        )
        .filter(FileItem.project_id == project_id)
    )
    if q:
        query = query.filter(FileItem.name.ilike(f"%{q.strip()}%"))
    elif folder_id is not None:
        if folder_id == "root":
            query = query.filter(FileItem.folder_id.is_(None))
        else:
            query = query.filter(FileItem.folder_id == folder_id)

    files = query.order_by(FileItem.created_at.desc()).offset(offset).limit(limit).all()
    is_admin_or_owner = role.is_owner or (
        "manage_project_settings" in allowed and "delete_files" in allowed
    )
    visible = []
    for f in files:
        if (
            is_admin_or_owner
            or f.uploaded_by_id == current_user.id
            or f.visibility != "restricted"
            or any(p.user_id == current_user.id for p in f.permissions)
        ):
            visible.append(_serialize_file(db, f))
    return visible


@router.post("/projects/{project_id}/files/upload", response_model=FileItemOut, status_code=status.HTTP_201_CREATED)
async def upload_file(
    project_id: str,
    file: UploadFile = File(...),
    folder_id: Optional[str] = Form(default=None),
    visibility: str = Form(default="project"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _, _, _, _ = require_project_permission(db, project_id, current_user.id, "upload_files")
    settings = get_settings()

    if visibility not in ("workspace", "project", "restricted"):
        raise HTTPException(status_code=400, detail="Invalid visibility mode")
    if visibility == "workspace":
        visibility = "project"

    if folder_id:
        folder = db.get(Folder, folder_id)
        if not folder or folder.project_id != project_id:
            raise HTTPException(status_code=404, detail="Target folder not found")

    raw_name = Path(file.filename or "untitled").name
    ext = Path(raw_name).suffix.lower()
    if settings.ALLOWED_UPLOAD_EXTENSIONS and ext not in settings.ALLOWED_UPLOAD_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"File type '{ext or 'unknown'}' is not permitted. Allowed: {', '.join(settings.ALLOWED_UPLOAD_EXTENSIONS[:12])}...",
        )

    data = await file.read()
    if len(data) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")
    if len(data) > settings.max_upload_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB} MB",
        )

    mime_type = file.content_type or mimetypes.guess_type(raw_name)[0] or "application/octet-stream"
    storage_key = f"{proj.workspace_id}/{project_id}/{uuid.uuid4().hex}_{raw_name}"

    storage = get_storage_backend()
    storage.save(storage_key, data, mime_type)

    item = FileItem(
        workspace_id=proj.workspace_id,
        project_id=project_id,
        folder_id=folder_id or None,
        name=raw_name,
        original_name=raw_name,
        mime_type=mime_type,
        size_bytes=len(data),
        storage_key=storage_key,
        visibility=visibility,
        uploaded_by_id=current_user.id,
    )
    db.add(item)
    db.flush()

    db.add(
        FileActivity(
            workspace_id=proj.workspace_id,
            project_id=project_id,
            file_id=item.id,
            file_name=item.name,
            actor_id=current_user.id,
            action="uploaded",
            details=f"Uploaded {item.name} ({item.size_bytes} bytes)",
        )
    )
    record_activity(
        db,
        workspace_id=proj.workspace_id,
        project_id=project_id,
        actor_id=current_user.id,
        action_type="file.uploaded",
        summary=f"{current_user.full_name} uploaded {item.name}",
        entity_type="file",
        entity_id=item.id,
    )
    notifs: list[Notification] = []
    if visibility in ("project", "workspace"):
        p_members = db.query(ProjectMember).filter(ProjectMember.project_id == project_id).all()
        for pm in p_members:
            if pm.user_id != current_user.id:
                notifs.append(
                    create_notification(
                        db,
                        user_id=pm.user_id,
                        workspace_id=proj.workspace_id,
                        project_id=project_id,
                        actor_id=current_user.id,
                        type="file_uploaded",
                        title=f"New file in {proj.name}",
                        body=f"{current_user.full_name} uploaded {item.name}.",
                        link=f"/app/projects/{project_id}/files",
                    )
                )

    db.commit()
    db.refresh(item)
    out = _serialize_file(db, item)
    for n in notifs:
        push_notification_ws(n, actor=current_user)
    broadcast_project_event(project_id, "file:created", {"file": out.model_dump(mode="json")})
    return out


@router.get("/files/{file_id}", response_model=FileItemOut)
def get_file_metadata(
    file_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = db.get(FileItem, file_id)
    if not item:
        raise HTTPException(status_code=404, detail="File not found")
    if not _can_access_file(db, item, current_user.id, "view"):
        raise HTTPException(status_code=403, detail="You do not have permission to access this file")
    return _serialize_file(db, item)


def _can_access_message_attachment(db: Session, att: MessageAttachment, user_id: str, inline: bool) -> bool:
    msg = db.get(Message, att.message_id)
    if not msg:
        return False
    if msg.dm_thread_id:
        thread = db.get(DirectMessageThread, msg.dm_thread_id)
        return bool(thread and user_id in (thread.user_a_id, thread.user_b_id))
    if msg.channel_id:
        ch = db.get(Channel, msg.channel_id)
        if not ch:
            return False
        if ch.project_id:
            try:
                _, _, _, _, allowed = get_effective_project_context(db, ch.project_id, user_id)
            except HTTPException:
                return False
            if "view_project" not in allowed:
                return False
            if att.file_id:
                file_item = db.get(FileItem, att.file_id)
                if file_item:
                    return _can_access_file(db, file_item, user_id, "view" if inline else "download")
            return True
        ws = db.get(Workspace, ch.workspace_id)
        return bool(ws and ws.owner_id == user_id)
    return False


@router.get("/attachments/{attachment_id}/download")
def download_message_attachment(
    attachment_id: str,
    inline: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    att = db.get(MessageAttachment, attachment_id)
    if not att:
        raise HTTPException(status_code=404, detail="Attachment not found")
    if not _can_access_message_attachment(db, att, current_user.id, inline):
        raise HTTPException(status_code=403, detail="You do not have permission to access this attachment")

    storage = get_storage_backend()
    try:
        content = storage.read(att.storage_key)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Attachment binary missing from storage")

    disposition = "inline" if inline else "attachment"
    safe_name = Path(att.filename or "attachment").name.replace('"', "")
    return Response(
        content=content,
        media_type=att.content_type or "application/octet-stream",
        headers={
            "Content-Disposition": f'{disposition}; filename="{safe_name}"',
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/files/{file_id}/download")
def download_file(
    file_id: str,
    inline: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = db.get(FileItem, file_id)
    if not item:
        raise HTTPException(status_code=404, detail="File not found")
    if not _can_access_file(db, item, current_user.id, "view" if inline else "download"):
        raise HTTPException(status_code=403, detail="You do not have permission to access this file")

    storage = get_storage_backend()
    try:
        content = storage.read(item.storage_key)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="File binary missing from storage")

    if not inline:
        db.add(
            FileActivity(
                workspace_id=item.workspace_id,
                project_id=item.project_id,
                file_id=item.id,
                file_name=item.name,
                actor_id=current_user.id,
                action="downloaded",
                details=f"Downloaded {item.name}",
            )
        )
        db.commit()

    disposition = "inline" if inline else "attachment"
    return Response(
        content=content,
        media_type=item.mime_type,
        headers={
            "Content-Disposition": f'{disposition}; filename="{item.name}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.patch("/files/{file_id}", response_model=FileItemOut)
def update_file(
    file_id: str,
    payload: FileUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = db.get(FileItem, file_id)
    if not item:
        raise HTTPException(status_code=404, detail="File not found")
    if not _can_access_file(db, item, current_user.id, "edit"):
        raise HTTPException(status_code=403, detail="Edit permission required")

    if payload.name is not None and payload.name.strip() != item.name:
        old = item.name
        item.name = payload.name.strip()
        db.add(
            FileActivity(
                workspace_id=item.workspace_id,
                project_id=item.project_id,
                file_id=item.id,
                file_name=item.name,
                actor_id=current_user.id,
                action="renamed",
                details=f"Renamed '{old}' to '{item.name}'",
            )
        )
    if payload.visibility is not None:
        item.visibility = payload.visibility
        db.add(
            FileActivity(
                workspace_id=item.workspace_id,
                project_id=item.project_id,
                file_id=item.id,
                file_name=item.name,
                actor_id=current_user.id,
                action="permission_updated",
                details=f"Changed visibility to {payload.visibility}",
            )
        )
    if payload.folder_id is not None:
        item.folder_id = payload.folder_id or None

    db.commit()
    db.refresh(item)
    out = _serialize_file(db, item)
    broadcast_project_event(item.project_id, "file:updated", {"file": out.model_dump(mode="json")})
    return out


@router.post("/files/{file_id}/permissions", response_model=FileItemOut)
def set_file_permission(
    file_id: str,
    payload: FilePermissionIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = db.get(FileItem, file_id)
    if not item:
        raise HTTPException(status_code=404, detail="File not found")
    if not _can_access_file(db, item, current_user.id, "admin"):
        raise HTTPException(status_code=403, detail="Admin permission required to share this file")

    try:
        get_effective_project_context(db, item.project_id, payload.user_id)
    except HTTPException:
        raise HTTPException(
            status_code=400,
            detail="Target user must be a member of this project",
        )
    perm = (
        db.query(FilePermission)
        .filter(FilePermission.file_id == file_id, FilePermission.user_id == payload.user_id)
        .first()
    )
    if perm:
        perm.access_level = payload.access_level
    else:
        db.add(
            FilePermission(
                file_id=file_id,
                user_id=payload.user_id,
                access_level=payload.access_level,
                granted_by_id=current_user.id,
            )
        )
    db.add(
        FileActivity(
            workspace_id=item.workspace_id,
            project_id=item.project_id,
            file_id=item.id,
            file_name=item.name,
            actor_id=current_user.id,
            action="permission_updated",
            details=f"Granted {payload.access_level} access",
        )
    )
    notif: Optional[Notification] = None
    if payload.user_id != current_user.id:
        notif = create_notification(
            db,
            user_id=payload.user_id,
            workspace_id=item.workspace_id,
            project_id=item.project_id,
            actor_id=current_user.id,
            type="file_uploaded",
            title="File shared with you",
            body=f"{current_user.full_name} granted you {payload.access_level} access to {item.name}.",
            link=f"/app/projects/{item.project_id}/files",
        )
    db.commit()
    db.refresh(item)
    out = _serialize_file(db, item)
    if notif:
        push_notification_ws(notif, actor=current_user)
    broadcast_project_event(item.project_id, "file:updated", {"file": out.model_dump(mode="json")})
    return out


@router.delete("/files/{file_id}/permissions/{target_user_id}", response_model=FileItemOut)
def remove_file_permission(
    file_id: str,
    target_user_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = db.get(FileItem, file_id)
    if not item:
        raise HTTPException(status_code=404, detail="File not found")
    if not _can_access_file(db, item, current_user.id, "admin"):
        raise HTTPException(status_code=403, detail="Admin permission required")

    perm = (
        db.query(FilePermission)
        .filter(FilePermission.file_id == file_id, FilePermission.user_id == target_user_id)
        .first()
    )
    if perm:
        db.delete(perm)
        db.commit()
    db.refresh(item)
    out = _serialize_file(db, item)
    broadcast_project_event(item.project_id, "file:updated", {"file": out.model_dump(mode="json")})
    return out


@router.delete("/files/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_file(
    file_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = db.get(FileItem, file_id)
    if not item:
        raise HTTPException(status_code=404, detail="File not found")
    if not _can_access_file(db, item, current_user.id, "delete"):
        raise HTTPException(status_code=403, detail="Delete permission required")

    project_id = item.project_id
    storage = get_storage_backend()
    storage.delete(item.storage_key)
    db.add(
        FileActivity(
            workspace_id=item.workspace_id,
            project_id=item.project_id,
            file_id=None,
            file_name=item.name,
            actor_id=current_user.id,
            action="deleted",
            details=f"Deleted '{item.name}'",
        )
    )
    db.delete(item)
    db.commit()
    broadcast_project_event(project_id, "file:deleted", {"file_id": file_id})


@router.get("/projects/{project_id}/file-activity", response_model=List[FileActivityOut])
def list_file_activity(
    project_id: str,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_project_permission(db, project_id, current_user.id, "view_files")
    logs = (
        db.query(FileActivity)
        .options(joinedload(FileActivity.actor))
        .filter(FileActivity.project_id == project_id)
        .order_by(FileActivity.created_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return [
        FileActivityOut(
            id=entry.id,
            file_id=entry.file_id,
            file_name=entry.file_name,
            actor_id=entry.actor_id,
            actor=UserSummary.model_validate(entry.actor) if entry.actor else None,
            action=entry.action,
            details=entry.details,
            created_at=entry.created_at,
        )
        for entry in logs
    ]
