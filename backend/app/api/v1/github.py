import secrets
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, require_project_permission, verify_project_access
from app.core.security import decrypt_secret, encrypt_secret
from app.db.session import get_db
from app.models.github import GitHubConnection, GitHubEventCache, LinkedRepository
from app.models.project import ProjectMember
from app.models.user import User
from app.schemas.domain import GitHubCallbackIn, GitHubStatusOut, LinkedRepoOut, LinkRepoIn
from app.services.activity import create_notification, record_activity
from app.services.github_service import GitHubAPIError, GitHubConfigError, GitHubService

router = APIRouter(tags=["github"])


def _get_user_gh_token(db: Session, user_id: str) -> Optional[str]:
    conn = db.query(GitHubConnection).filter(GitHubConnection.user_id == user_id).first()
    if not conn:
        return None
    try:
        return decrypt_secret(conn.encrypted_access_token)
    except Exception:
        return None


@router.get("/github/status", response_model=GitHubStatusOut)
def github_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    configured = GitHubService.is_configured()
    conn = db.query(GitHubConnection).filter(GitHubConnection.user_id == current_user.id).first()
    instructions = None
    if not configured:
        instructions = (
            "GitHub OAuth credentials are not configured on the server. "
            "Set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, and GITHUB_REDIRECT_URI in your backend .env file. "
            "You can still link public GitHub repositories by owner/repo name."
        )
    return GitHubStatusOut(
        oauth_configured=configured,
        connected=conn is not None,
        github_username=conn.github_username if conn else None,
        avatar_url=conn.avatar_url if conn else None,
        connected_at=conn.created_at if conn else None,
        setup_instructions=instructions,
    )


@router.get("/github/oauth/authorize-url")
def github_authorize_url(current_user: User = Depends(get_current_user)):
    state = f"{current_user.id}:{secrets.token_urlsafe(16)}"
    try:
        url = GitHubService.get_authorize_url(state)
    except GitHubConfigError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    return {"authorize_url": url, "state": state}


@router.post("/github/oauth/callback", response_model=GitHubStatusOut)
async def github_oauth_callback(
    payload: GitHubCallbackIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        token_data = await GitHubService.exchange_code_for_token(payload.code)
        access_token = token_data["access_token"]
        gh_user = await GitHubService.get_authenticated_user(access_token)
    except GitHubConfigError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except GitHubAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))

    encrypted = encrypt_secret(access_token)
    conn = db.query(GitHubConnection).filter(GitHubConnection.user_id == current_user.id).first()
    if conn:
        conn.github_user_id = gh_user["id"]
        conn.github_username = gh_user["login"]
        conn.avatar_url = gh_user.get("avatar_url")
        conn.encrypted_access_token = encrypted
        conn.scope = token_data.get("scope")
    else:
        conn = GitHubConnection(
            user_id=current_user.id,
            github_user_id=gh_user["id"],
            github_username=gh_user["login"],
            avatar_url=gh_user.get("avatar_url"),
            encrypted_access_token=encrypted,
            scope=token_data.get("scope"),
        )
        db.add(conn)
    db.commit()
    db.refresh(conn)
    return GitHubStatusOut(
        oauth_configured=True,
        connected=True,
        github_username=conn.github_username,
        avatar_url=conn.avatar_url,
        connected_at=conn.created_at,
    )


@router.delete("/github/connection", status_code=status.HTTP_204_NO_CONTENT)
def disconnect_github(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    conn = db.query(GitHubConnection).filter(GitHubConnection.user_id == current_user.id).first()
    if conn:
        db.delete(conn)
        db.commit()


@router.get("/github/my-repos")
async def list_my_github_repos(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    token = _get_user_gh_token(db, current_user.id)
    if not token:
        raise HTTPException(status_code=400, detail="GitHub account is not connected")
    try:
        repos = await GitHubService.list_user_repositories(token)
    except GitHubAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))
    return [
        {
            "full_name": r["full_name"],
            "description": r.get("description"),
            "private": r.get("private", False),
            "default_branch": r.get("default_branch", "main"),
            "html_url": r["html_url"],
            "stargazers_count": r.get("stargazers_count", 0),
        }
        for r in repos
    ]


@router.get("/projects/{project_id}/github/repos", response_model=List[LinkedRepoOut])
def list_linked_repos(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_project_permission(
        db, project_id, current_user.id, "manage_project_settings"
    )
    repos = (
        db.query(LinkedRepository)
        .filter(LinkedRepository.project_id == project_id)
        .order_by(LinkedRepository.created_at.desc())
        .all()
    )
    return [LinkedRepoOut.model_validate(r) for r in repos]


@router.post("/projects/{project_id}/github/repos", response_model=LinkedRepoOut, status_code=status.HTTP_201_CREATED)
async def link_repository(
    project_id: str,
    payload: LinkRepoIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj, _, _, _, _ = require_project_permission(
        db, project_id, current_user.id, "manage_project_settings"
    )
    owner, repo_name = payload.full_name.strip().split("/", 1)
    existing = (
        db.query(LinkedRepository)
        .filter(LinkedRepository.project_id == project_id, LinkedRepository.full_name == f"{owner}/{repo_name}")
        .first()
    )
    if existing:
        raise HTTPException(status_code=400, detail="This repository is already linked to the project")

    token = _get_user_gh_token(db, current_user.id)
    try:
        gh_repo = await GitHubService.get_repository(owner, repo_name, token)
    except GitHubAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=f"GitHub error: {exc}")

    linked = LinkedRepository(
        project_id=project_id,
        connected_by_id=current_user.id,
        owner=gh_repo["owner"]["login"],
        repo_name=gh_repo["name"],
        full_name=gh_repo["full_name"],
        default_branch=gh_repo.get("default_branch", "main"),
        html_url=gh_repo["html_url"],
        description=gh_repo.get("description"),
        is_private=gh_repo.get("private", False),
        last_synced_at=datetime.now(timezone.utc),
    )
    db.add(linked)
    db.flush()

    record_activity(
        db,
        workspace_id=proj.workspace_id,
        project_id=project_id,
        actor_id=current_user.id,
        action_type="github.repo_linked",
        summary=f"{current_user.full_name} linked GitHub repository {linked.full_name}",
        entity_type="github_repo",
        entity_id=linked.id,
    )
    members = db.query(ProjectMember).filter(ProjectMember.project_id == project_id).all()
    for pm in members:
        if pm.user_id != current_user.id:
            create_notification(
                db,
                user_id=pm.user_id,
                workspace_id=proj.workspace_id,
                project_id=project_id,
                actor_id=current_user.id,
                type="github_event",
                title=f"GitHub repo linked to {proj.name}",
                body=f"{current_user.full_name} linked {linked.full_name}.",
                link=f"/app/projects/{project_id}/github",
            )

    db.commit()
    db.refresh(linked)
    return LinkedRepoOut.model_validate(linked)


@router.delete("/projects/{project_id}/github/repos/{repo_id}", status_code=status.HTTP_204_NO_CONTENT)
def unlink_repository(
    project_id: str,
    repo_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_project_permission(
        db, project_id, current_user.id, "manage_project_settings"
    )
    linked = (
        db.query(LinkedRepository)
        .filter(LinkedRepository.id == repo_id, LinkedRepository.project_id == project_id)
        .first()
    )
    if not linked:
        raise HTTPException(status_code=404, detail="Linked repository not found")
    db.delete(linked)
    db.commit()


@router.get("/github/repos/{repo_id}/details")
async def get_linked_repo_details(
    repo_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    linked = db.get(LinkedRepository, repo_id)
    if not linked:
        raise HTTPException(status_code=404, detail="Linked repository not found")
    proj, _ = verify_project_access(db, linked.project_id, current_user.id)

    token = _get_user_gh_token(db, current_user.id)
    if not token and linked.connected_by_id:
        token = _get_user_gh_token(db, linked.connected_by_id)

    try:
        repo_info = await GitHubService.get_repository(linked.owner, linked.repo_name, token)
        branches = await GitHubService.list_branches(linked.owner, linked.repo_name, token)
        commits = await GitHubService.list_commits(linked.owner, linked.repo_name, token)
        pulls = await GitHubService.list_pulls(linked.owner, linked.repo_name, token)
        issues = await GitHubService.list_issues(linked.owner, linked.repo_name, token)
    except GitHubAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=f"Failed to fetch GitHub data: {exc}")

    # Refresh cache entries for commits/PRs/issues
    db.query(GitHubEventCache).filter(GitHubEventCache.linked_repo_id == linked.id).delete()
    for c in commits[:5]:
        db.add(
            GitHubEventCache(
                linked_repo_id=linked.id,
                event_type="commit",
                external_id=c["sha"][:7],
                title=c["commit"]["message"].splitlines()[0][:380],
                author=(c.get("author") or {}).get("login") or c["commit"]["author"]["name"],
                url=c["html_url"],
                state="committed",
            )
        )
    for pr in pulls[:5]:
        db.add(
            GitHubEventCache(
                linked_repo_id=linked.id,
                event_type="pr",
                external_id=str(pr["number"]),
                title=pr["title"][:380],
                author=(pr.get("user") or {}).get("login"),
                url=pr["html_url"],
                state=pr["state"],
            )
        )
    linked.last_synced_at = datetime.now(timezone.utc)
    linked.description = repo_info.get("description")
    linked.default_branch = repo_info.get("default_branch", linked.default_branch)
    db.commit()

    return {
        "repository": {
            "id": linked.id,
            "full_name": repo_info["full_name"],
            "description": repo_info.get("description"),
            "html_url": repo_info["html_url"],
            "default_branch": repo_info.get("default_branch"),
            "stars": repo_info.get("stargazers_count", 0),
            "forks": repo_info.get("forks_count", 0),
            "open_issues": repo_info.get("open_issues_count", 0),
            "language": repo_info.get("language"),
            "private": repo_info.get("private", False),
            "updated_at": repo_info.get("updated_at"),
        },
        "branches": [
            {"name": b["name"], "sha": b["commit"]["sha"][:7], "protected": b.get("protected", False)}
            for b in branches
        ],
        "commits": [
            {
                "sha": c["sha"][:7],
                "message": c["commit"]["message"].splitlines()[0],
                "author": (c.get("author") or {}).get("login") or c["commit"]["author"]["name"],
                "avatar_url": (c.get("author") or {}).get("avatar_url"),
                "date": c["commit"]["author"]["date"],
                "url": c["html_url"],
            }
            for c in commits
        ],
        "pull_requests": [
            {
                "number": pr["number"],
                "title": pr["title"],
                "state": "merged" if pr.get("merged_at") else pr["state"],
                "author": (pr.get("user") or {}).get("login"),
                "created_at": pr["created_at"],
                "url": pr["html_url"],
                "head": pr["head"]["ref"],
                "base": pr["base"]["ref"],
            }
            for pr in pulls
        ],
        "issues": [
            {
                "number": iss["number"],
                "title": iss["title"],
                "state": iss["state"],
                "author": (iss.get("user") or {}).get("login"),
                "labels": [lb["name"] for lb in iss.get("labels", [])],
                "created_at": iss["created_at"],
                "url": iss["html_url"],
            }
            for iss in issues
        ],
    }
