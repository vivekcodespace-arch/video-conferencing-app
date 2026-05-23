# CLAUDE.md

Notes for AI agents working on this codebase. Keep this file short and current.

## What this is

A multi-party video conferencing web app. Three moving parts:

- **`frontend/`** — Next.js 14 (App Router) UI built with `@livekit/components-react`
- **`backend/`** — FastAPI service that mints LiveKit JWTs, manages room state (passwords, waiting room, host roles), and proxies admin actions (mute, recording) through the LiveKit server SDK
- **LiveKit SFU** — runs locally via `docker-compose.yml` for dev, or hosted on LiveKit Cloud (configured via `backend/.env`)

The backend does NOT route media. Browsers connect directly to LiveKit over WebRTC.

## Directory map

```
backend/
  app/
    main.py        # FastAPI routes (REST + /ws/rooms/{room}/host)
    rooms.py       # In-memory registry: Room, PendingRequest, RoomRegistry
    auth.py        # Decodes LiveKit JWT, enforces room_admin grant for host endpoints
    config.py      # Settings loaded from .env (LIVEKIT_API_KEY/SECRET/URL, CORS_ORIGINS)
  requirements.txt
  .env             # gitignored; .env.example is the template
frontend/
  app/
    page.tsx                       # Landing: Create vs Join tabs
    room/[name]/page.tsx           # Routes by ?role=host|guest, manages waiting/join flow
    room/[name]/host-panel.tsx     # Host-only side panel (requests, mute, recording)
    layout.tsx
    globals.css
  lib/api.ts        # Typed fetch client for the backend
  .env.local        # gitignored; .env.example is the template
docker-compose.yml  # Local LiveKit (dev mode, ports 7880/7881/7882)
```

## Running locally

Three processes need to run. From repo root:

```bash
# 1. SFU (or skip if using LiveKit Cloud)
docker compose up -d

# 2. Backend
cd backend
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000

# 3. Frontend
cd frontend
npm run dev
```

Then open <http://localhost:3000>. Two browsers needed to test multi-party.

## Important constraints

- **Frontend env vars** — `NEXT_PUBLIC_*` are baked at build/dev-start time. After editing `frontend/.env.local`, **restart `next dev`** or the change won't take effect.
- **State is in-memory** — every backend restart wipes all rooms, passwords, pending requests, and recording IDs. There's no DB. If you add one, the `RoomRegistry` in `rooms.py` is the swap-in point.
- **Host identity = LiveKit JWT with `room_admin` grant** — `auth.py:require_host` decodes the bearer token with the LiveKit secret and checks `video.roomAdmin === true` AND that the room name matches the URL. There is no separate session token.
- **Localhost is a "secure context"** for browser media APIs; LAN IPs are not. Any non-localhost dev access needs HTTPS — see cloudflared usage in the README.
- **cloudflared tunnels only proxy HTTP/WS**, not UDP. So the local LiveKit container can't serve external participants via cloudflared — switch `LIVEKIT_URL` in `backend/.env` to a LiveKit Cloud `wss://…livekit.cloud` URL when sharing outside the host machine.
- **Recording uses LiveKit Egress** — requires Egress to be enabled on the LiveKit Cloud project (Settings → Recording). Files land in LiveKit's hosted storage by default.

## Conventions

- **Backend** — FastAPI + Pydantic v2 (`pydantic-settings` for config). Routes typed with response models. Async throughout. `livekit` Python SDK for both JWT minting (`api.AccessToken`) and admin calls (`api.LiveKitAPI(...).room.mute_published_track`, `.egress.start_room_composite_egress`, etc.).
- **Frontend** — Server Components by default; mark client components with `"use client"`. All backend calls go through `lib/api.ts` (no inline `fetch`). Path alias `@/*` → `frontend/*`.
- **No comments unless WHY is non-obvious.** Identifiers should carry intent.

## Smoke tests

Quick checks if something looks broken:

```bash
# Backend health
curl http://localhost:8000/healthz

# Full Create→Join→Admit flow (see README API reference for the curl recipe)

# Host WebSocket — connects with token query param
ws://localhost:8000/ws/rooms/{room}/host?token={livekit-jwt}
```

`/tmp/join_test.py` and `/tmp/ws_test.py` (if still present) exercise the SDK-level flow.

## Things to NOT do

- Don't write CSS by importing LiveKit styles via `@import` in a CSS file — Next/PostCSS doesn't resolve npm `exports`. Import `@livekit/components-styles` from `layout.tsx` instead.
- Don't use Next.js 15's `params: Promise<...>` API; this project is on Next 14 where `params` is a plain object.
- Don't add backwards-compatibility shims for the old `/api/token` endpoint — it was removed when the room/password model landed.

## When adding features

1. Add backend endpoint(s) in `main.py` with a Pydantic request/response model. If host-only, add `_host: dict = Depends(require_host)`.
2. Add corresponding typed wrapper in `frontend/lib/api.ts`.
3. Wire UI in either `page.tsx` (landing), `room/[name]/page.tsx` (gating), or `host-panel.tsx` (host-only controls).
4. Update README.md API reference.
