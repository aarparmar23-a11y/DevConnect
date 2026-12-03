from collections import defaultdict
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, get_workspace_membership, verify_project_access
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
from app.models.user import User
from app.schemas.core import UserSummary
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
from app.services.websocket import ws_manager

router = APIRouter(tags=["chat"])


def _serialize_message(db: Session, msg: Message) -> MessageOut:
    sender = db.get(User, msg.sender_id)
    reply_preview = None
    if msg.reply_to_id:
        parent = db.get(Message, msg.reply_to_id)
        if parent:
            parent_sender = db.get(User, parent.sender_id)
            reply_preview = ReplyPreviewOut(
                id=parent.id,
                sender_name=parent_sender.full_name if parent_sender else "Unknown",
                content=parent.content[:140],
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
        sender=UserSummary.model_validate(sender),
        content=msg.content,
        reply_to_id=msg.reply_to_id,
        reply_preview=reply_preview,
        is_edited=msg.is_edited,
        created_at=msg.created_at,
        updated_at=msg.updated_at,
        reactions=reactions,
        attachments=attachments,
    )


def _channel_unread_count(db: Session, channel: Channel, user_id: str) -> int:
    state = (
        db.query(ChannelReadState)
        .filter(ChannelReadState.channel_id == channel.id, ChannelReadState.user_id == user_id)
        .first()
    )
    q = db.query(Message).filter(
        Message.channel_id == channel.id,
        Message.sender_id != user_id,
    )
    if state:
        q = q.filter(Message.created_at > state.last_read_at)
    return q.count()


@router.get("/projects/{project_id}/channels", response_model=List[ChannelOut])
def list_project_channels(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    verify_project_access(db, project_id, current_user.id)
    channels = (
        db.query(Channel)
        .filter(Channel.project_id == project_id)
        .order_by(Channel.created_at.asc())
        .all()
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
            unread_count=_channel_unread_count(db, c, current_user.id),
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
    proj, _ = verify_project_access(db, project_id, current_user.id)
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
    limit: int = Query(default=60, le=150),
    before_id: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ch = db.get(Channel, channel_id)
    if not ch:
        raise HTTPException(status_code=404, detail="Channel not found")
    if ch.project_id:
        verify_project_access(db, ch.project_id, current_user.id)
    else:
        get_workspace_membership(db, ch.workspace_id, current_user.id)

    q = db.query(Message).filter(Message.channel_id == channel_id)
    if before_id:
        anchor = db.get(Message, before_id)
        if anchor:
            q = q.filter(Message.created_at < anchor.created_at)

    msgs = q.order_by(Message.created_at.desc()).limit(limit).all()
    msgs.reverse()

    # Mark channel as read
    state = (
        db.query(ChannelReadState)
        .filter(ChannelReadState.channel_id == channel_id, ChannelReadState.user_id == current_user.id)
        .first()
    )
    now = datetime.now(timezone.utc)
    if state:
        state.last_read_at = now
    else:
        db.add(ChannelReadState(channel_id=channel_id, user_id=current_user.id, last_read_at=now))
    db.commit()

    return [_serialize_message(db, m) for m in msgs]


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
    state = (
        db.query(ChannelReadState)
        .filter(ChannelReadState.channel_id == channel_id, ChannelReadState.user_id == current_user.id)
        .first()
    )
    now = datetime.now(timezone.utc)
    if state:
        state.last_read_at = now
    else:
        db.add(ChannelReadState(channel_id=channel_id, user_id=current_user.id, last_read_at=now))
    db.commit()
    return {"status": "ok"}


@router.post("/channels/{channel_id}/messages", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
async def post_channel_message(
    channel_id: str,
    payload: MessageCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ch = db.get(Channel, channel_id)
    if not ch:
        raise HTTPException(status_code=404, detail="Channel not found")
    if ch.project_id:
        verify_project_access(db, ch.project_id, current_user.id)
    else:
        get_workspace_membership(db, ch.workspace_id, current_user.id)

    msg = Message(
        workspace_id=ch.workspace_id,
        channel_id=channel_id,
        sender_id=current_user.id,
        content=payload.content.strip(),
        reply_to_id=payload.reply_to_id,
    )
    db.add(msg)
    db.flush()

    for fid in payload.attachment_file_ids:
        f = db.get(FileItem, fid)
        if f and f.workspace_id == ch.workspace_id:
            db.add(
                MessageAttachment(
                    message_id=msg.id,
                    file_id=f.id,
                    filename=f.name,
                    content_type=f.mime_type,
                    size_bytes=f.size_bytes,
                    storage_key=f.storage_key,
                )
            )

    # Notify replied-to user if different from sender
    if payload.reply_to_id:
        parent = db.get(Message, payload.reply_to_id)
        if parent and parent.sender_id != current_user.id:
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

    # Update sender's read state
    now = datetime.now(timezone.utc)
    state = (
        db.query(ChannelReadState)
        .filter(ChannelReadState.channel_id == channel_id, ChannelReadState.user_id == current_user.id)
        .first()
    )
    if state:
        state.last_read_at = now
    else:
        db.add(ChannelReadState(channel_id=channel_id, user_id=current_user.id, last_read_at=now))

    db.commit()
    db.refresh(msg)
    serialized = _serialize_message(db, msg)
    await ws_manager.broadcast_to_room(
        f"channel:{channel_id}",
        {"type": "message:new", "room": f"channel:{channel_id}", "message": serialized.model_dump(mode="json")},
    )
    return serialized


# --- Direct Messages ---
@router.get("/workspaces/{workspace_id}/dms", response_model=List[DMThreadOut])
def list_dm_threads(
    workspace_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_workspace_membership(db, workspace_id, current_user.id)
    threads = (
        db.query(DirectMessageThread)
        .filter(
            DirectMessageThread.workspace_id == workspace_id,
            (DirectMessageThread.user_a_id == current_user.id)
            | (DirectMessageThread.user_b_id == current_user.id),
        )
        .all()
    )
    out = []
    for t in threads:
        other_id = t.user_b_id if t.user_a_id == current_user.id else t.user_a_id
        other = db.get(User, other_id)
        if not other:
            continue
        last_msg = (
            db.query(Message)
            .filter(Message.dm_thread_id == t.id)
            .order_by(Message.created_at.desc())
            .first()
        )
        read_state = (
            db.query(DMReadState)
            .filter(DMReadState.dm_thread_id == t.id, DMReadState.user_id == current_user.id)
            .first()
        )
        unread_q = db.query(Message).filter(
            Message.dm_thread_id == t.id,
            Message.sender_id != current_user.id,
        )
        if read_state:
            unread_q = unread_q.filter(Message.created_at > read_state.last_read_at)

        out.append(
            DMThreadOut(
                id=t.id,
                workspace_id=t.workspace_id,
                other_user=UserSummary.model_validate(other),
                created_at=t.created_at,
                unread_count=unread_q.count(),
                last_message_preview=last_msg.content[:80] if last_msg else None,
            )
        )
    return out


@router.post("/dms", response_model=DMThreadOut, status_code=status.HTTP_201_CREATED)
def get_or_create_dm_thread(
    payload: DMThreadCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_workspace_membership(db, payload.workspace_id, current_user.id)
    get_workspace_membership(db, payload.workspace_id, payload.recipient_id)
    if payload.recipient_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot start a direct message with yourself")

    ua, ub = sorted([current_user.id, payload.recipient_id])
    thread = (
        db.query(DirectMessageThread)
        .filter(
            DirectMessageThread.workspace_id == payload.workspace_id,
            DirectMessageThread.user_a_id == ua,
            DirectMessageThread.user_b_id == ub,
        )
        .first()
    )
    if not thread:
        thread = DirectMessageThread(
            workspace_id=payload.workspace_id,
            user_a_id=ua,
            user_b_id=ub,
        )
        db.add(thread)
        db.commit()
        db.refresh(thread)

    other = db.get(User, payload.recipient_id)
    return DMThreadOut(
        id=thread.id,
        workspace_id=thread.workspace_id,
        other_user=UserSummary.model_validate(other),
        created_at=thread.created_at,
        unread_count=0,
    )


@router.get("/dms/{thread_id}/messages", response_model=List[MessageOut])
def list_dm_messages(
    thread_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    thread = db.get(DirectMessageThread, thread_id)
    if not thread or current_user.id not in (thread.user_a_id, thread.user_b_id):
        raise HTTPException(status_code=403, detail="Access denied to this direct message thread")

    msgs = (
        db.query(Message)
        .filter(Message.dm_thread_id == thread_id)
        .order_by(Message.created_at.asc())
        .limit(100)
        .all()
    )
    now = datetime.now(timezone.utc)
    state = (
        db.query(DMReadState)
        .filter(DMReadState.dm_thread_id == thread_id, DMReadState.user_id == current_user.id)
        .first()
    )
    if state:
        state.last_read_at = now
    else:
        db.add(DMReadState(dm_thread_id=thread_id, user_id=current_user.id, last_read_at=now))
    db.commit()
    return [_serialize_message(db, m) for m in msgs]


@router.post("/dms/{thread_id}/messages", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
async def post_dm_message(
    thread_id: str,
    payload: MessageCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    thread = db.get(DirectMessageThread, thread_id)
    if not thread or current_user.id not in (thread.user_a_id, thread.user_b_id):
        raise HTTPException(status_code=403, detail="Access denied to this direct message thread")

    msg = Message(
        workspace_id=thread.workspace_id,
        dm_thread_id=thread_id,
        sender_id=current_user.id,
        content=payload.content.strip(),
        reply_to_id=payload.reply_to_id,
    )
    db.add(msg)
    db.flush()

    for fid in payload.attachment_file_ids:
        f = db.get(FileItem, fid)
        if f and f.workspace_id == thread.workspace_id:
            db.add(
                MessageAttachment(
                    message_id=msg.id,
                    file_id=f.id,
                    filename=f.name,
                    content_type=f.mime_type,
                    size_bytes=f.size_bytes,
                    storage_key=f.storage_key,
                )
            )

    other_id = thread.user_b_id if thread.user_a_id == current_user.id else thread.user_a_id
    create_notification(
        db,
        user_id=other_id,
        workspace_id=thread.workspace_id,
        actor_id=current_user.id,
        type="message",
        title=f"Direct message from {current_user.full_name}",
        body=msg.content[:120],
        link=f"/app/dm/{thread.id}",
    )

    db.commit()
    db.refresh(msg)
    serialized = _serialize_message(db, msg)
    payload_ws = {"type": "message:new", "room": f"dm:{thread_id}", "message": serialized.model_dump(mode="json")}
    await ws_manager.broadcast_to_room(f"dm:{thread_id}", payload_ws)
    await ws_manager.send_to_user(other_id, {"type": "notification:new"})
    return serialized


# --- Message Edit / Delete / Reactions ---
@router.patch("/messages/{message_id}", response_model=MessageOut)
async def edit_message(
    message_id: str,
    payload: MessageUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    msg = db.get(Message, message_id)
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    if msg.sender_id != current_user.id:
        raise HTTPException(status_code=403, detail="You can only edit your own messages")

    msg.content = payload.content.strip()
    msg.is_edited = True
    db.commit()
    db.refresh(msg)
    serialized = _serialize_message(db, msg)
    room = f"channel:{msg.channel_id}" if msg.channel_id else f"dm:{msg.dm_thread_id}"
    await ws_manager.broadcast_to_room(
        room, {"type": "message:updated", "room": room, "message": serialized.model_dump(mode="json")}
    )
    return serialized


@router.delete("/messages/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_message(
    message_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    msg = db.get(Message, message_id)
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    ws_member = get_workspace_membership(db, msg.workspace_id, current_user.id)
    if msg.sender_id != current_user.id and ws_member.role not in ("owner", "admin"):
        raise HTTPException(status_code=403, detail="Not permitted to delete this message")

    room = f"channel:{msg.channel_id}" if msg.channel_id else f"dm:{msg.dm_thread_id}"
    db.delete(msg)
    db.commit()
    await ws_manager.broadcast_to_room(room, {"type": "message:deleted", "room": room, "message_id": message_id})


@router.post("/messages/{message_id}/reactions", response_model=MessageOut)
async def toggle_reaction(
    message_id: str,
    payload: ReactionToggleIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    msg = db.get(Message, message_id)
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    get_workspace_membership(db, msg.workspace_id, current_user.id)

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
    db.refresh(msg)
    serialized = _serialize_message(db, msg)
    room = f"channel:{msg.channel_id}" if msg.channel_id else f"dm:{msg.dm_thread_id}"
    await ws_manager.broadcast_to_room(
        room, {"type": "message:updated", "room": room, "message": serialized.model_dump(mode="json")}
    )
    return serialized
