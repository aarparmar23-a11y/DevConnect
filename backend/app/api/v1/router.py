from fastapi import APIRouter

from app.api.v1 import (
    ai,
    auth,
    channels,
    files,
    github,
    notifications,
    projects,
    roles,
    search,
    tasks,
    users,
    workspaces,
)

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(workspaces.router)
api_router.include_router(projects.router)
api_router.include_router(roles.router)
api_router.include_router(channels.router)
api_router.include_router(files.router)
api_router.include_router(tasks.router)
api_router.include_router(github.router)
api_router.include_router(notifications.router)
api_router.include_router(search.router)
api_router.include_router(ai.router)
