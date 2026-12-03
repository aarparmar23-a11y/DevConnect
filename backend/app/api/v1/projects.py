from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.deps import (
    get_current_user,
    get_workspace_membership,
    require_workspace_admin,
    verify_project_access,
)
from app.db.session import get_db
from app.models.chat import Channel
from app.models.project import ActivityLog, Project, ProjectMember
from app.models.task import Task, TaskLabel
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.core import (
    ActivityLogOut,
    ProjectCreateIn,
    ProjectMemberAddIn,
    ProjectMemberOut,
    ProjectOut,
    ProjectUpdateIn,
    UserSummary,
)
from app.services.activity import record_activity

router = APIRouter(tags=["projects"])


def _serialize_project(db: Session, p: Project) -> ProjectOut:
    member_count = db.query(ProjectMember).filter(ProjectMember.project_id == p.id).count()
    task_count = db.query(Task).filter(Task.project_id == p.id).count()
    channel_count = db.query(Channel).filter(Channel.project_id == p.id).count()
    return ProjectOut(
        id=p.id,
        workspace_id=p.workspace_id,
        name=p.name,
        key=p.key,
        description=p.description,
        readme=p.readme,
        color=p.color,
        status=p.status,
        created_by_id=p.created_by_id,
        created_at=p.created_at,
        updated_at=p.updated_at,
        member_count=member_count,
        task_count=task_count,
        channel_count=channel_count,
    )


@router.get("/workspaces/{workspace_id}/projects", response_model=List[ProjectOut])
def list_projects(
    workspace_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ws_member = get_workspace_membership(db, workspace_id, current_user.id)
    projects = (
        db.query(Project)
        .filter(Project.workspace_id == workspace_id)
        .order_by(Project.created_at.desc())
        .all()
    )
    visible = []
    for p in projects:
        if ws_member.role in ("owner", "admin"):
            visible.append(_serialize_project(db, p))
        else:
            pm = (
                db.query(ProjectMember)
                .filter(ProjectMember.project_id == p.id, ProjectMember.user_id == current_user.id)
                .first()
            )
            if pm:
                visible.append(_serialize_project(db, p))
    return visible


@router.post("/workspaces/{workspace_id}/projects", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(
    workspace_id: str,
    payload: ProjectCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_workspace_membership(db, workspace_id, current_user.id)

    proj = Project(
        workspace_id=workspace_id,
        name=payload.name.strip(),
        key=payload.key.upper(),
        description=payload.description,
        readme=payload.readme or f"# {payload.name.strip()}\n\nProject overview and engineering notes.",
        color=payload.color,
        created_by_id=current_user.id,
    )
    db.add(proj)
    db.flush()

    # Add workspace members to the newly created project so collaboration starts smoothly
    ws_members = db.query(WorkspaceMember).filter(WorkspaceMember.workspace_id == workspace_id).all()
    for m in ws_members:
        role = "lead" if m.user_id == current_user.id else "member"
        db.add(ProjectMember(project_id=proj.id, user_id=m.user_id, role=role))

    # Default #general channel & default labels
    db.add(
        Channel(
            workspace_id=workspace_id,
            project_id=proj.id,
            name="general",
            topic=f"General discussion for {proj.name}",
            created_by_id=current_user.id,
        )
    )
    db.add_all([
        TaskLabel(project_id=proj.id, name="feature", color="#6366f1"),
        TaskLabel(project_id=proj.id, name="bug", color="#ef4444"),
        TaskLabel(project_id=proj.id, name="docs", color="#10b981"),
    ])

    record_activity(
        db,
        workspace_id=workspace_id,
        project_id=proj.id,
        actor_id=current_user.id,
        action_type="project.created",
        summary=f"{current_user.full_name} created project {proj.name} ({proj.key})",
        entity_type="project",
        entity_id=proj.id,
    )
    db.commit()
    db.refresh(proj)
    return _serialize_project(db, proj)


@router.get("/projects/{project_id}", response_model=ProjectOut)
def get_project(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _ = verify_project_access(db, project_id, current_user.id)
    return _serialize_project(db, proj)


@router.patch("/projects/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: str,
    payload: ProjectUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, ws_member = verify_project_access(db, project_id, current_user.id)
    pm = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == current_user.id)
        .first()
    )
    if ws_member.role not in ("owner", "admin") and (not pm or pm.role != "lead"):
        raise HTTPException(status_code=403, detail="Project lead or workspace admin required")

    for field in ("name", "description", "readme", "color", "status"):
        val = getattr(payload, field)
        if val is not None:
            setattr(proj, field, val)

    record_activity(
        db,
        workspace_id=proj.workspace_id,
        project_id=proj.id,
        actor_id=current_user.id,
        action_type="project.updated",
        summary=f"{current_user.full_name} updated settings for {proj.name}",
        entity_type="project",
        entity_id=proj.id,
    )
    db.commit()
    db.refresh(proj)
    return _serialize_project(db, proj)


@router.delete("/projects/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _ = verify_project_access(db, project_id, current_user.id)
    require_workspace_admin(db, proj.workspace_id, current_user.id)
    db.delete(proj)
    db.commit()


@router.get("/projects/{project_id}/members", response_model=List[ProjectMemberOut])
def list_project_members(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    verify_project_access(db, project_id, current_user.id)
    members = db.query(ProjectMember).filter(ProjectMember.project_id == project_id).all()
    out = []
    for pm in members:
        u = db.get(User, pm.user_id)
        if u:
            out.append(
                ProjectMemberOut(
                    id=pm.id,
                    project_id=pm.project_id,
                    user_id=pm.user_id,
                    role=pm.role,
                    added_at=pm.added_at,
                    user=UserSummary.model_validate(u),
                )
            )
    return out


@router.post("/projects/{project_id}/members", response_model=ProjectMemberOut, status_code=status.HTTP_201_CREATED)
def add_project_member(
    project_id: str,
    payload: ProjectMemberAddIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, ws_member = verify_project_access(db, project_id, current_user.id)
    if ws_member.role not in ("owner", "admin"):
        pm = (
            db.query(ProjectMember)
            .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == current_user.id)
            .first()
        )
        if not pm or pm.role != "lead":
            raise HTTPException(status_code=403, detail="Only project lead or workspace admin can add members")

    # Ensure user belongs to workspace
    get_workspace_membership(db, proj.workspace_id, payload.user_id)
    existing = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == payload.user_id)
        .first()
    )
    if existing:
        existing.role = payload.role
        pm = existing
    else:
        pm = ProjectMember(project_id=project_id, user_id=payload.user_id, role=payload.role)
        db.add(pm)
    db.commit()
    db.refresh(pm)
    u = db.get(User, pm.user_id)
    return ProjectMemberOut(
        id=pm.id,
        project_id=pm.project_id,
        user_id=pm.user_id,
        role=pm.role,
        added_at=pm.added_at,
        user=UserSummary.model_validate(u),
    )


@router.delete("/projects/{project_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_project_member(
    project_id: str,
    user_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _ = verify_project_access(db, project_id, current_user.id)
    require_workspace_admin(db, proj.workspace_id, current_user.id)
    pm = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == user_id)
        .first()
    )
    if not pm:
        raise HTTPException(status_code=404, detail="Project member not found")
    db.delete(pm)
    db.commit()


@router.get("/projects/{project_id}/activity", response_model=List[ActivityLogOut])
def project_activity(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    verify_project_access(db, project_id, current_user.id)
    logs = (
        db.query(ActivityLog)
        .filter(ActivityLog.project_id == project_id)
        .order_by(ActivityLog.created_at.desc())
        .limit(50)
        .all()
    )
    out = []
    for item in logs:
        actor = db.get(User, item.actor_id) if item.actor_id else None
        out.append(
            ActivityLogOut(
                id=item.id,
                workspace_id=item.workspace_id,
                project_id=item.project_id,
                actor_id=item.actor_id,
                actor=UserSummary.model_validate(actor) if actor else None,
                action_type=item.action_type,
                summary=item.summary,
                entity_type=item.entity_type,
                entity_id=item.entity_id,
                metadata_json=item.metadata_json,
                created_at=item.created_at,
            )
        )
    return out
