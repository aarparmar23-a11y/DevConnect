from typing import Any, Dict, List, Optional
from urllib.parse import urlencode

import httpx

from app.core.config import get_settings


class GitHubConfigError(Exception):
    pass


class GitHubAPIError(Exception):
    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


class GitHubService:
    OAUTH_AUTHORIZE_URL = "https://github.com/login/oauth/authorize"
    OAUTH_TOKEN_URL = "https://github.com/login/oauth/access_token"
    API_BASE = "https://api.github.com"

    @staticmethod
    def is_configured() -> bool:
        settings = get_settings()
        return bool(settings.GITHUB_CLIENT_ID and settings.GITHUB_CLIENT_SECRET)

    @classmethod
    def get_authorize_url(cls, state: str) -> str:
        settings = get_settings()
        if not cls.is_configured():
            raise GitHubConfigError(
                "GitHub OAuth is not configured. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in backend .env."
            )
        params = {
            "client_id": settings.GITHUB_CLIENT_ID,
            "redirect_uri": settings.effective_github_redirect_uri,
            "scope": "repo read:user user:email",
            "state": state,
        }
        return f"{cls.OAUTH_AUTHORIZE_URL}?{urlencode(params)}"

    @classmethod
    async def exchange_code_for_token(cls, code: str) -> Dict[str, Any]:
        settings = get_settings()
        if not cls.is_configured():
            raise GitHubConfigError("GitHub OAuth credentials are not configured.")
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                cls.OAUTH_TOKEN_URL,
                headers={"Accept": "application/json"},
                data={
                    "client_id": settings.GITHUB_CLIENT_ID,
                    "client_secret": settings.GITHUB_CLIENT_SECRET,
                    "code": code,
                    "redirect_uri": settings.effective_github_redirect_uri,
                },
            )
            data = resp.json()
            if resp.status_code >= 400 or "error" in data or "access_token" not in data:
                msg = data.get("error_description") or data.get("error") or "GitHub OAuth token exchange failed"
                raise GitHubAPIError(msg, status_code=400)
            return data

    @classmethod
    def _headers(cls, token: Optional[str]) -> Dict[str, str]:
        headers = {
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"
        return headers

    @classmethod
    async def get_authenticated_user(cls, token: str) -> Dict[str, Any]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(f"{cls.API_BASE}/user", headers=cls._headers(token))
            if resp.status_code >= 400:
                raise GitHubAPIError("Failed to fetch GitHub user profile", resp.status_code)
            return resp.json()

    @classmethod
    async def list_user_repositories(cls, token: str, per_page: int = 30) -> List[Dict[str, Any]]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                f"{cls.API_BASE}/user/repos",
                headers=cls._headers(token),
                params={"sort": "updated", "per_page": per_page},
            )
            if resp.status_code >= 400:
                raise GitHubAPIError("Failed to list GitHub repositories", resp.status_code)
            return resp.json()

    @classmethod
    async def get_repository(cls, owner: str, repo: str, token: Optional[str] = None) -> Dict[str, Any]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                f"{cls.API_BASE}/repos/{owner}/{repo}",
                headers=cls._headers(token),
            )
            if resp.status_code >= 400:
                detail = resp.json().get("message", "Repository fetch failed")
                raise GitHubAPIError(detail, resp.status_code)
            return resp.json()

    @classmethod
    async def list_branches(cls, owner: str, repo: str, token: Optional[str] = None) -> List[Dict[str, Any]]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                f"{cls.API_BASE}/repos/{owner}/{repo}/branches",
                headers=cls._headers(token),
                params={"per_page": 25},
            )
            if resp.status_code >= 400:
                raise GitHubAPIError("Failed to load branches", resp.status_code)
            return resp.json()

    @classmethod
    async def list_commits(cls, owner: str, repo: str, token: Optional[str] = None) -> List[Dict[str, Any]]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                f"{cls.API_BASE}/repos/{owner}/{repo}/commits",
                headers=cls._headers(token),
                params={"per_page": 20},
            )
            if resp.status_code >= 400:
                raise GitHubAPIError("Failed to load commits", resp.status_code)
            return resp.json()

    @classmethod
    async def list_pulls(cls, owner: str, repo: str, token: Optional[str] = None, state: str = "all") -> List[Dict[str, Any]]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                f"{cls.API_BASE}/repos/{owner}/{repo}/pulls",
                headers=cls._headers(token),
                params={"state": state, "per_page": 20},
            )
            if resp.status_code >= 400:
                raise GitHubAPIError("Failed to load pull requests", resp.status_code)
            return resp.json()

    @classmethod
    async def list_issues(cls, owner: str, repo: str, token: Optional[str] = None, state: str = "all") -> List[Dict[str, Any]]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                f"{cls.API_BASE}/repos/{owner}/{repo}/issues",
                headers=cls._headers(token),
                params={"state": state, "per_page": 25},
            )
            if resp.status_code >= 400:
                raise GitHubAPIError("Failed to load issues", resp.status_code)
            # GitHub's /issues endpoint includes PRs; filter out PR objects
            return [item for item in resp.json() if "pull_request" not in item]
