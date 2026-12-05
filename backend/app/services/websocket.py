import asyncio
from collections import defaultdict
from typing import Any, Dict, Set

from fastapi import WebSocket

from app.core.logging import logger


class ConnectionManager:
    """Manages active WebSocket connections, rooms, and user presence."""

    def __init__(self) -> None:
        self.user_connections: Dict[str, Set[WebSocket]] = defaultdict(set)
        self.workspace_users: Dict[str, Set[str]] = defaultdict(set)
        self.rooms: Dict[str, Set[WebSocket]] = defaultdict(set)
        self.ws_meta: Dict[WebSocket, Dict[str, Any]] = {}
        self._lock = asyncio.Lock()

    async def connect(
        self,
        websocket: WebSocket,
        user_id: str,
        workspace_ids: list[str],
        status: str = "online",
    ) -> None:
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

        await asyncio.gather(
            *(
                self.broadcast_to_workspace(
                    ws_id,
                    {
                        "type": "presence:update",
                        "user_id": user_id,
                        "status": status,
                        "is_online": status != "offline",
                    },
                )
                for ws_id in workspace_ids
            ),
            return_exceptions=True,
        )

    async def disconnect(self, websocket: WebSocket) -> tuple[str | None, list[str]]:
        became_offline_workspaces: list[str] = []
        user_id: str | None = None
        async with self._lock:
            meta = self.ws_meta.pop(websocket, None)
            if not meta:
                return None, []
            user_id = meta["user_id"]
            self.user_connections[user_id].discard(websocket)
            for room in meta["rooms"]:
                self.rooms[room].discard(websocket)
                if not self.rooms[room]:
                    self.rooms.pop(room, None)
            if not self.user_connections[user_id]:
                self.user_connections.pop(user_id, None)
                for ws_id in meta["workspace_ids"]:
                    self.workspace_users[ws_id].discard(user_id)
                    became_offline_workspaces.append(ws_id)

        if user_id and became_offline_workspaces:
            await asyncio.gather(
                *(
                    self.broadcast_to_workspace(
                        ws_id,
                        {
                            "type": "presence:update",
                            "user_id": user_id,
                            "status": "offline",
                            "is_online": False,
                        },
                    )
                    for ws_id in became_offline_workspaces
                ),
                return_exceptions=True,
            )
        return user_id, became_offline_workspaces

    async def join_room(self, websocket: WebSocket, room_key: str) -> None:
        async with self._lock:
            self.rooms[room_key].add(websocket)
            if websocket in self.ws_meta:
                self.ws_meta[websocket]["rooms"].add(room_key)

    async def leave_room(self, websocket: WebSocket, room_key: str) -> None:
        async with self._lock:
            self.rooms[room_key].discard(websocket)
            if not self.rooms[room_key]:
                self.rooms.pop(room_key, None)
            if websocket in self.ws_meta:
                self.ws_meta[websocket]["rooms"].discard(room_key)

    def get_online_users(self, workspace_id: str) -> list[str]:
        return list(self.workspace_users.get(workspace_id, set()))

    async def _safe_send(self, ws: WebSocket, payload: Dict[str, Any]) -> None:
        try:
            await asyncio.wait_for(ws.send_json(payload), timeout=3.0)
        except Exception as exc:
            logger.debug("Pruning dead/slow WebSocket during broadcast: %s", exc)
            await self.disconnect(ws)

    async def send_to_user(self, user_id: str, payload: Dict[str, Any]) -> None:
        sockets = list(self.user_connections.get(user_id, set()))
        if not sockets:
            return
        await asyncio.gather(*(self._safe_send(ws, payload) for ws in sockets), return_exceptions=True)

    async def broadcast_to_room(
        self, room_key: str, payload: Dict[str, Any], exclude: WebSocket | None = None
    ) -> None:
        sockets = [ws for ws in list(self.rooms.get(room_key, set())) if ws is not exclude]
        if not sockets:
            return
        await asyncio.gather(*(self._safe_send(ws, payload) for ws in sockets), return_exceptions=True)

    async def broadcast_to_workspace(self, workspace_id: str, payload: Dict[str, Any]) -> None:
        user_ids = list(self.workspace_users.get(workspace_id, set()))
        if not user_ids:
            return
        await asyncio.gather(*(self.send_to_user(uid, payload) for uid in user_ids), return_exceptions=True)


ws_manager = ConnectionManager()
