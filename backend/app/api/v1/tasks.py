from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.core.deps import get_current_user, require_project_permission
from app.db.session import get_db
from app.models.notification import Notification
from app.models.project import Project, ProjectMember
from app.models.task import Task, TaskComment, TaskLabel
from app.models.user import User
from app.models.workspace import Workspace
from app.schemas.core import UserSummary
from app.schemas.domain import (
    TaskCommentCreateIn,
    TaskCommentOut,
    TaskCreateIn,
    TaskLabelCreateIn,
    TaskLabelOut,
    TaskLabelUpdateIn,
    TaskOut,
    TaskUpdateIn,
)
from app.services.activity import create_notification, record_activity
from app.services.realtime import (
    broadcast_project_event,
    push_notification_ws,
    resolve_mentioned_project_users,
)

router = APIRouter(tags=["tasks"])

STATUS_LABELS = {
    "backlog": "Backlog",
    "todo": "To Do",
    "in_progress": "In Progress",
    "review": "Review",
    "done": "Done",
}


def _verify_project_assignee(db: Session, project_id: str, assignee_id: str) -> User:
    user = db.get(User, assignee_id)
    if not user or not user.is_active:
        raise HTTPException(
            status_code=400,
            detail="Assignee must be an active member of this project",
        )
    proj = db.get(Project, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    ws = db.get(Workspace, proj.workspace_id)
    is_owner = proj.created_by_id == assignee_id or (ws and ws.owner_id == assignee_id)
    if not is_owner:
        pm = (
            db.query(ProjectMember)
            .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == assignee_id)
            .first()
        )
        if not pm:
            raise HTTPException(
                status_code=400,
                detail="Assignee must be an active member of this project",
            )
    return user


def _serialize_task(db: Session, t: Task) -> TaskOut:
    assignee = db.get(User, t.assignee_id) if t.assignee_id else None
    reporter = db.get(User, t.reporter_id) if t.reporter_id else None
    comment_count = db.query(TaskComment).filter(TaskComment.task_id == t.id).count()
    return TaskOut(
        id=t.id,
        workspace_id=t.workspace_id,
        project_id=t.project_id,
        title=t.title,
        description=t.description,
        status=t.status,
        priority=t.priority,
        position=t.position,
        assignee_id=t.assignee_id,
        assignee=UserSummary.model_validate(assignee) if assignee else None,
        reporter_id=t.reporter_id,
        reporter=UserSummary.model_validate(reporter) if reporter else None,
        due_date=t.due_date,
        labels=t.labels or [],
        mentioned_user_ids=list(t.mentioned_user_ids or []),
        comment_count=comment_count,
        created_at=t.created_at,
        updated_at=t.updated_at,
    )


@router.get("/projects/{project_id}/tasks", response_model=List[TaskOut])
def list_tasks(
    project_id: str,
    status_filter: Optional[str] = Query(default=None, alias="status"),
    priority: Optional[str] = Query(default=None),
    assignee_id: Optional[str] = Query(default=None),
    label: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=500, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_project_permission(db, project_id, current_user.id, "view_tasks")
    query = (
        db.query(Task)
        .options(joinedload(Task.assignee), joinedload(Task.reporter))
        .filter(Task.project_id == project_id)
    )
    if status_filter:
        query = query.filter(Task.status == status_filter)
    if priority:
        query = query.filter(Task.priority == priority)
    if assignee_id:
        query = query.filter(Task.assignee_id == assignee_id)
    if q:
        query = query.filter(Task.title.ilike(f"%{q.strip()}%"))

    tasks = query.order_by(Task.position.asc(), Task.created_at.desc()).offset(offset).limit(limit).all()
    if label:
        target_label = label.strip().lower()
        tasks = [
            t
            for t in tasks
            if any((lb or "").strip().lower() == target_label for lb in (t.labels or []))
        ]
    if not tasks:
        return []

    task_ids = [t.id for t in tasks]
    comment_counts = dict(
        db.query(TaskComment.task_id, func.count(TaskComment.id))
        .filter(TaskComment.task_id.in_(task_ids))
        .group_by(TaskComment.task_id)
        .all()
    )
    return [
        TaskOut(
            id=t.id,
            workspace_id=t.workspace_id,
            project_id=t.project_id,
            title=t.title,
            description=t.description,
            status=t.status,
            priority=t.priority,
            position=t.position,
            assignee_id=t.assignee_id,
            assignee=UserSummary.model_validate(t.assignee) if t.assignee else None,
            reporter_id=t.reporter_id,
            reporter=UserSummary.model_validate(t.reporter) if t.reporter else None,
            due_date=t.due_date,
            labels=t.labels or [],
            mentioned_user_ids=list(t.mentioned_user_ids or []),
            comment_count=comment_counts.get(t.id, 0),
            created_at=t.created_at,
            updated_at=t.updated_at,
        )
        for t in tasks
    ]


@router.post("/projects/{project_id}/tasks", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
def create_task(
    project_id: str,
    payload: TaskCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _, _, _, allowed = require_project_permission(
        db, project_id, current_user.id, "create_tasks"
    )
    assignee_user: Optional[User] = None
    if payload.assignee_id:
        if "assign_tasks" not in allowed:
            raise HTTPException(
                status_code=403, detail="Permission denied: 'assign_tasks' is required to assign tasks"
            )
        assignee_user = _verify_project_assignee(db, project_id, payload.assignee_id)

    mentioned_users = resolve_mentioned_project_users(
        db,
        project_id,
        payload.description or "",
        explicit_user_ids=payload.mentioned_user_ids,
        exclude_user_id=None,
    )
    resolved_mention_ids = [u.id for u in mentioned_users]

    max_pos = db.query(Task).filter(Task.project_id == project_id, Task.status == payload.status).count()

    task = Task(
        workspace_id=proj.workspace_id,
        project_id=project_id,
        title=payload.title.strip(),
        description=payload.description,
        status=payload.status,
        priority=payload.priority,
        position=max_pos,
        assignee_id=payload.assignee_id or None,
        reporter_id=current_user.id,
        due_date=payload.due_date,
        labels=payload.labels,
        mentioned_user_ids=resolved_mention_ids,
    )
    db.add(task)
    db.flush()

    record_activity(
        db,
        workspace_id=proj.workspace_id,
        project_id=project_id,
        actor_id=current_user.id,
        action_type="task.created",
        summary=f"{current_user.full_name} created task '{task.title}' in {STATUS_LABELS.get(task.status, task.status)}",
        entity_type="task",
        entity_id=task.id,
    )
    if assignee_user:
        record_activity(
            db,
            workspace_id=proj.workspace_id,
            project_id=project_id,
            actor_id=current_user.id,
            action_type="task.assigned",
            summary=f"{current_user.full_name} assigned '{task.title}' to {assignee_user.full_name}",
            entity_type="task",
            entity_id=task.id,
        )
    notify_mention_users = [u for u in mentioned_users if u.id != current_user.id]
    if notify_mention_users:
        names = ", ".join(u.full_name for u in notify_mention_users)
        record_activity(
            db,
            workspace_id=proj.workspace_id,
            project_id=project_id,
            actor_id=current_user.id,
            action_type="task.mentioned",
            summary=f"{current_user.full_name} mentioned {names} in '{task.title}'",
            entity_type="task",
            entity_id=task.id,
        )

    notifs: list[Notification] = []
    notified_users: set[str] = {current_user.id}
    task_link = f"/app/projects/{project_id}/tasks?task={task.id}"

    if task.assignee_id and task.assignee_id not in notified_users:
        notified_users.add(task.assignee_id)
        notifs.append(
            create_notification(
                db,
                user_id=task.assignee_id,
                workspace_id=proj.workspace_id,
                project_id=project_id,
                actor_id=current_user.id,
                type="task_assigned",
                title=f"New task assigned: {task.title}",
                body=f"{current_user.full_name} assigned '{task.title}' to you in {proj.name}.",
                link=task_link,
            )
        )

    for mu in notify_mention_users:
        if mu.id not in notified_users:
            notified_users.add(mu.id)
            notifs.append(
                create_notification(
                    db,
                    user_id=mu.id,
                    workspace_id=proj.workspace_id,
                    project_id=project_id,
                    actor_id=current_user.id,
                    type="mention",
                    title=f"Mentioned in '{task.title}'",
                    body=f"{current_user.full_name} mentioned you in '{task.title}' ({proj.name}).",
                    link=task_link,
                )
            )

    db.commit()
    db.refresh(task)
    out = _serialize_task(db, task)
    for n in notifs:
        push_notification_ws(n, actor=current_user)
    broadcast_project_event(project_id, "task:created", {"task": out.model_dump(mode="json")})
    return out


@router.patch("/tasks/{task_id}", response_model=TaskOut)
def update_task(
    task_id: str,
    payload: TaskUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    proj, _, _, _, allowed = require_project_permission(
        db, task.project_id, current_user.id, "view_tasks"
    )

    data = payload.model_dump(exclude_unset=True)
    if "assignee_id" in data and data["assignee_id"] == "":
        data["assignee_id"] = None

    is_owner_of_task = task.reporter_id == current_user.id or task.assignee_id == current_user.id
    can_edit_content = "edit_all_tasks" in allowed or ("edit_own_tasks" in allowed and is_owner_of_task)

    if "status" in data and data["status"] != task.status and "change_task_status" not in allowed:
        raise HTTPException(status_code=403, detail="Permission denied: 'change_task_status' required")
    if "assignee_id" in data and data["assignee_id"] != task.assignee_id and "assign_tasks" not in allowed:
        raise HTTPException(status_code=403, detail="Permission denied: 'assign_tasks' required")
    if "labels" in data and data["labels"] != (task.labels or []):
        if "manage_labels" not in allowed and not can_edit_content:
            raise HTTPException(status_code=403, detail="Permission denied to update task labels")
    for field in ("title", "description", "priority", "due_date", "mentioned_user_ids"):
        if field in data and data[field] != getattr(task, field) and not can_edit_content:
            raise HTTPException(
                status_code=403,
                detail="Permission denied: 'edit_all_tasks' or 'edit_own_tasks' required",
            )
    if "position" in data and "change_task_status" not in allowed and not can_edit_content:
        raise HTTPException(status_code=403, detail="Permission denied to reorder task")

    new_assignee_user: Optional[User] = None
    if "assignee_id" in data and data["assignee_id"] and data["assignee_id"] != task.assignee_id:
        new_assignee_user = _verify_project_assignee(db, task.project_id, data["assignee_id"])

    prev_status = task.status
    prev_assignee = task.assignee_id
    prev_mentioned_ids = set(task.mentioned_user_ids or [])

    newly_mentioned: list[User] = []
    if "description" in data or "mentioned_user_ids" in data:
        next_desc = data["description"] if "description" in data else (task.description or "")
        explicit_ids = (
            data.get("mentioned_user_ids")
            if "mentioned_user_ids" in data
            else (task.mentioned_user_ids or [])
        )
        mentioned_users = resolve_mentioned_project_users(
            db,
            task.project_id,
            next_desc or "",
            explicit_user_ids=explicit_ids,
            exclude_user_id=None,
        )
        data["mentioned_user_ids"] = [u.id for u in mentioned_users]
        newly_mentioned = [
            u for u in mentioned_users if u.id not in prev_mentioned_ids and u.id != current_user.id
        ]

    for k, v in data.items():
        setattr(task, k, v)

    notifs: list[Notification] = []
    notified_users: set[str] = {current_user.id}
    task_link = f"/app/projects/{task.project_id}/tasks?task={task.id}"

    if "assignee_id" in data and task.assignee_id != prev_assignee:
        if new_assignee_user:
            record_activity(
                db,
                workspace_id=task.workspace_id,
                project_id=task.project_id,
                actor_id=current_user.id,
                action_type="task.assigned",
                summary=f"{current_user.full_name} assigned '{task.title}' to {new_assignee_user.full_name}",
                entity_type="task",
                entity_id=task.id,
            )
            if task.assignee_id and task.assignee_id not in notified_users:
                notified_users.add(task.assignee_id)
                notifs.append(
                    create_notification(
                        db,
                        user_id=task.assignee_id,
                        workspace_id=task.workspace_id,
                        project_id=task.project_id,
                        actor_id=current_user.id,
                        type="task_assigned",
                        title=f"Task assigned: {task.title}",
                        body=f"{current_user.full_name} assigned '{task.title}' to you in {proj.name}.",
                        link=task_link,
                    )
                )
        else:
            record_activity(
                db,
                workspace_id=task.workspace_id,
                project_id=task.project_id,
                actor_id=current_user.id,
                action_type="task.unassigned",
                summary=f"{current_user.full_name} unassigned '{task.title}'",
                entity_type="task",
                entity_id=task.id,
            )

    if newly_mentioned:
        names = ", ".join(u.full_name for u in newly_mentioned)
        record_activity(
            db,
            workspace_id=task.workspace_id,
            project_id=task.project_id,
            actor_id=current_user.id,
            action_type="task.mentioned",
            summary=f"{current_user.full_name} mentioned {names} in '{task.title}'",
            entity_type="task",
            entity_id=task.id,
        )
        for mu in newly_mentioned:
            if mu.id not in notified_users:
                notified_users.add(mu.id)
                notifs.append(
                    create_notification(
                        db,
                        user_id=mu.id,
                        workspace_id=task.workspace_id,
                        project_id=task.project_id,
                        actor_id=current_user.id,
                        type="mention",
                        title=f"Mentioned in '{task.title}'",
                        body=f"{current_user.full_name} mentioned you in '{task.title}' ({proj.name}).",
                        link=task_link,
                    )
                )

    if payload.status and payload.status != prev_status:
        record_activity(
            db,
            workspace_id=task.workspace_id,
            project_id=task.project_id,
            actor_id=current_user.id,
            action_type="task.moved",
            summary=f"{current_user.full_name} moved '{task.title}' to {STATUS_LABELS.get(task.status, task.status)}",
            entity_type="task",
            entity_id=task.id,
        )
        for uid in (task.assignee_id, task.reporter_id):
            if uid and uid not in notified_users:
                notified_users.add(uid)
                notifs.append(
                    create_notification(
                        db,
                        user_id=uid,
                        workspace_id=task.workspace_id,
                        project_id=task.project_id,
                        actor_id=current_user.id,
                        type="task_status",
                        title=f"Task moved to {STATUS_LABELS.get(task.status, task.status)}",
                        body=f"{current_user.full_name} moved '{task.title}' to {STATUS_LABELS.get(task.status, task.status)}.",
                        link=task_link,
                    )
                )

    db.commit()
    db.refresh(task)
    out = _serialize_task(db, task)
    for n in notifs:
        push_notification_ws(n, actor=current_user)
    broadcast_project_event(
        task.project_id, "task:updated", {"task": out.model_dump(mode="json")}
    )
    return out


@router.delete("/tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task(
    task_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    require_project_permission(db, task.project_id, current_user.id, "delete_tasks")
    project_id = task.project_id
    record_activity(
        db,
        workspace_id=task.workspace_id,
        project_id=project_id,
        actor_id=current_user.id,
        action_type="task.deleted",
        summary=f"{current_user.full_name} deleted task '{task.title}'",
        entity_type="task",
        entity_id=task_id,
    )
    db.delete(task)
    db.commit()
    broadcast_project_event(project_id, "task:deleted", {"task_id": task_id})


@router.get("/tasks/{task_id}/comments", response_model=List[TaskCommentOut])
def list_task_comments(
    task_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    require_project_permission(db, task.project_id, current_user.id, "view_tasks")
    comments = (
        db.query(TaskComment)
        .options(joinedload(TaskComment.author))
        .filter(TaskComment.task_id == task_id)
        .order_by(TaskComment.created_at.asc())
        .all()
    )
    return [
        TaskCommentOut(
            id=c.id,
            task_id=c.task_id,
            author_id=c.author_id,
            author=UserSummary.model_validate(c.author) if c.author else None,
            content=c.content,
            mentioned_user_ids=list(c.mentioned_user_ids or []),
            created_at=c.created_at,
        )
        for c in comments
    ]


@router.post("/tasks/{task_id}/comments", response_model=TaskCommentOut, status_code=status.HTTP_201_CREATED)
def add_task_comment(
    task_id: str,
    payload: TaskCommentCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    proj, _, _, _, _ = require_project_permission(
        db, task.project_id, current_user.id, "comment_on_tasks"
    )

    mentioned_all = resolve_mentioned_project_users(
        db,
        task.project_id,
        payload.content,
        explicit_user_ids=payload.mentioned_user_ids,
        exclude_user_id=None,
    )
    comment = TaskComment(
        task_id=task_id,
        author_id=current_user.id,
        content=payload.content.strip(),
        mentioned_user_ids=[u.id for u in mentioned_all],
    )
    db.add(comment)
    notifs: list[Notification] = []
    notified: set[str] = {current_user.id}
    task_link = f"/app/projects/{task.project_id}/tasks?task={task.id}"

    mentioned_targets = [u for u in mentioned_all if u.id != current_user.id]
    if mentioned_targets:
        record_activity(
            db,
            workspace_id=task.workspace_id,
            project_id=task.project_id,
            actor_id=current_user.id,
            action_type="task.mentioned",
            summary=f"{current_user.full_name} mentioned {', '.join(u.full_name for u in mentioned_targets)} in a comment on '{task.title}'",
            entity_type="task",
            entity_id=task.id,
        )

    for mu in mentioned_targets:
        if mu.id not in notified:
            notified.add(mu.id)
            notifs.append(
                create_notification(
                    db,
                    user_id=mu.id,
                    workspace_id=task.workspace_id,
                    project_id=task.project_id,
                    actor_id=current_user.id,
                    type="mention",
                    title=f"Mentioned in '{task.title}'",
                    body=f"{current_user.full_name} mentioned you in '{task.title}' ({proj.name}): {comment.content[:120]}",
                    link=task_link,
                )
            )

    for uid in (task.assignee_id, task.reporter_id):
        if uid and uid not in notified:
            notified.add(uid)
            notifs.append(
                create_notification(
                    db,
                    user_id=uid,
                    workspace_id=task.workspace_id,
                    project_id=task.project_id,
                    actor_id=current_user.id,
                    type="task_comment",
                    title=f"Comment on '{task.title}'",
                    body=f"{current_user.full_name}: {comment.content[:120]}",
                    link=task_link,
                )
            )
    db.commit()
    db.refresh(comment)
    for n in notifs:
        push_notification_ws(n, actor=current_user)
    broadcast_project_event(
        task.project_id,
        "task:updated",
        {"task": _serialize_task(db, task).model_dump(mode="json")},
    )
    return TaskCommentOut(
        id=comment.id,
        task_id=comment.task_id,
        author_id=comment.author_id,
        author=UserSummary.model_validate(current_user),
        content=comment.content,
        mentioned_user_ids=list(comment.mentioned_user_ids or []),
        created_at=comment.created_at,
    )


@router.get("/projects/{project_id}/labels", response_model=List[TaskLabelOut])
def list_labels(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_project_permission(db, project_id, current_user.id, "view_tasks")
    labels = (
        db.query(TaskLabel)
        .filter(TaskLabel.project_id == project_id)
        .order_by(TaskLabel.name.asc())
        .all()
    )
    return [TaskLabelOut.model_validate(lb) for lb in labels]


@router.post("/projects/{project_id}/labels", response_model=TaskLabelOut, status_code=status.HTTP_201_CREATED)
def create_label(
    project_id: str,
    payload: TaskLabelCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_project_permission(db, project_id, current_user.id, "manage_labels")
    clean_name = payload.name.strip()
    dup = (
        db.query(TaskLabel)
        .filter(
            TaskLabel.project_id == project_id,
            func.lower(TaskLabel.name) == clean_name.lower(),
        )
        .first()
    )
    if dup:
        raise HTTPException(status_code=400, detail="A label with this name already exists")
    lb = TaskLabel(project_id=project_id, name=clean_name, color=payload.color)
    db.add(lb)
    db.commit()
    db.refresh(lb)
    out = TaskLabelOut.model_validate(lb)
    broadcast_project_event(project_id, "label:created", {"label": out.model_dump(mode="json")})
    return out


@router.patch("/labels/{label_id}", response_model=TaskLabelOut)
def update_label(
    label_id: str,
    payload: TaskLabelUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    lb = db.get(TaskLabel, label_id)
    if not lb:
        raise HTTPException(status_code=404, detail="Label not found")
    require_project_permission(db, lb.project_id, current_user.id, "manage_labels")

    old_name = lb.name
    if payload.name is not None:
        clean_name = payload.name.strip()
        dup = (
            db.query(TaskLabel)
            .filter(
                TaskLabel.project_id == lb.project_id,
                func.lower(TaskLabel.name) == clean_name.lower(),
                TaskLabel.id != label_id,
            )
            .first()
        )
        if dup:
            raise HTTPException(status_code=400, detail="Another label with this name already exists")
        lb.name = clean_name
        if clean_name != old_name:
            project_tasks = db.query(Task).filter(Task.project_id == lb.project_id).all()
            for t in project_tasks:
                if t.labels:
                    updated_labels = [
                        clean_name if item.lower() == old_name.lower() else item
                        for item in t.labels
                    ]
                    if updated_labels != t.labels:
                        t.labels = updated_labels

    if payload.color is not None:
        lb.color = payload.color

    db.commit()
    db.refresh(lb)
    out = TaskLabelOut.model_validate(lb)
    broadcast_project_event(
        lb.project_id,
        "label:updated",
        {"label": out.model_dump(mode="json"), "old_name": old_name},
    )
    return out


@router.delete("/labels/{label_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_label(
    label_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    lb = db.get(TaskLabel, label_id)
    if not lb:
        raise HTTPException(status_code=404, detail="Label not found")
    require_project_permission(db, lb.project_id, current_user.id, "manage_labels")
    project_id = lb.project_id
    old_name = lb.name

    project_tasks = db.query(Task).filter(Task.project_id == project_id).all()
    for t in project_tasks:
        if t.labels:
            filtered = [item for item in t.labels if item.lower() != old_name.lower()]
            if filtered != t.labels:
                t.labels = filtered

    db.delete(lb)
    db.commit()
    broadcast_project_event(
        project_id, "label:deleted", {"label_id": label_id, "name": old_name}
    )
    return None
