import secrets
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.deps import get_current_user
from app.core.logging import logger
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.db.session import get_db
from app.models.user import PasswordResetToken, RefreshToken, User
from app.models.workspace import Workspace, WorkspaceMember
from app.schemas.core import (
    LoginIn,
    PasswordResetConfirmIn,
    PasswordResetRequestIn,
    RefreshIn,
    RegisterIn,
    TokenPairOut,
    UserProfileOut,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _issue_tokens(db: Session, user: User) -> TokenPairOut:
    access_token = create_access_token(user.id)
    refresh_token, jti, expires_at = create_refresh_token(user.id)
    db.add(RefreshToken(user_id=user.id, token_jti=jti, expires_at=expires_at))
    db.commit()
    db.refresh(user)
    return TokenPairOut(
        access_token=access_token,
        refresh_token=refresh_token,
        user=UserProfileOut.model_validate(user),
    )


@router.post("/register", response_model=TokenPairOut, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterIn, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    username = payload.username.lower().strip()

    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=400, detail="An account with this email already exists")
    if db.query(User).filter(User.username == username).first():
        raise HTTPException(status_code=400, detail="This username is already taken")

    user = User(
        email=email,
        username=username,
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
        presence_status="online",
    )
    db.add(user)
    db.flush()

    # Create a personal starter workspace for newly registered users
    slug_base = f"{username}-workspace"
    slug = slug_base
    idx = 1
    while db.query(Workspace).filter(Workspace.slug == slug).first():
        slug = f"{slug_base}-{idx}"
        idx += 1

    ws = Workspace(
        name=f"{user.full_name.split()[0]}'s Workspace",
        slug=slug,
        description="Personal developer workspace",
        icon_color="#6366f1",
        owner_id=user.id,
    )
    db.add(ws)
    db.flush()
    db.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role="owner"))

    return _issue_tokens(db, user)


@router.post("/login", response_model=TokenPairOut)
def login(payload: LoginIn, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    user = db.query(User).filter(User.email == email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is deactivated")

    user.presence_status = "online"
    return _issue_tokens(db, user)


@router.post("/refresh", response_model=TokenPairOut)
def refresh_tokens(payload: RefreshIn, db: Session = Depends(get_db)):
    try:
        decoded = decode_token(payload.refresh_token, expected_type="refresh")
        user_id = decoded.get("sub")
        jti = decoded.get("jti")
        if not user_id or not jti:
            raise HTTPException(status_code=401, detail="Invalid refresh token")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Refresh token expired or invalid")

    stored = db.query(RefreshToken).filter(RefreshToken.token_jti == jti).first()
    if not stored or stored.revoked:
        raise HTTPException(status_code=401, detail="Refresh token has been revoked")

    expires_at = stored.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < datetime.now(timezone.utc):
        raise HTTPException(status_code=401, detail="Refresh token expired")

    user = db.get(User, user_id)
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="User not found or inactive")

    # Rotate refresh token
    stored.revoked = True
    return _issue_tokens(db, user)


@router.post("/logout")
def logout(payload: RefreshIn, db: Session = Depends(get_db)):
    try:
        decoded = decode_token(payload.refresh_token, expected_type="refresh")
        jti = decoded.get("jti")
        if jti:
            stored = db.query(RefreshToken).filter(RefreshToken.token_jti == jti).first()
            if stored:
                stored.revoked = True
                db.commit()
    except jwt.InvalidTokenError:
        pass
    return {"message": "Logged out successfully"}


@router.get("/me", response_model=UserProfileOut)
def get_me(current_user: User = Depends(get_current_user)):
    return UserProfileOut.model_validate(current_user)


@router.post("/password-reset/request")
def request_password_reset(payload: PasswordResetRequestIn, db: Session = Depends(get_db)):
    settings = get_settings()
    email = payload.email.lower().strip()
    user = db.query(User).filter(User.email == email).first()

    resp = {
        "message": "If an account exists for that email, a password reset token has been generated."
    }
    if user:
        raw_token = secrets.token_urlsafe(32)
        expires_at = datetime.now(timezone.utc) + timedelta(
            minutes=settings.PASSWORD_RESET_TOKEN_EXPIRE_MINUTES
        )
        db.add(
            PasswordResetToken(
                user_id=user.id,
                token_hash=hash_token(raw_token),
                expires_at=expires_at,
            )
        )
        db.commit()
        logger.info("Password reset requested for %s", email)
        if settings.DEBUG:
            resp["dev_reset_token"] = raw_token
    return resp


@router.post("/password-reset/confirm")
def confirm_password_reset(payload: PasswordResetConfirmIn, db: Session = Depends(get_db)):
    token_h = hash_token(payload.token.strip())
    record = db.query(PasswordResetToken).filter(PasswordResetToken.token_hash == token_h).first()
    if not record or record.used:
        raise HTTPException(status_code=400, detail="Invalid or already used reset token")

    expires_at = record.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Reset token has expired")

    user = db.get(User, record.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    user.password_hash = hash_password(payload.new_password)
    record.used = True
    # Revoke active refresh tokens on password change
    db.query(RefreshToken).filter(RefreshToken.user_id == user.id).update({"revoked": True})
    db.commit()
    return {"message": "Password has been reset successfully. You can now sign in."}
