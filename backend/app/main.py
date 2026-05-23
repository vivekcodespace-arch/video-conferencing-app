import asyncio
import secrets

from fastapi import (
    Body,
    Depends,
    FastAPI,
    HTTPException,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from livekit import api
from pydantic import BaseModel, Field

from .auth import decode_livekit_token, require_host
from .config import settings
from .rooms import registry

app = FastAPI(title="Video Conferencing API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _mint_token(room: str, identity: str, name: str, is_host: bool) -> str:
    grants = api.VideoGrants(
        room_join=True,
        room=room,
        can_publish=True,
        can_subscribe=True,
        can_publish_data=True,
        room_admin=is_host,
    )
    return (
        api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
        .with_identity(identity)
        .with_name(name)
        .with_grants(grants)
        .to_jwt()
    )


def _lk_api() -> api.LiveKitAPI:
    return api.LiveKitAPI(
        settings.livekit_url.replace("wss://", "https://").replace("ws://", "http://"),
        settings.livekit_api_key,
        settings.livekit_api_secret,
    )


class CreateRoomRequest(BaseModel):
    room: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)
    host_name: str = Field(min_length=1, max_length=64)


class CreateRoomResponse(BaseModel):
    room: str
    token: str
    url: str
    identity: str


class JoinRequestBody(BaseModel):
    password: str = Field(min_length=1, max_length=128)
    name: str = Field(min_length=1, max_length=64)


class JoinRequestResponse(BaseModel):
    request_id: str
    status: str


class JoinStatusResponse(BaseModel):
    status: str
    token: str | None = None
    url: str | None = None
    identity: str | None = None


class AdmitRequest(BaseModel):
    request_id: str


class DenyRequest(BaseModel):
    request_id: str
    reason: str | None = None


class MuteRequest(BaseModel):
    identity: str
    track_sid: str
    muted: bool = True


class RecordingResponse(BaseModel):
    egress_id: str | None
    status: str


@app.get("/healthz")
def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/rooms", response_model=CreateRoomResponse)
async def create_room(body: CreateRoomRequest) -> CreateRoomResponse:
    identity = f"{body.host_name}-{secrets.token_urlsafe(4)}"
    try:
        await registry.create(body.room, body.password, identity)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    token = _mint_token(body.room, identity, body.host_name, is_host=True)
    return CreateRoomResponse(room=body.room, token=token, url=settings.livekit_url, identity=identity)


@app.post("/api/rooms/{room}/join-requests", response_model=JoinRequestResponse)
async def submit_join_request(room: str, body: JoinRequestBody) -> JoinRequestResponse:
    identity = f"{body.name}-{secrets.token_urlsafe(4)}"
    try:
        req = await registry.add_join_request(room, body.password, identity, body.name)
    except KeyError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")
    except PermissionError:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid password")
    return JoinRequestResponse(request_id=req.request_id, status=req.status)


@app.get("/api/rooms/{room}/join-requests/{request_id}", response_model=JoinStatusResponse)
async def poll_join_status(room: str, request_id: str) -> JoinStatusResponse:
    room_obj = registry.get(room)
    if room_obj is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")
    req = room_obj.pending.get(request_id)
    if req is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")
    return JoinStatusResponse(
        status=req.status,
        token=req.token,
        url=req.livekit_url,
        identity=req.identity if req.status == "admitted" else None,
    )


@app.post("/api/rooms/{room}/admit")
async def admit(
    room: str,
    body: AdmitRequest,
    _host: dict = Depends(require_host),
) -> dict:
    room_obj = registry.require(room)
    req = room_obj.pending.get(body.request_id)
    if req is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")
    token = _mint_token(room, req.identity, req.display_name, is_host=False)
    await registry.admit(room, body.request_id, token, settings.livekit_url)
    return {"ok": True}


@app.post("/api/rooms/{room}/deny")
async def deny(
    room: str,
    body: DenyRequest,
    _host: dict = Depends(require_host),
) -> dict:
    try:
        await registry.deny(room, body.request_id, body.reason)
    except KeyError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")
    return {"ok": True}


@app.post("/api/rooms/{room}/mute")
async def mute_participant(
    room: str,
    body: MuteRequest,
    _host: dict = Depends(require_host),
) -> dict:
    lk = _lk_api()
    try:
        await lk.room.mute_published_track(
            api.MuteRoomTrackRequest(
                room=room,
                identity=body.identity,
                track_sid=body.track_sid,
                muted=body.muted,
            )
        )
        return {"ok": True, "muted": body.muted}
    finally:
        await lk.aclose()


@app.post("/api/rooms/{room}/recording/start", response_model=RecordingResponse)
async def start_recording(room: str, _host: dict = Depends(require_host)) -> RecordingResponse:
    room_obj = registry.require(room)
    if room_obj.recording_egress_id:
        return RecordingResponse(egress_id=room_obj.recording_egress_id, status="already_recording")
    lk = _lk_api()
    try:
        req = api.RoomCompositeEgressRequest(
            room_name=room,
            layout="grid",
            audio_only=False,
            file_outputs=[
                api.EncodedFileOutput(
                    file_type=api.EncodedFileType.MP4,
                    filepath=f"recordings/{room}-{secrets.token_urlsafe(6)}.mp4",
                )
            ],
        )
        info = await lk.egress.start_room_composite_egress(req)
        room_obj.recording_egress_id = info.egress_id
        return RecordingResponse(egress_id=info.egress_id, status="started")
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"Egress failed: {e}")
    finally:
        await lk.aclose()


@app.post("/api/rooms/{room}/recording/stop", response_model=RecordingResponse)
async def stop_recording(room: str, _host: dict = Depends(require_host)) -> RecordingResponse:
    room_obj = registry.require(room)
    if not room_obj.recording_egress_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No active recording")
    lk = _lk_api()
    try:
        await lk.egress.stop_egress(api.StopEgressRequest(egress_id=room_obj.recording_egress_id))
        eg_id = room_obj.recording_egress_id
        room_obj.recording_egress_id = None
        return RecordingResponse(egress_id=eg_id, status="stopped")
    finally:
        await lk.aclose()


@app.get("/api/rooms/{room}/recording/status", response_model=RecordingResponse)
async def recording_status(room: str, _host: dict = Depends(require_host)) -> RecordingResponse:
    room_obj = registry.require(room)
    return RecordingResponse(
        egress_id=room_obj.recording_egress_id,
        status="recording" if room_obj.recording_egress_id else "idle",
    )


@app.websocket("/ws/rooms/{room}/host")
async def host_ws(websocket: WebSocket, room: str, token: str) -> None:
    payload = decode_livekit_token(token)
    video = payload.get("video") or {}
    if video.get("room") != room or not video.get("roomAdmin"):
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return
    room_obj = registry.get(room)
    if room_obj is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await websocket.accept()
    queue = registry.subscribe(room_obj)

    snapshot = [
        {"type": "pending_request", "request_id": r.request_id, "identity": r.identity, "name": r.display_name}
        for r in room_obj.pending.values()
        if r.status == "pending"
    ]
    for msg in snapshot:
        await websocket.send_json(msg)

    try:
        while True:
            event = await queue.get()
            await websocket.send_json(event)
    except WebSocketDisconnect:
        pass
    finally:
        registry.unsubscribe(room_obj, queue)
