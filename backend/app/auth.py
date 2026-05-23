import jwt
from fastapi import Header, HTTPException, status

from .config import settings


def decode_livekit_token(token: str) -> dict:
    try:
        return jwt.decode(
            token,
            settings.livekit_api_secret,
            algorithms=["HS256"],
            options={"verify_aud": False},
        )
    except jwt.InvalidTokenError as e:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=f"Invalid token: {e}")


def require_host(room: str, authorization: str | None = Header(default=None)) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing bearer token")
    token = authorization.split(None, 1)[1]
    payload = decode_livekit_token(token)
    video = payload.get("video") or {}
    if video.get("room") != room:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Token does not match room")
    if not video.get("roomAdmin"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Host privileges required")
    return payload
