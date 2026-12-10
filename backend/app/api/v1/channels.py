import time
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional

import anyio
import mimetypes
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, selectinload

from app.core.config import get_settings
from app.core.deps import (
    get_current_user,
    get_effective_project_context,
    get_workspace_membership,
    require_project_permission,
    verify_project_access,
)
from app.core.logging import logger
from app.db.session import get_db
from app.models.chat import (
    Channel,
    ChannelReadState,
    DirectMessageThread,
    DMReadState,
    Message,
    MessageAttachment,
    MessageReaction,
)
from app.models.file import FileItem
from app.models.notification import Notification
from app.models.project import ProjectMember
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.core import UserSearchResultOut, UserSummary
from app.schemas.domain import (
    AttachmentOut,
    ChannelCreateIn,
    ChannelOut,
    DMThreadCreateIn,
    DMThreadOut,
    MessageCreateIn,
    MessageOut,
    MessageUpdateIn,
    ReactionSummary,
    ReactionToggleIn,
    ReplyPreviewOut,
)
from app.services.activity import create_notification
from app.services.realtime import push_notification_ws, resolve_mentioned_project_users
from app.services.storage import get_storage_backend
from app.services.websocket import ws_manager

router = APIRouter(tags=["chat"])


def _dispatch_ws(coro_fn, *args) -> None:
    try:
        anyio.from_thread.run(coro_fn, *args)
    except RuntimeError:
        pass


def _message_load_options():
    return (
        selectinload(Message.sender),
        selectinload(Message.reactions),
        selectinload(Message.attachments),
        selectinload(Message.reply_to).selectinload(Message.sender),
    )


def _serialize_message_loaded(msg: Message) -> MessageOut:
    reply_preview = None
    if msg.reply_to is not None:
        reply_preview = ReplyPreviewOut(
            id=msg.reply_to.id,
            sender_name=msg.reply_to.sender.full_name if msg.reply_to.sender else "Unknown",
            content=msg.reply_to.content[:140],
        )

    grouped: dict[str, list[str]] = defaultdict(list)
    for r in msg.reactions:
        grouped[r.emoji].append(r.user_id)
    reactions = [
        ReactionSummary(emoji=emoji, count=len(uids), user_ids=uids)
        for emoji, uids in grouped.items()
    ]

    attachments = [AttachmentOut.model_validate(a) for a in msg.attachments]
    return MessageOut(
        id=msg.id,
        workspace_id=msg.workspace_id,
        channel_id=msg.channel_id,
        dm_thread_id=msg.dm_thread_id,
        sender_id=msg.sender_id,
        sender=UserSummary.model_validate(msg.sender),
        content=msg.content,
        reply_to_id=msg.reply_to_id,
        reply_preview=reply_preview,
        is_edited=msg.is_edited,
        created_at=msg.created_at,
        updated_at=msg.updated_at,
        reactions=reactions,
        attachments=attachments,
    )


def _as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def _upsert_channel_read_state(db: Session, channel_id: str, user_id: str, now: datetime) -> None:
    updated = (
        db.query(ChannelReadState)
        .filter(ChannelReadState.channel_id == channel_id, ChannelReadState.user_id == user_id)
        .update({"last_read_at": now}, synchronize_session=False)
    )
    if updated == 0:
        db.add(ChannelReadState(channel_id=channel_id, user_id=user_id, last_read_at=now))


def _maybe_mark_channel_read(
    db: Session, channel_id: str, user_id: str, latest_msg_at: Optional[datetime]
) -> bool:
    existing = (
        db.query(ChannelReadState)
        .filter(ChannelReadState.channel_id == channel_id, ChannelReadState.user_id == user_id)
        .first()
    )
    if existing and (latest_msg_at is None or _as_utc(existing.last_read_at) >= _as_utc(latest_msg_at)):
        return False
    now = datetime.now(timezone.utc)
    if existing:
        existing.last_read_at = now
    else:
        db.add(ChannelReadState(channel_id=channel_id, user_id=user_id, last_read_at=now))
    return True


def _maybe_mark_dm_read(
    db: Session, thread_id: str, user_id: str, latest_msg_at: Optional[datetime]
) -> bool:
    existing = (
        db.query(DMReadState)
        .filter(DMReadState.dm_thread_id == thread_id, DMReadState.user_id == user_id)
        .first()
    )
    if existing and (latest_msg_at is None or _as_utc(existing.last_read_at) >= _as_utc(latest_msg_at)):
        return False
    now = datetime.now(timezone.utc)
    if existing:
        existing.last_read_at = now
    else:
        db.add(DMReadState(dm_thread_id=thread_id, user_id=user_id, last_read_at=now))
    return True


def _upsert_dm_read_state(db: Session, thread_id: str, user_id: str, now: datetime) -> None:
    updated = (
        db.query(DMReadState)
        .filter(DMReadState.dm_thread_id == thread_id, DMReadState.user_id == user_id)
        .update({"last_read_at": now}, synchronize_session=False)
    )
    if updated == 0:
        db.add(DMReadState(dm_thread_id=thread_id, user_id=user_id, last_read_at=now))


@router.get("/projects/{project_id}/channels", response_model=List[ChannelOut])
def list_project_channels(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    t0 = time.perf_counter()
    verify_project_access(db, project_id, current_user.id)
    channels = (
        db.query(Channel)
        .filter(Channel.project_id == project_id)
        .order_by(Channel.created_at.asc())
        .all()
    )
    unread_map: dict[str, int] = {}
    if channels:
        ch_ids = [c.id for c in channels]
        rows = (
            db.query(Message.channel_id, func.count(Message.id))
            .outerjoin(
                ChannelReadState,
                (ChannelReadState.channel_id == Message.channel_id)
                & (ChannelReadState.user_id == current_user.id),
            )
            .filter(
                Message.channel_id.in_(ch_ids),
                Message.sender_id != current_user.id,
                or_(
                    ChannelReadState.last_read_at.is_(None),
                    Message.created_at > ChannelReadState.last_read_at,
                ),
            )
            .group_by(Message.channel_id)
            .all()
        )
        unread_map = {cid: count for cid, count in rows if cid}

    logger.debug(
        "list_project_channels project=%s count=%d elapsed=%.1fms",
        project_id,
        len(channels),
        (time.perf_counter() - t0) * 1000,
    )
    return [
        ChannelOut(
            id=c.id,
            workspace_id=c.workspace_id,
            project_id=c.project_id,
            name=c.name,
            topic=c.topic,
            is_private=c.is_private,
            created_at=c.created_at,
            unread_count=unread_map.get(c.id, 0),
        )
        for c in channels
    ]


@router.post("/projects/{project_id}/channels", response_model=ChannelOut, status_code=status.HTTP_201_CREATED)
def create_channel(
    project_id: str,
    payload: ChannelCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _, _, _, _ = require_project_permission(db, project_id, current_user.id, "send_messages")
    exists = (
        db.query(Channel)
        .filter(Channel.project_id == project_id, Channel.name == payload.name.lower())
        .first()
    )
    if exists:
        raise HTTPException(status_code=400, detail="Channel with this name already exists in this project")

    ch = Channel(
        workspace_id=proj.workspace_id,
        project_id=project_id,
        name=payload.name.lower(),
        topic=payload.topic,
        is_private=payload.is_private,
        created_by_id=current_user.id,
    )
    db.add(ch)
    db.commit()
    db.refresh(ch)
    return ChannelOut(
        id=ch.id,
        workspace_id=ch.workspace_id,
        project_id=ch.project_id,
        name=ch.name,
        topic=ch.topic,
        is_private=ch.is_private,
        created_at=ch.created_at,
        unread_count=0,
    )


@router.get("/channels/{channel_id}/messages", response_model=List[MessageOut])
def list_channel_messages(
    channel_id: str,
    response: Response,
    limit: int = Query(default=40, ge=1, le=100),
    before_id: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    t0 = time.perf_counter()
    ch = db.get(Channel, channel_id)
    if not ch:
        raise HTTPException(status_code=404, detail="Channel not found")
    if ch.project_id:
        require_project_permission(db, ch.project_id, current_user.id, "send_messages")
    else:
        get_workspace_membership(db, ch.workspace_id, current_user.id)

    q = (
        db.query(Message)
        .options(*_message_load_options())
        .filter(Message.channel_id == channel_id)
    )
    if before_id:
        anchor = db.get(Message, before_id)
        if anchor:
            q = q.filter(Message.created_at < anchor.created_at)

    rows = q.order_by(Message.created_at.desc()).limit(limit + 1).all()
    has_more = len(rows) > limit
    msgs = rows[:limit]
    msgs.reverse()

    out = [_serialize_message_loaded(m) for m in msgs]

    if not before_id:
        latest_ts = msgs[-1].created_at if msgs else None
        if _maybe_mark_channel_read(db, channel_id, current_user.id, latest_ts):
            db.commit()

    response.headers["X-Has-More"] = "true" if has_more else "false"
    logger.info(
        "list_channel_messages channel=%s returned=%d has_more=%s elapsed=%.1fms",
        channel_id,
        len(out),
        has_more,
        (time.perf_counter() - t0) * 1000,
    )
    return out


@router.post("/channels/{channel_id}/read")
def mark_channel_read(
    channel_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ch = db.get(Channel, channel_id)
    if not ch:
        raise HTTPException(status_code=404, detail="Channel not found")
    get_workspace_membership(db, ch.workspace_id, current_user.id)
    _upsert_channel_read_state(db, channel_id, current_user.id, datetime.now(timezone.utc))
    db.commit()
    return {"status": "ok"}


def _validate_image_magic_bytes(ext: str, data: bytes) -> Optional[str]:
    if ext in (".jpg", ".jpeg"):
        return "image/jpeg" if data.startswith(b"\xff\xd8\xff") else None
    if ext == ".png":
        return "image/png" if data.startswith(b"\x89PNG\r\n\x1a\n") else None
    if ext == ".gif":
        return "image/gif" if data.startswith((b"GIF87a", b"GIF89a")) else None
    if ext == ".webp":
        return "image/webp" if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP" else None
    return None


async def _prepare_uploaded_chat_files(
    files: List[UploadFile],
    storage_prefix: str,
) -> list[tuple[str, str, int, str, bytes]]:
    settings = get_settings()
    if not files:
        raise HTTPException(status_code=400, detail="Please attach at least one file")
    if len(files) > 10:
        raise HTTPException(status_code=400, detail="Maximum 10 attachments per message")

    prepared: list[tuple[str, str, int, str, bytes]] = []
    for f in files:
        raw_name = Path(f.filename or "attachment").name or "attachment"
        ext = Path(raw_name).suffix.lower()
        if settings.ALLOWED_UPLOAD_EXTENSIONS and ext not in settings.ALLOWED_UPLOAD_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail=f"File type '{ext or 'unknown'}' is not supported.",
            )
        data = await f.read()
        if len(data) == 0:
            raise HTTPException(status_code=400, detail=f"Uploaded file '{raw_name}' is empty")
        if len(data) > settings.max_upload_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"File '{raw_name}' exceeds maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB} MB",
            )

        if ext in (".jpg", ".jpeg", ".png", ".gif", ".webp"):
            verified_mime = _validate_image_magic_bytes(ext, data)
            if not verified_mime:
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid or corrupted image content for '{raw_name}'",
                )
            mime_type = verified_mime
        else:
            mime_type = f.content_type or mimetypes.guess_type(raw_name)[0] or "application/octet-stream"

        storage_key = f"{storage_prefix}/{uuid.uuid4().hex}_{raw_name}"
        prepared.append((raw_name, mime_type, len(data), storage_key, data))
    return prepared


def _save_prepared_files_to_storage(prepared: list[tuple[str, str, int, str, bytes]]) -> list[str]:
    storage = get_storage_backend()
    saved_keys: list[str] = []
    try:
        for _, mime_type, _, storage_key, data in prepared:
            storage.save(storage_key, data, mime_type)
            saved_keys.append(storage_key)
    except Exception:
        for key in saved_keys:
            try:
                storage.delete(key)
            except Exception:
                pass
        raise
    return saved_keys


@router.post("/channels/{channel_id}/messages/upload", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
async def upload_channel_message_attachments(
    channel_id: str,
    content: str = Form(default=""),
    reply_to_id: Optional[str] = Form(default=None),
    files: List[UploadFile] = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ch = db.get(Channel, channel_id)
    if not ch:
        raise HTTPException(status_code=404, detail="Channel not found")
    if ch.project_id:
        require_project_permission(db, ch.project_id, current_user.id, "send_messages")
    else:
        get_workspace_membership(db, ch.workspace_id, current_user.id)

    prepared = await _prepare_uploaded_chat_files(files, f"chat/{ch.workspace_id}/channel_{channel_id}")
    saved_keys = _save_prepared_files_to_storage(prepared)
    text_content = content.strip() or (
        prepared[0][0] if len(prepared) == 1 else f"Shared {len(prepared)} attachments"
    )

    now = datetime.now(timezone.utc)
    try:
        msg = Message(
            workspace_id=ch.workspace_id,
            channel_id=channel_id,
            sender_id=current_user.id,
            content=text_content,
            reply_to_id=reply_to_id or None,
            created_at=now,
            updated_at=now,
        )
        db.add(msg)
        db.flush()

        created_attachments: list[AttachmentOut] = []
        for raw_name, mime_type, size_bytes, storage_key, _ in prepared:
            att = MessageAttachment(
                message_id=msg.id,
                file_id=None,
                filename=raw_name,
                content_type=mime_type,
                size_bytes=size_bytes,
                storage_key=storage_key,
            )
            db.add(att)
            db.flush()
            created_attachments.append(
                AttachmentOut(
                    id=att.id,
                    file_id=None,
                    filename=att.filename,
                    content_type=att.content_type,
                    size_bytes=att.size_bytes,
                )
            )

        notifs: list[Notification] = []
        notified_users: set[str] = {current_user.id}
        if ch.project_id:
            mentioned = resolve_mentioned_project_users(
                db, ch.project_id, msg.content, exclude_user_id=current_user.id
            )
            for mu in mentioned:
                if mu.id not in notified_users:
                    notified_users.add(mu.id)
                    notifs.append(
                        create_notification(
                            db,
                            user_id=mu.id,
                            workspace_id=ch.workspace_id,
                            project_id=ch.project_id,
                            actor_id=current_user.id,
                            type="mention",
                            title=f"Mentioned in #{ch.name}",
                            body=f"{current_user.full_name} mentioned you: {msg.content[:120]}",
                            link=f"/app/projects/{ch.project_id}/chat",
                        )
                    )

        reply_preview: Optional[ReplyPreviewOut] = None
        if reply_to_id:
            parent = (
                db.query(Message)
                .options(selectinload(Message.sender))
                .filter(Message.id == reply_to_id)
                .first()
            )
            if parent:
                reply_preview = ReplyPreviewOut(
                    id=parent.id,
                    sender_name=parent.sender.full_name if parent.sender else "Unknown",
                    content=parent.content[:140],
                )
                if parent.sender_id not in notified_users:
                    notified_users.add(parent.sender_id)
                    notifs.append(
                        create_notification(
                            db,
                            user_id=parent.sender_id,
                            workspace_id=ch.workspace_id,
                            project_id=ch.project_id,
                            actor_id=current_user.id,
                            type="message",
                            title=f"Reply in #{ch.name}",
                            body=f"{current_user.full_name}: {msg.content[:120]}",
                            link=f"/app/projects/{ch.project_id}/chat" if ch.project_id else "/app",
                        )
                    )

        if ch.project_id:
            p_members = db.query(ProjectMember).filter(ProjectMember.project_id == ch.project_id).all()
            for pm in p_members:
                if pm.user_id not in notified_users:
                    notified_users.add(pm.user_id)
                    notifs.append(
                        create_notification(
                            db,
                            user_id=pm.user_id,
                            workspace_id=ch.workspace_id,
                            project_id=ch.project_id,
                            actor_id=current_user.id,
                            type="message",
                            title=f"New message in #{ch.name}",
                            body=f"{current_user.full_name}: {msg.content[:120]}",
                            link=f"/app/projects/{ch.project_id}/chat",
                        )
                    )

        _upsert_channel_read_state(db, channel_id, current_user.id, now)
        db.commit()
    except Exception:
        db.rollback()
        storage = get_storage_backend()
        for key in saved_keys:
            try:
                storage.delete(key)
            except Exception:
                pass
        raise

    for n in notifs:
        push_notification_ws(n, actor=current_user)

    serialized = MessageOut(
        id=msg.id,
        workspace_id=msg.workspace_id,
        channel_id=msg.channel_id,
        dm_thread_id=None,
        sender_id=current_user.id,
        sender=UserSummary.model_validate(current_user),
        content=msg.content,
        reply_to_id=msg.reply_to_id,
        reply_preview=reply_preview,
        is_edited=False,
        created_at=msg.created_at,
        updated_at=msg.updated_at,
        reactions=[],
        attachments=created_attachments,
    )
    _dispatch_ws(
        ws_manager.broadcast_to_room,
        f"channel:{channel_id}",
        {
            "type": "message:new",
            "room": f"channel:{channel_id}",
            "message": serialized.model_dump(mode="json"),
        },
    )
    return serialized


@router.post("/channels/{channel_id}/messages", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
def post_channel_message(
    channel_id: str,
    payload: MessageCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    t0 = time.perf_counter()
    ch = db.get(Channel, channel_id)
    if not ch:
        raise HTTPException(status_code=404, detail="Channel not found")
    if ch.project_id:
        require_project_permission(db, ch.project_id, current_user.id, "send_messages")
    else:
        get_workspace_membership(db, ch.workspace_id, current_user.id)

    now = datetime.now(timezone.utc)
    msg = Message(
        workspace_id=ch.workspace_id,
        channel_id=channel_id,
        sender_id=current_user.id,
        content=payload.content.strip(),
        reply_to_id=payload.reply_to_id,
        created_at=now,
        updated_at=now,
    )
    db.add(msg)
    db.flush()

    created_attachments: list[AttachmentOut] = []
    if payload.attachment_file_ids:
        files = (
            db.query(FileItem)
            .filter(
                FileItem.id.in_(payload.attachment_file_ids),
                FileItem.workspace_id == ch.workspace_id,
            )
            .all()
        )
        for f in files:
            att = MessageAttachment(
                message_id=msg.id,
                file_id=f.id,
                filename=f.name,
                content_type=f.mime_type,
                size_bytes=f.size_bytes,
                storage_key=f.storage_key,
            )
            db.add(att)
            db.flush()
            created_attachments.append(
                AttachmentOut(
                    id=att.id,
                    file_id=att.file_id,
                    filename=att.filename,
                    content_type=att.content_type,
                    size_bytes=att.size_bytes,
                )
            )

    notifs: list[Notification] = []
    notified_users: set[str] = {current_user.id}

    if ch.project_id:
        mentioned = resolve_mentioned_project_users(
            db, ch.project_id, msg.content, exclude_user_id=current_user.id
        )
        for mu in mentioned:
            if mu.id not in notified_users:
                notified_users.add(mu.id)
                notifs.append(
                    create_notification(
                        db,
                        user_id=mu.id,
                        workspace_id=ch.workspace_id,
                        project_id=ch.project_id,
                        actor_id=current_user.id,
                        type="mention",
                        title=f"Mentioned in #{ch.name}",
                        body=f"{current_user.full_name} mentioned you: {msg.content[:120]}",
                        link=f"/app/projects/{ch.project_id}/chat",
                    )
                )

    reply_preview: Optional[ReplyPreviewOut] = None
    if payload.reply_to_id:
        parent = (
            db.query(Message)
            .options(selectinload(Message.sender))
            .filter(Message.id == payload.reply_to_id)
            .first()
        )
        if parent:
            reply_preview = ReplyPreviewOut(
                id=parent.id,
                sender_name=parent.sender.full_name if parent.sender else "Unknown",
                content=parent.content[:140],
            )
            if parent.sender_id not in notified_users:
                notified_users.add(parent.sender_id)
                notifs.append(
                    create_notification(
                        db,
                        user_id=parent.sender_id,
                        workspace_id=ch.workspace_id,
                        project_id=ch.project_id,
                        actor_id=current_user.id,
                        type="message",
                        title=f"Reply in #{ch.name}",
                        body=f"{current_user.full_name}: {msg.content[:120]}",
                        link=f"/app/projects/{ch.project_id}/chat" if ch.project_id else "/app",
                    )
                )

    if ch.project_id:
        p_members = db.query(ProjectMember).filter(ProjectMember.project_id == ch.project_id).all()
        for pm in p_members:
            if pm.user_id not in notified_users:
                notified_users.add(pm.user_id)
                notifs.append(
                    create_notification(
                        db,
                        user_id=pm.user_id,
                        workspace_id=ch.workspace_id,
                        project_id=ch.project_id,
                        actor_id=current_user.id,
                        type="message",
                        title=f"New message in #{ch.name}",
                        body=f"{current_user.full_name}: {msg.content[:120]}",
                        link=f"/app/projects/{ch.project_id}/chat",
                    )
                )

    _upsert_channel_read_state(db, channel_id, current_user.id, now)
    db.commit()
    for n in notifs:
        push_notification_ws(n, actor=current_user)
    t_db = (time.perf_counter() - t0) * 1000

    serialized = MessageOut(
        id=msg.id,
        workspace_id=msg.workspace_id,
        channel_id=msg.channel_id,
        dm_thread_id=None,
        sender_id=current_user.id,
        sender=UserSummary.model_validate(current_user),
        content=msg.content,
        reply_to_id=msg.reply_to_id,
        reply_preview=reply_preview,
        is_edited=False,
        created_at=msg.created_at,
        updated_at=msg.updated_at,
        reactions=[],
        attachments=created_attachments,
    )

    t_ws0 = time.perf_counter()
    _dispatch_ws(
        ws_manager.broadcast_to_room,
        f"channel:{channel_id}",
        {
            "type": "message:new",
            "room": f"channel:{channel_id}",
            "message": serialized.model_dump(mode="json"),
        },
    )
    t_ws = (time.perf_counter() - t_ws0) * 1000

    logger.info(
        "post_channel_message channel=%s db=%.1fms ws=%.1fms total=%.1fms",
        channel_id,
        t_db,
        t_ws,
        (time.perf_counter() - t0) * 1000,
    )
    return serialized


def _serialize_dm_threads(
    db: Session,
    current_user: User,
    threads: List[DirectMessageThread],
) -> List[DMThreadOut]:
    if not threads:
        return []

    # Deduplicate by unordered participant pair so a user pair never shows duplicate DM entries
    seen_pairs: set[tuple[str, str]] = set()
    unique_threads: List[DirectMessageThread] = []
    for t in threads:
        pair = (min(t.user_a_id, t.user_b_id), max(t.user_a_id, t.user_b_id))
        if pair in seen_pairs:
            continue
        seen_pairs.add(pair)
        unique_threads.append(t)

    thread_ids = [t.id for t in unique_threads]
    other_ids = [
        t.user_b_id if t.user_a_id == current_user.id else t.user_a_id
        for t in unique_threads
    ]
    users_by_id = {u.id: u for u in db.query(User).filter(User.id.in_(other_ids)).all()}

    unread_rows = (
        db.query(Message.dm_thread_id, func.count(Message.id))
        .outerjoin(
            DMReadState,
            (DMReadState.dm_thread_id == Message.dm_thread_id)
            & (DMReadState.user_id == current_user.id),
        )
        .filter(
            Message.dm_thread_id.in_(thread_ids),
            Message.sender_id != current_user.id,
            or_(
                DMReadState.last_read_at.is_(None),
                Message.created_at > DMReadState.last_read_at,
            ),
        )
        .group_by(Message.dm_thread_id)
        .all()
    )
    unread_map = {tid: count for tid, count in unread_rows if tid}

    latest_subq = (
        db.query(
            Message.dm_thread_id.label("tid"),
            func.max(Message.created_at).label("max_ts"),
        )
        .filter(Message.dm_thread_id.in_(thread_ids))
        .group_by(Message.dm_thread_id)
        .subquery()
    )
    latest_msgs = (
        db.query(Message)
        .join(
            latest_subq,
            (Message.dm_thread_id == latest_subq.c.tid)
            & (Message.created_at == latest_subq.c.max_ts),
        )
        .all()
    )
    preview_map = {m.dm_thread_id: m.content[:80] for m in latest_msgs if m.dm_thread_id}

    out = []
    for t in unique_threads:
        other_id = t.user_b_id if t.user_a_id == current_user.id else t.user_a_id
        other = users_by_id.get(other_id)
        if not other:
            continue
        out.append(
            DMThreadOut(
                id=t.id,
                workspace_id=t.workspace_id,
                other_user=UserSearchResultOut.model_validate(other),
                created_at=t.created_at,
                unread_count=unread_map.get(t.id, 0),
                last_message_preview=preview_map.get(t.id),
            )
        )
    return out


# --- Direct Messages ---
@router.get("/dms", response_model=List[DMThreadOut])
def list_all_my_dm_threads(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    threads = (
        db.query(DirectMessageThread)
        .filter(
            (DirectMessageThread.user_a_id == current_user.id)
            | (DirectMessageThread.user_b_id == current_user.id)
        )
        .order_by(DirectMessageThread.created_at.desc())
        .all()
    )
    return _serialize_dm_threads(db, current_user, threads)


@router.get("/workspaces/{workspace_id}/dms", response_model=List[DMThreadOut])
def list_dm_threads(
    workspace_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    t0 = time.perf_counter()
    get_workspace_membership(db, workspace_id, current_user.id)
    threads = (
        db.query(DirectMessageThread)
        .filter(
            (DirectMessageThread.user_a_id == current_user.id)
            | (DirectMessageThread.user_b_id == current_user.id),
        )
        .order_by(DirectMessageThread.created_at.desc())
        .all()
    )
    # Prefer threads scoped to this workspace first if both exist historically
    threads.sort(key=lambda t: (0 if t.workspace_id == workspace_id else 1))
    out = _serialize_dm_threads(db, current_user, threads)
    logger.debug(
        "list_dm_threads workspace=%s count=%d elapsed=%.1fms",
        workspace_id,
        len(out),
        (time.perf_counter() - t0) * 1000,
    )
    return out


@router.post("/dms", response_model=DMThreadOut, status_code=status.HTTP_201_CREATED)
def get_or_create_dm_thread(
    payload: DMThreadCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if payload.workspace_id:
        get_workspace_membership(db, payload.workspace_id, current_user.id)
    if payload.recipient_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot start a direct message with yourself")

    other = db.get(User, payload.recipient_id)
    if not other or not other.is_active:
        raise HTTPException(status_code=404, detail="Recipient user not found")

    ua, ub = sorted([current_user.id, payload.recipient_id])
    # Always reuse an existing canonical thread for this pair (prevents duplicates across workspaces/global)
    candidates = (
        db.query(DirectMessageThread)
        .filter(
            DirectMessageThread.user_a_id == ua,
            DirectMessageThread.user_b_id == ub,
        )
        .order_by(DirectMessageThread.created_at.asc())
        .all()
    )
    thread = None
    if candidates:
        for cand in candidates:
            if cand.workspace_id == payload.workspace_id:
                thread = cand
                break
        if not thread:
            thread = candidates[0]

    if not thread:
        resolved_ws_id: Optional[str] = None
        if payload.workspace_id:
            recipient_ws_member = (
                db.query(WorkspaceMember)
                .filter(
                    WorkspaceMember.workspace_id == payload.workspace_id,
                    WorkspaceMember.user_id == payload.recipient_id,
                )
                .first()
            )
            if recipient_ws_member:
                resolved_ws_id = payload.workspace_id
        thread = DirectMessageThread(
            workspace_id=resolved_ws_id,
            user_a_id=ua,
            user_b_id=ub,
        )
        db.add(thread)
        db.commit()
        db.refresh(thread)

    return DMThreadOut(
        id=thread.id,
        workspace_id=thread.workspace_id,
        other_user=UserSearchResultOut.model_validate(other),
        created_at=thread.created_at,
        unread_count=0,
    )


@router.get("/dms/{thread_id}/messages", response_model=List[MessageOut])
def list_dm_messages(
    thread_id: str,
    response: Response,
    limit: int = Query(default=40, ge=1, le=100),
    before_id: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    t0 = time.perf_counter()
    thread = db.get(DirectMessageThread, thread_id)
    if not thread or current_user.id not in (thread.user_a_id, thread.user_b_id):
        raise HTTPException(status_code=403, detail="Access denied to this direct message thread")

    q = (
        db.query(Message)
        .options(*_message_load_options())
        .filter(Message.dm_thread_id == thread_id)
    )
    if before_id:
        anchor = db.get(Message, before_id)
        if anchor:
            q = q.filter(Message.created_at < anchor.created_at)

    rows = q.order_by(Message.created_at.desc()).limit(limit + 1).all()
    has_more = len(rows) > limit
    msgs = rows[:limit]
    msgs.reverse()

    out = [_serialize_message_loaded(m) for m in msgs]

    if not before_id:
        latest_ts = msgs[-1].created_at if msgs else None
        if _maybe_mark_dm_read(db, thread_id, current_user.id, latest_ts):
            db.commit()

    response.headers["X-Has-More"] = "true" if has_more else "false"
    logger.info(
        "list_dm_messages thread=%s returned=%d has_more=%s elapsed=%.1fms",
        thread_id,
        len(out),
        has_more,
        (time.perf_counter() - t0) * 1000,
    )
    return out


@router.post("/dms/{thread_id}/messages/upload", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
async def upload_dm_message_attachments(
    thread_id: str,
    content: str = Form(default=""),
    reply_to_id: Optional[str] = Form(default=None),
    files: List[UploadFile] = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    thread = db.get(DirectMessageThread, thread_id)
    if not thread or current_user.id not in (thread.user_a_id, thread.user_b_id):
        raise HTTPException(status_code=403, detail="Access denied to this direct message thread")

    prepared = await _prepare_uploaded_chat_files(
        files, f"chat/{thread.workspace_id or 'global'}/dm_{thread_id}"
    )
    saved_keys = _save_prepared_files_to_storage(prepared)
    text_content = content.strip() or (
        prepared[0][0] if len(prepared) == 1 else f"Shared {len(prepared)} attachments"
    )

    now = datetime.now(timezone.utc)
    try:
        msg = Message(
            workspace_id=thread.workspace_id,
            dm_thread_id=thread_id,
            sender_id=current_user.id,
            content=text_content,
            reply_to_id=reply_to_id or None,
            created_at=now,
            updated_at=now,
        )
        db.add(msg)
        db.flush()

        created_attachments: list[AttachmentOut] = []
        for raw_name, mime_type, size_bytes, storage_key, _ in prepared:
            att = MessageAttachment(
                message_id=msg.id,
                file_id=None,
                filename=raw_name,
                content_type=mime_type,
                size_bytes=size_bytes,
                storage_key=storage_key,
            )
            db.add(att)
            db.flush()
            created_attachments.append(
                AttachmentOut(
                    id=att.id,
                    file_id=None,
                    filename=att.filename,
                    content_type=att.content_type,
                    size_bytes=att.size_bytes,
                )
            )

        reply_preview: Optional[ReplyPreviewOut] = None
        if reply_to_id:
            parent = (
                db.query(Message)
                .options(selectinload(Message.sender))
                .filter(Message.id == reply_to_id)
                .first()
            )
            if parent:
                reply_preview = ReplyPreviewOut(
                    id=parent.id,
                    sender_name=parent.sender.full_name if parent.sender else "Unknown",
                    content=parent.content[:140],
                )

        other_id = thread.user_b_id if thread.user_a_id == current_user.id else thread.user_a_id
        dm_notif = create_notification(
            db,
            user_id=other_id,
            workspace_id=thread.workspace_id,
            actor_id=current_user.id,
            type="message",
            title=f"Direct message from {current_user.full_name}",
            body=msg.content[:120],
            link=f"/app/dm/{thread.id}",
        )
        _upsert_dm_read_state(db, thread_id, current_user.id, now)
        db.commit()
    except Exception:
        db.rollback()
        storage = get_storage_backend()
        for key in saved_keys:
            try:
                storage.delete(key)
            except Exception:
                pass
        raise

    serialized = MessageOut(
        id=msg.id,
        workspace_id=msg.workspace_id,
        channel_id=None,
        dm_thread_id=msg.dm_thread_id,
        sender_id=current_user.id,
        sender=UserSummary.model_validate(current_user),
        content=msg.content,
        reply_to_id=msg.reply_to_id,
        reply_preview=reply_preview,
        is_edited=False,
        created_at=msg.created_at,
        updated_at=msg.updated_at,
        reactions=[],
        attachments=created_attachments,
    )
    payload_ws = {
        "type": "message:new",
        "room": f"dm:{thread_id}",
        "message": serialized.model_dump(mode="json"),
    }
    _dispatch_ws(ws_manager.broadcast_to_room, f"dm:{thread_id}", payload_ws)
    push_notification_ws(dm_notif, actor=current_user)
    return serialized


@router.post("/dms/{thread_id}/messages", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
def post_dm_message(
    thread_id: str,
    payload: MessageCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    t0 = time.perf_counter()
    thread = db.get(DirectMessageThread, thread_id)
    if not thread or current_user.id not in (thread.user_a_id, thread.user_b_id):
        raise HTTPException(status_code=403, detail="Access denied to this direct message thread")

    now = datetime.now(timezone.utc)
    msg = Message(
        workspace_id=thread.workspace_id,
        dm_thread_id=thread_id,
        sender_id=current_user.id,
        content=payload.content.strip(),
        reply_to_id=payload.reply_to_id,
        created_at=now,
        updated_at=now,
    )
    db.add(msg)
    db.flush()

    created_attachments: list[AttachmentOut] = []
    if payload.attachment_file_ids:
        files = (
            db.query(FileItem)
            .filter(
                FileItem.id.in_(payload.attachment_file_ids),
                FileItem.workspace_id == thread.workspace_id,
            )
            .all()
        )
        for f in files:
            att = MessageAttachment(
                message_id=msg.id,
                file_id=f.id,
                filename=f.name,
                content_type=f.mime_type,
                size_bytes=f.size_bytes,
                storage_key=f.storage_key,
            )
            db.add(att)
            db.flush()
            created_attachments.append(
                AttachmentOut(
                    id=att.id,
                    file_id=att.file_id,
                    filename=att.filename,
                    content_type=att.content_type,
                    size_bytes=att.size_bytes,
                )
            )

    reply_preview: Optional[ReplyPreviewOut] = None
    if payload.reply_to_id:
        parent = (
            db.query(Message)
            .options(selectinload(Message.sender))
            .filter(Message.id == payload.reply_to_id)
            .first()
        )
        if parent:
            reply_preview = ReplyPreviewOut(
                id=parent.id,
                sender_name=parent.sender.full_name if parent.sender else "Unknown",
                content=parent.content[:140],
            )

    other_id = thread.user_b_id if thread.user_a_id == current_user.id else thread.user_a_id
    dm_notif = create_notification(
        db,
        user_id=other_id,
        workspace_id=thread.workspace_id,
        actor_id=current_user.id,
        type="message",
        title=f"Direct message from {current_user.full_name}",
        body=msg.content[:120],
        link=f"/app/dm/{thread.id}",
    )

    _upsert_dm_read_state(db, thread_id, current_user.id, now)
    db.commit()
    t_db = (time.perf_counter() - t0) * 1000

    serialized = MessageOut(
        id=msg.id,
        workspace_id=msg.workspace_id,
        channel_id=None,
        dm_thread_id=msg.dm_thread_id,
        sender_id=current_user.id,
        sender=UserSummary.model_validate(current_user),
        content=msg.content,
        reply_to_id=msg.reply_to_id,
        reply_preview=reply_preview,
        is_edited=False,
        created_at=msg.created_at,
        updated_at=msg.updated_at,
        reactions=[],
        attachments=created_attachments,
    )

    t_ws0 = time.perf_counter()
    payload_ws = {
        "type": "message:new",
        "room": f"dm:{thread_id}",
        "message": serialized.model_dump(mode="json"),
    }
    _dispatch_ws(ws_manager.broadcast_to_room, f"dm:{thread_id}", payload_ws)
    push_notification_ws(dm_notif, actor=current_user)
    t_ws = (time.perf_counter() - t_ws0) * 1000

    logger.info(
        "post_dm_message thread=%s db=%.1fms ws=%.1fms total=%.1fms",
        thread_id,
        t_db,
        t_ws,
        (time.perf_counter() - t0) * 1000,
    )
    return serialized


# --- Message Edit / Delete / Reactions ---
@router.patch("/messages/{message_id}", response_model=MessageOut)
def edit_message(
    message_id: str,
    payload: MessageUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    msg = (
        db.query(Message)
        .options(*_message_load_options())
        .filter(Message.id == message_id)
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    if msg.sender_id != current_user.id:
        raise HTTPException(status_code=403, detail="You can only edit your own messages")
    if msg.channel_id:
        ch = db.get(Channel, msg.channel_id)
        if ch and ch.project_id:
            require_project_permission(db, ch.project_id, current_user.id, "edit_own_messages")

    msg.content = payload.content.strip()
    msg.is_edited = True
    db.commit()
    db.refresh(msg)
    serialized = _serialize_message_loaded(msg)
    room = f"channel:{msg.channel_id}" if msg.channel_id else f"dm:{msg.dm_thread_id}"
    _dispatch_ws(
        ws_manager.broadcast_to_room,
        room,
        {"type": "message:updated", "room": room, "message": serialized.model_dump(mode="json")},
    )
    return serialized


@router.delete("/messages/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_message(
    message_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    msg = db.get(Message, message_id)
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    if msg.dm_thread_id:
        thread = db.get(DirectMessageThread, msg.dm_thread_id)
        permitted = bool(
            thread
            and current_user.id in (thread.user_a_id, thread.user_b_id)
            and msg.sender_id == current_user.id
        )
    else:
        if not msg.workspace_id:
            raise HTTPException(status_code=403, detail="Not permitted to delete this message")
        ws_member = get_workspace_membership(db, msg.workspace_id, current_user.id)
        permitted = msg.sender_id == current_user.id or ws_member.role in ("owner", "admin")
        if msg.channel_id:
            ch = db.get(Channel, msg.channel_id)
            if ch and ch.project_id:
                _, _, _, _, allowed = get_effective_project_context(
                    db, ch.project_id, current_user.id
                )
                permitted = "delete_messages" in allowed or (
                    msg.sender_id == current_user.id and "edit_own_messages" in allowed
                )
    if not permitted:
        raise HTTPException(status_code=403, detail="Not permitted to delete this message")

    room = f"channel:{msg.channel_id}" if msg.channel_id else f"dm:{msg.dm_thread_id}"
    db.delete(msg)
    db.commit()
    _dispatch_ws(
        ws_manager.broadcast_to_room,
        room,
        {"type": "message:deleted", "room": room, "message_id": message_id},
    )


@router.post("/messages/{message_id}/reactions", response_model=MessageOut)
def toggle_reaction(
    message_id: str,
    payload: ReactionToggleIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    msg = db.get(Message, message_id)
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    if msg.dm_thread_id:
        thread = db.get(DirectMessageThread, msg.dm_thread_id)
        if not thread or current_user.id not in (thread.user_a_id, thread.user_b_id):
            raise HTTPException(status_code=403, detail="Access denied to this direct message thread")
    elif msg.workspace_id:
        get_workspace_membership(db, msg.workspace_id, current_user.id)
    else:
        raise HTTPException(status_code=403, detail="Access denied")

    existing = (
        db.query(MessageReaction)
        .filter(
            MessageReaction.message_id == message_id,
            MessageReaction.user_id == current_user.id,
            MessageReaction.emoji == payload.emoji,
        )
        .first()
    )
    if existing:
        db.delete(existing)
    else:
        db.add(MessageReaction(message_id=message_id, user_id=current_user.id, emoji=payload.emoji))
    db.commit()

    loaded = (
        db.query(Message)
        .options(*_message_load_options())
        .filter(Message.id == message_id)
        .first()
    )
    serialized = _serialize_message_loaded(loaded)
    room = f"channel:{loaded.channel_id}" if loaded.channel_id else f"dm:{loaded.dm_thread_id}"
    _dispatch_ws(
        ws_manager.broadcast_to_room,
        room,
        {"type": "message:updated", "room": room, "message": serialized.model_dump(mode="json")},
    )
    return serialized
