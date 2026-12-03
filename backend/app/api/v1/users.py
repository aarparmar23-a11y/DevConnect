from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.core import UserProfileOut, UserSummary, UserUpdateIn

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me", response_model=UserProfileOut)
def read_profile(current_user: User = Depends(get_current_user)):
    return UserProfileOut.model_validate(current_user)


@router.patch("/me", response_model=UserProfileOut)
def update_profile(
    payload: UserUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if payload.username and payload.username.lower() != current_user.username:
        exists = db.query(User).filter(User.username == payload.username.lower()).first()
        if exists:
            raise HTTPException(status_code=400, detail="Username is already taken")
        current_user.username = payload.username.lower()

    for field in ("full_name", "avatar_url", "bio", "role_title", "status_text", "presence_status", "theme_preference"):
        val = getattr(payload, field)
        if val is not None:
            setattr(current_user, field, val)

    db.commit()
    db.refresh(current_user)
    return UserProfileOut.model_validate(current_user)


@router.get("/search", response_model=List[UserSummary])
def search_users(
    q: str = Query(min_length=1, max_length=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    pattern = f"%{q.strip()}%"
    users = (
        db.query(User)
        .filter(
            User.is_active.is_(True),
            or_(
                User.username.ilike(pattern),
                User.full_name.ilike(pattern),
                User.email.ilike(pattern),
            ),
        )
        .limit(15)
        .all()
    )
    return [UserSummary.model_validate(u) for u in users]
