from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.core.deps import get_current_user, require_workspace_owner
from app.db.session import get_db
from app.models.chat import Channel, Message
from app.models.file import FileItem, FilePermission
from app.models.project import Project, ProjectMember
from app.models.task import Task
from app.models.user import User
from app.models.workspace import Workspace
from app.schemas.domain import GlobalSearchOut, SearchResultItem
from app.services.rbac import get_effective_project_context_batch

router = APIRouter(prefix="/search", tags=["search"])


@router.get("", response_model=GlobalSearchOut)
def global_search(
    q: str = Query(min_length=1, max_length=120),
    workspace_id: str = Query(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Strictly verify caller owns the requested workspace before searching
    require_workspace_owner(db, workspace_id, current_user.id)
    pattern = f"%{q.strip()}%"

    owned_ws_ids = [
        row[0]
        for row in db.query(Workspace.id).filter(Workspace.owner_id == current_user.id).all()
    ]
    pm_proj_ids = [
        row[0]
        for row in db.query(ProjectMember.project_id)
        .filter(ProjectMember.user_id == current_user.id)
        .all()
    ]
    conds = [Project.created_by_id == current_user.id]
    if owned_ws_ids:
        conds.append(Project.workspace_id.in_(owned_ws_ids))
    if pm_proj_ids:
        conds.append(Project.id.in_(pm_proj_ids))

    candidate_projects = (
        db.query(Project)
        .options(joinedload(Project.workspace))
        .filter(or_(*conds))
        .all()
    )
    ctx_map = get_effective_project_context_batch(
        db, candidate_projects, None, None, current_user.id
    )
    accessible_projects = [
        p for p in candidate_projects if "view_project" in ctx_map.get(p.id, (None, set()))[1]
    ]
    accessible_project_ids = {p.id for p in accessible_projects}
    task_project_ids = {
        p.id for p in accessible_projects if "view_tasks" in ctx_map.get(p.id, (None, set()))[1]
    }
    file_project_ids = {
        p.id for p in accessible_projects if "view_files" in ctx_map.get(p.id, (None, set()))[1]
    }
    admin_or_owner_project_ids = {
        p.id
        for p in accessible_projects
        if (
            (ctx_map[p.id][0] and ctx_map[p.id][0].is_owner)
            or (
                "manage_project_settings" in ctx_map[p.id][1]
                and "delete_files" in ctx_map[p.id][1]
            )
        )
    }

    projects_res = [
        SearchResultItem(
            kind="project",
            id=p.id,
            title=f"{p.name} ({p.key})",
            subtitle=p.description,
            project_id=p.id,
            workspace_id=p.workspace_id,
            link=f"/app/projects/{p.id}",
            created_at=p.created_at,
        )
        for p in accessible_projects
        if (
            q.lower() in p.name.lower()
            or q.lower() in p.key.lower()
            or (p.description and q.lower() in p.description.lower())
        )
    ][:10]

    # Tasks
    tasks = (
        db.query(Task)
        .filter(
            Task.project_id.in_(task_project_ids),
            or_(Task.title.ilike(pattern), Task.description.ilike(pattern)),
        )
        .limit(12)
        .all()
        if task_project_ids
        else []
    )
    tasks_res = [
        SearchResultItem(
            kind="task",
            id=t.id,
            title=t.title,
            subtitle=f"Status: {t.status} · Priority: {t.priority}",
            project_id=t.project_id,
            workspace_id=t.workspace_id,
            link=f"/app/projects/{t.project_id}/tasks",
            created_at=t.created_at,
        )
        for t in tasks
    ]

    # Messages (strictly inside caller's accessible project channels)
    channel_rows = (
        db.query(Channel)
        .filter(Channel.project_id.in_(accessible_project_ids))
        .all()
        if accessible_project_ids
        else []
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
                    workspace_id=ch.workspace_id if ch else workspace_id,
                    link=f"/app/projects/{ch.project_id}/chat" if ch and ch.project_id else "/app",
                    created_at=m.created_at,
                )
            )

    # Files (strictly inside caller's accessible projects, respecting restricted visibility)
    files = (
        db.query(FileItem)
        .filter(
            FileItem.project_id.in_(file_project_ids),
            FileItem.name.ilike(pattern),
        )
        .limit(15)
        .all()
        if file_project_ids
        else []
    )
    restricted_ids = [
        f.id
        for f in files
        if f.visibility == "restricted"
        and f.project_id not in admin_or_owner_project_ids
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
            and f.project_id not in admin_or_owner_project_ids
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
                workspace_id=f.workspace_id,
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
