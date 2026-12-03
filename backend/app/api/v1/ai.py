from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, verify_project_access
from app.db.session import get_db
from app.models.file import FileItem
from app.models.project import ActivityLog
from app.models.task import Task
from app.models.user import User
from app.schemas.domain import AIStatusOut, AISummarizeIn
from app.services.ai_ready import AIAssistantService
from app.services.storage import get_storage_backend

router = APIRouter(prefix="/ai", tags=["ai"])


@router.get("/status", response_model=AIStatusOut)
async def ai_status(current_user: User = Depends(get_current_user)):
    data = await AIAssistantService.get_status()
    return AIStatusOut(**data)


@router.post("/summarize-project")
async def summarize_project(
    payload: AISummarizeIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not payload.project_id:
        raise HTTPException(status_code=400, detail="project_id is required")
    proj, _ = verify_project_access(db, payload.project_id, current_user.id)

    tasks = db.query(Task).filter(Task.project_id == proj.id).all()
    acts = (
        db.query(ActivityLog)
        .filter(ActivityLog.project_id == proj.id)
        .order_by(ActivityLog.created_at.desc())
        .limit(20)
        .all()
    )
    try:
        summary = await AIAssistantService.summarize_project(
            proj.name,
            [f"[{t.status}] {t.title} ({t.priority})" for t in tasks],
            [a.summary for a in acts],
        )
        return {"summary": summary}
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))


@router.post("/summarize-document")
async def summarize_document(
    payload: AISummarizeIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not payload.file_id:
        raise HTTPException(status_code=400, detail="file_id is required")
    item = db.get(FileItem, payload.file_id)
    if not item:
        raise HTTPException(status_code=404, detail="File not found")
    verify_project_access(db, item.project_id, current_user.id)
    storage = get_storage_backend()
    raw = storage.read(item.storage_key)
    text = raw.decode("utf-8", errors="ignore")
    try:
        summary = await AIAssistantService.summarize_document(item.name, text)
        return {"summary": summary}
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
