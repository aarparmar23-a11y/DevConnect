import mimetypes
import uuid
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.deps import get_current_user, get_workspace_membership, verify_project_access
from app.db.session import get_db
from app.models.file import FileActivity, FileItem, FilePermission, Folder
from app.models.user import User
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
from app.services.storage import get_storage_backend

router = APIRouter(tags=["files"])


def _can_access_file(db: Session, file_item: FileItem, user_id: str, required: str = "view") -> bool:
    ws_member = get_workspace_membership(db, file_item.workspace_id, user_id)
    if ws_member.role in ("owner", "admin") or file_item.uploaded_by_id == user_id:
        return True

    if file_item.visibility == "restricted":
        perm = (
            db.query(FilePermission)
            .filter(FilePermission.file_id == file_item.id, FilePermission.user_id == user_id)
            .first()
        )
        if not perm:
            return False
        rank = {"view": 1, "edit": 2, "admin": 3}
        return rank.get(perm.access_level, 0) >= rank.get(required, 1)

    if file_item.visibility == "project":
        verify_project_access(db, file_item.project_id, user_id)
        return True

    # workspace visibility
    return True


def _serialize_file(db: Session, f: FileItem) -> FileItemOut:
    uploader = db.get(User, f.uploaded_by_id) if f.uploaded_by_id else None
    perms_out = []
    for p in f.permissions:
        u = db.get(User, p.user_id)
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
    verify_project_access(db, project_id, current_user.id)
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
    proj, _ = verify_project_access(db, project_id, current_user.id)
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
    return FolderOut.model_validate(folder)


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
    verify_project_access(db, folder.project_id, current_user.id)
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
    return FolderOut.model_validate(folder)


@router.delete("/folders/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_folder(
    folder_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    folder = db.get(Folder, folder_id)
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    verify_project_access(db, folder.project_id, current_user.id)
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


@router.get("/projects/{project_id}/files", response_model=List[FileItemOut])
def list_files(
    project_id: str,
    folder_id: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    verify_project_access(db, project_id, current_user.id)
    query = db.query(FileItem).filter(FileItem.project_id == project_id)
    if q:
        query = query.filter(FileItem.name.ilike(f"%{q.strip()}%"))
    elif folder_id is not None:
        if folder_id == "root":
            query = query.filter(FileItem.folder_id.is_(None))
        else:
            query = query.filter(FileItem.folder_id == folder_id)

    files = query.order_by(FileItem.created_at.desc()).all()
    visible = [
        _serialize_file(db, f)
        for f in files
        if _can_access_file(db, f, current_user.id, "view")
    ]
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
    proj, _ = verify_project_access(db, project_id, current_user.id)
    settings = get_settings()

    if visibility not in ("workspace", "project", "restricted"):
        raise HTTPException(status_code=400, detail="Invalid visibility mode")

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
    db.commit()
    db.refresh(item)
    return _serialize_file(db, item)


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
    if not _can_access_file(db, item, current_user.id, "view"):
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
    return _serialize_file(db, item)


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

    get_workspace_membership(db, item.workspace_id, payload.user_id)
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
    if payload.user_id != current_user.id:
        create_notification(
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
    return _serialize_file(db, item)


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
    return _serialize_file(db, item)


@router.delete("/files/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_file(
    file_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = db.get(FileItem, file_id)
    if not item:
        raise HTTPException(status_code=404, detail="File not found")
    if not _can_access_file(db, item, current_user.id, "admin"):
        raise HTTPException(status_code=403, detail="Admin or uploader permission required to delete")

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


@router.get("/projects/{project_id}/file-activity", response_model=List[FileActivityOut])
def list_file_activity(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    verify_project_access(db, project_id, current_user.id)
    logs = (
        db.query(FileActivity)
        .filter(FileActivity.project_id == project_id)
        .order_by(FileActivity.created_at.desc())
        .limit(50)
        .all()
    )
    out = []
    for entry in logs:
        actor = db.get(User, entry.actor_id) if entry.actor_id else None
        out.append(
            FileActivityOut(
                id=entry.id,
                file_id=entry.file_id,
                file_name=entry.file_name,
                actor_id=entry.actor_id,
                actor=UserSummary.model_validate(actor) if actor else None,
                action=entry.action,
                details=entry.details,
                created_at=entry.created_at,
            )
        )
    return out
