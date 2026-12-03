import asyncio
from collections import defaultdict
from typing import Any, Dict, Set

from fastapi import WebSocket

from app.core.logging import logger


class ConnectionManager:
    """Manages active WebSocket connections, rooms, and user presence."""

    def __init__(self) -> None:
        # user_id -> set of WebSocket connections
        self.user_connections: Dict[str, Set[WebSocket]] = defaultdict(set)
        # workspace_id -> set of user_ids currently connected
        self.workspace_users: Dict[str, Set[str]] = defaultdict(set)
        # room_key (e.g. "channel:<id>" or "dm:<id>") -> set of WebSockets
        self.rooms: Dict[str, Set[WebSocket]] = defaultdict(set)
        # websocket -> metadata
        self.ws_meta: Dict[WebSocket, Dict[str, Any]] = {}
        self._lock = asyncio.Lock()

    async def connect(self, websocket: WebSocket, user_id: str, workspace_ids: list[str]) -> None:
        await websocket.accept()
        async with self._lock:
            self.user_connections[user_id].add(websocket)
            self.ws_meta[websocket] = {
                "user_id": user_id,
                "workspace_ids": set(workspace_ids),
                "rooms": set(),
            }
            for ws_id in workspace_ids:
                self.workspace_users[ws_id].add(user_id)

        for ws_id in workspace_ids:
            await self.broadcast_to_workspace(
                ws_id,
                {"type": "presence:update", "user_id": user_id, "status": "online"},
            )

    async def disconnect(self, websocket: WebSocket) -> None:
        meta = None
        became_offline_workspaces: list[str] = []
        user_id = None
        async with self._lock:
            meta = self.ws_meta.pop(websocket, None)
            if not meta:
                return
            user_id = meta["user_id"]
            self.user_connections[user_id].discard(websocket)
            for room in meta["rooms"]:
                self.rooms[room].discard(websocket)
            if not self.user_connections[user_id]:
                self.user_connections.pop(user_id, None)
                for ws_id in meta["workspace_ids"]:
                    self.workspace_users[ws_id].discard(user_id)
                    became_offline_workspaces.append(ws_id)

        if user_id and became_offline_workspaces:
            for ws_id in became_offline_workspaces:
                await self.broadcast_to_workspace(
                    ws_id,
                    {"type": "presence:update", "user_id": user_id, "status": "offline"},
                )

    async def join_room(self, websocket: WebSocket, room_key: str) -> None:
        async with self._lock:
            self.rooms[room_key].add(websocket)
            if websocket in self.ws_meta:
                self.ws_meta[websocket]["rooms"].add(room_key)

    async def leave_room(self, websocket: WebSocket, room_key: str) -> None:
        async with self._lock:
            self.rooms[room_key].discard(websocket)
            if websocket in self.ws_meta:
                self.ws_meta[websocket]["rooms"].discard(room_key)

    def get_online_users(self, workspace_id: str) -> list[str]:
        return list(self.workspace_users.get(workspace_id, set()))

    async def send_to_user(self, user_id: str, payload: Dict[str, Any]) -> None:
        sockets = list(self.user_connections.get(user_id, set()))
        for ws in sockets:
            try:
                await ws.send_json(payload)
            except Exception as exc:
                logger.debug("WS send_to_user failed: %s", exc)

    async def broadcast_to_room(
        self, room_key: str, payload: Dict[str, Any], exclude: WebSocket | None = None
    ) -> None:
        sockets = list(self.rooms.get(room_key, set()))
        for ws in sockets:
            if exclude is not None and ws is exclude:
                continue
            try:
                await ws.send_json(payload)
            except Exception as exc:
                logger.debug("WS broadcast_to_room failed: %s", exc)

    async def broadcast_to_workspace(self, workspace_id: str, payload: Dict[str, Any]) -> None:
        user_ids = list(self.workspace_users.get(workspace_id, set()))
        for uid in user_ids:
            await self.send_to_user(uid, payload)


ws_manager = ConnectionManager()
