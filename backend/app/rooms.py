import asyncio
import secrets
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Literal

PendingStatus = Literal["pending", "admitted", "denied"]


@dataclass
class PendingRequest:
    request_id: str
    identity: str
    display_name: str
    created_at: datetime
    status: PendingStatus = "pending"
    token: str | None = None
    livekit_url: str | None = None
    deny_reason: str | None = None


@dataclass
class Room:
    name: str
    password: str
    host_identities: set[str] = field(default_factory=set)
    pending: dict[str, PendingRequest] = field(default_factory=dict)
    admitted_identities: set[str] = field(default_factory=set)
    recording_egress_id: str | None = None
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    listeners: set[asyncio.Queue] = field(default_factory=set)


class RoomRegistry:
    def __init__(self) -> None:
        self._rooms: dict[str, Room] = {}
        self._lock = asyncio.Lock()

    async def create(self, name: str, password: str, host_identity: str) -> Room:
        async with self._lock:
            if name in self._rooms:
                raise ValueError("Room already exists")
            room = Room(name=name, password=password)
            room.host_identities.add(host_identity)
            room.admitted_identities.add(host_identity)
            self._rooms[name] = room
            return room

    def get(self, name: str) -> Room | None:
        return self._rooms.get(name)

    def require(self, name: str) -> Room:
        room = self.get(name)
        if room is None:
            raise KeyError(f"Room '{name}' not found")
        return room

    async def add_join_request(
        self, room_name: str, password: str, identity: str, display_name: str
    ) -> PendingRequest:
        room = self.require(room_name)
        if password != room.password:
            raise PermissionError("Invalid password")
        req = PendingRequest(
            request_id=secrets.token_urlsafe(12),
            identity=identity,
            display_name=display_name,
            created_at=datetime.now(timezone.utc),
        )
        room.pending[req.request_id] = req
        await self._broadcast(room, {
            "type": "pending_request",
            "request_id": req.request_id,
            "identity": req.identity,
            "name": req.display_name,
        })
        return req

    async def admit(self, room_name: str, request_id: str, token: str, url: str) -> PendingRequest:
        room = self.require(room_name)
        req = room.pending.get(request_id)
        if req is None:
            raise KeyError("Request not found")
        if req.status != "pending":
            raise ValueError(f"Request already {req.status}")
        req.status = "admitted"
        req.token = token
        req.livekit_url = url
        room.admitted_identities.add(req.identity)
        await self._broadcast(room, {
            "type": "request_resolved",
            "request_id": req.request_id,
            "status": "admitted",
        })
        return req

    async def deny(self, room_name: str, request_id: str, reason: str | None = None) -> PendingRequest:
        room = self.require(room_name)
        req = room.pending.get(request_id)
        if req is None:
            raise KeyError("Request not found")
        if req.status != "pending":
            raise ValueError(f"Request already {req.status}")
        req.status = "denied"
        req.deny_reason = reason
        await self._broadcast(room, {
            "type": "request_resolved",
            "request_id": req.request_id,
            "status": "denied",
        })
        return req

    def subscribe(self, room: Room) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue()
        room.listeners.add(queue)
        return queue

    def unsubscribe(self, room: Room, queue: asyncio.Queue) -> None:
        room.listeners.discard(queue)

    async def _broadcast(self, room: Room, message: dict) -> None:
        for queue in list(room.listeners):
            await queue.put(message)


registry = RoomRegistry()
