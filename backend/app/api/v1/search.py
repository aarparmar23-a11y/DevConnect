from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, get_workspace_membership
from app.db.session import get_db
from app.models.chat import Channel, Message
from app.models.file import FileItem, FilePermission
from app.models.project import Project, ProjectMember
from app.models.task import Task
from app.models.user import User
from app.schemas.domain import GlobalSearchOut, SearchResultItem

router = APIRouter(prefix="/search", tags=["search"])


@router.get("", response_model=GlobalSearchOut)
def global_search(
    q: str = Query(min_length=1, max_length=120),
    workspace_id: str = Query(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ws_member = get_workspace_membership(db, workspace_id, current_user.id)
    pattern = f"%{q.strip()}%"

    # Determine accessible projects
    all_projects = db.query(Project).filter(Project.workspace_id == workspace_id).all()
    if ws_member.role in ("owner", "admin"):
        accessible_project_ids = {p.id for p in all_projects}
    else:
        pm_ids = {
            pm.project_id
            for pm in db.query(ProjectMember).filter(ProjectMember.user_id == current_user.id).all()
        }
        accessible_project_ids = {p.id for p in all_projects if p.id in pm_ids}

    projects_res = [
        SearchResultItem(
            kind="project",
            id=p.id,
            title=f"{p.name} ({p.key})",
            subtitle=p.description,
            project_id=p.id,
            workspace_id=workspace_id,
            link=f"/app/projects/{p.id}",
            created_at=p.created_at,
        )
        for p in all_projects
        if p.id in accessible_project_ids
        and (
            q.lower() in p.name.lower()
            or q.lower() in p.key.lower()
            or (p.description and q.lower() in p.description.lower())
        )
    ][:10]

    # Tasks
    tasks = (
        db.query(Task)
        .filter(
            Task.workspace_id == workspace_id,
            Task.project_id.in_(accessible_project_ids) if accessible_project_ids else False,
            or_(Task.title.ilike(pattern), Task.description.ilike(pattern)),
        )
        .limit(12)
        .all()
    )
    tasks_res = [
        SearchResultItem(
            kind="task",
            id=t.id,
            title=t.title,
            subtitle=f"Status: {t.status} · Priority: {t.priority}",
            project_id=t.project_id,
            workspace_id=workspace_id,
            link=f"/app/projects/{t.project_id}/tasks",
            created_at=t.created_at,
        )
        for t in tasks
    ]

    # Messages (channels in accessible projects)
    channel_rows = (
        db.query(Channel)
        .filter(
            Channel.workspace_id == workspace_id,
            or_(Channel.project_id.is_(None), Channel.project_id.in_(accessible_project_ids) if accessible_project_ids else False),
        )
        .all()
    )
    channels_by_id = {c.id: c for c in channel_rows}
    messages_res = []
    if channels_by_id:
        msgs = (
            db.query(Message)
            .filter(Message.channel_id.in_(list(channels_by_id.keys())), Message.content.ilike(pattern))
            .order_by(Message.created_at.desc())
            .limit(12)
            .all()
        )
        for m in msgs:
            ch = channels_by_id.get(m.channel_id)
            messages_res.append(
                SearchResultItem(
                    kind="message",
                    id=m.id,
                    title=m.content[:100],
                    subtitle=f"#{ch.name}" if ch else "Channel message",
                    project_id=ch.project_id if ch else None,
                    workspace_id=workspace_id,
                    link=f"/app/projects/{ch.project_id}/chat" if ch and ch.project_id else "/app",
                    created_at=m.created_at,
                )
            )

    # Files (respecting restricted permissions)
    files = (
        db.query(FileItem)
        .filter(
            FileItem.workspace_id == workspace_id,
            FileItem.project_id.in_(accessible_project_ids) if accessible_project_ids else False,
            FileItem.name.ilike(pattern),
        )
        .limit(15)
        .all()
    )
    restricted_ids = [
        f.id
        for f in files
        if f.visibility == "restricted"
        and ws_member.role not in ("owner", "admin")
        and f.uploaded_by_id != current_user.id
    ]
    permitted_file_ids: set[str] = set()
    if restricted_ids:
        permitted_file_ids = {
            row[0]
            for row in db.query(FilePermission.file_id)
            .filter(
                FilePermission.file_id.in_(restricted_ids),
                FilePermission.user_id == current_user.id,
            )
            .all()
        }
    files_res = []
    for f in files:
        if (
            f.visibility == "restricted"
            and ws_member.role not in ("owner", "admin")
            and f.uploaded_by_id != current_user.id
            and f.id not in permitted_file_ids
        ):
            continue
        files_res.append(
            SearchResultItem(
                kind="file",
                id=f.id,
                title=f.name,
                subtitle=f"{f.mime_type} · {f.visibility}",
                project_id=f.project_id,
                workspace_id=workspace_id,
                link=f"/app/projects/{f.project_id}/files",
                created_at=f.created_at,
            )
        )

    return GlobalSearchOut(
        query=q,
        projects=projects_res,
        messages=messages_res,
        tasks=tasks_res,
        files=files_res,
    )
