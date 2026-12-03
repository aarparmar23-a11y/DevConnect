from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, verify_project_access
from app.db.session import get_db
from app.models.task import Task, TaskComment, TaskLabel
from app.models.user import User
from app.schemas.core import UserSummary
from app.schemas.domain import (
    TaskCommentCreateIn,
    TaskCommentOut,
    TaskCreateIn,
    TaskLabelCreateIn,
    TaskLabelOut,
    TaskOut,
    TaskUpdateIn,
)
from app.services.activity import create_notification, record_activity

router = APIRouter(tags=["tasks"])

STATUS_LABELS = {
    "backlog": "Backlog",
    "todo": "To Do",
    "in_progress": "In Progress",
    "review": "Review",
    "done": "Done",
}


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
    q: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    verify_project_access(db, project_id, current_user.id)
    query = db.query(Task).filter(Task.project_id == project_id)
    if status_filter:
        query = query.filter(Task.status == status_filter)
    if priority:
        query = query.filter(Task.priority == priority)
    if assignee_id:
        query = query.filter(Task.assignee_id == assignee_id)
    if q:
        query = query.filter(Task.title.ilike(f"%{q.strip()}%"))

    tasks = query.order_by(Task.position.asc(), Task.created_at.desc()).all()
    return [_serialize_task(db, t) for t in tasks]


@router.post("/projects/{project_id}/tasks", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
def create_task(
    project_id: str,
    payload: TaskCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _ = verify_project_access(db, project_id, current_user.id)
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
    if task.assignee_id and task.assignee_id != current_user.id:
        create_notification(
            db,
            user_id=task.assignee_id,
            workspace_id=proj.workspace_id,
            project_id=project_id,
            actor_id=current_user.id,
            type="task_assigned",
            title="New task assigned to you",
            body=f"{current_user.full_name} assigned '{task.title}' to you.",
            link=f"/app/projects/{project_id}/tasks",
        )

    db.commit()
    db.refresh(task)
    return _serialize_task(db, task)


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
    verify_project_access(db, task.project_id, current_user.id)

    prev_status = task.status
    prev_assignee = task.assignee_id

    data = payload.model_dump(exclude_unset=True)
    for k, v in data.items():
        if k == "assignee_id" and v == "":
            v = None
        setattr(task, k, v)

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

    if "assignee_id" in data and task.assignee_id and task.assignee_id != prev_assignee and task.assignee_id != current_user.id:
        create_notification(
            db,
            user_id=task.assignee_id,
            workspace_id=task.workspace_id,
            project_id=task.project_id,
            actor_id=current_user.id,
            type="task_assigned",
            title="Task assigned to you",
            body=f"{current_user.full_name} assigned '{task.title}' to you.",
            link=f"/app/projects/{task.project_id}/tasks",
        )

    db.commit()
    db.refresh(task)
    return _serialize_task(db, task)


@router.delete("/tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task(
    task_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    verify_project_access(db, task.project_id, current_user.id)
    db.delete(task)
    db.commit()


@router.get("/tasks/{task_id}/comments", response_model=List[TaskCommentOut])
def list_task_comments(
    task_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = db.get(Task, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    verify_project_access(db, task.project_id, current_user.id)
    comments = (
        db.query(TaskComment)
        .filter(TaskComment.task_id == task_id)
        .order_by(TaskComment.created_at.asc())
        .all()
    )
    out = []
    for c in comments:
        author = db.get(User, c.author_id) if c.author_id else None
        out.append(
            TaskCommentOut(
                id=c.id,
                task_id=c.task_id,
                author_id=c.author_id,
                author=UserSummary.model_validate(author) if author else None,
                content=c.content,
                created_at=c.created_at,
            )
        )
    return out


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
    verify_project_access(db, task.project_id, current_user.id)

    comment = TaskComment(
        task_id=task_id,
        author_id=current_user.id,
        content=payload.content.strip(),
    )
    db.add(comment)
    if task.assignee_id and task.assignee_id != current_user.id:
        create_notification(
            db,
            user_id=task.assignee_id,
            workspace_id=task.workspace_id,
            project_id=task.project_id,
            actor_id=current_user.id,
            type="task_assigned",
            title=f"Comment on '{task.title}'",
            body=f"{current_user.full_name}: {comment.content[:120]}",
            link=f"/app/projects/{task.project_id}/tasks",
        )
    db.commit()
    db.refresh(comment)
    return TaskCommentOut(
        id=comment.id,
        task_id=comment.task_id,
        author_id=comment.author_id,
        author=UserSummary.model_validate(current_user),
        content=comment.content,
        created_at=comment.created_at,
    )


@router.get("/projects/{project_id}/labels", response_model=List[TaskLabelOut])
def list_labels(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    verify_project_access(db, project_id, current_user.id)
    labels = db.query(TaskLabel).filter(TaskLabel.project_id == project_id).all()
    return [TaskLabelOut.model_validate(lb) for lb in labels]


@router.post("/projects/{project_id}/labels", response_model=TaskLabelOut, status_code=status.HTTP_201_CREATED)
def create_label(
    project_id: str,
    payload: TaskLabelCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    verify_project_access(db, project_id, current_user.id)
    lb = TaskLabel(project_id=project_id, name=payload.name.strip().lower(), color=payload.color)
    db.add(lb)
    db.commit()
    db.refresh(lb)
    return TaskLabelOut.model_validate(lb)
