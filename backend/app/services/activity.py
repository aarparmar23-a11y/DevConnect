from typing import Any, Dict, Optional

from sqlalchemy.orm import Session

from app.models.notification import Notification
from app.models.project import ActivityLog


def record_activity(
    db: Session,
    *,
    workspace_id: str,
    action_type: str,
    summary: str,
    project_id: Optional[str] = None,
    actor_id: Optional[str] = None,
    entity_type: Optional[str] = None,
    entity_id: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> ActivityLog:
    entry = ActivityLog(
        workspace_id=workspace_id,
        project_id=project_id,
        actor_id=actor_id,
        action_type=action_type,
        summary=summary,
        entity_type=entity_type,
        entity_id=entity_id,
        metadata_json=metadata,
    )
    db.add(entry)
    return entry


def create_notification(
    db: Session,
    *,
    user_id: str,
    type: str,
    title: str,
    body: str,
    workspace_id: Optional[str] = None,
    project_id: Optional[str] = None,
    actor_id: Optional[str] = None,
    link: Optional[str] = None,
) -> Notification:
    notif = Notification(
        user_id=user_id,
        workspace_id=workspace_id,
        project_id=project_id,
        actor_id=actor_id,
        type=type,
        title=title,
        body=body,
        link=link,
    )
    db.add(notif)
    return notif
