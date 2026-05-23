# Video Conferencing App

Multi-party video conferencing with **waiting rooms, room passwords, host moderation (mute), and server-side recording** — built on **LiveKit** (SFU), **FastAPI** (backend), and **Next.js** (frontend).

---

## Table of contents

- [Features](#features)
- [Architecture](#architecture)
- [Prerequisites](#prerequisites)
- [Quick start (local)](#quick-start-local)
- [Sharing externally (cloudflared)](#sharing-externally-cloudflared)
- [Configuration](#configuration)
- [User flow](#user-flow)
- [Backend API reference](#backend-api-reference)
- [Host WebSocket protocol](#host-websocket-protocol)
- [Frontend pages & components](#frontend-pages--components)
- [Recording](#recording)
- [Project layout](#project-layout)
- [Production hardening](#production-hardening)
- [Troubleshooting](#troubleshooting)

---

## Features

| | |
|---|---|
| 🎥 **Multi-party video/audio** | Up to LiveKit's per-room limits (cloud free tier: ~50 participants per room) |
| 🔒 **Room password** | Every room is gated by a password set at creation time |
| 🚪 **Waiting room** | Joiners can't enter until the host admits them (real-time via WebSocket) |
| 👥 **Participants list + force mute** | Host panel lists all participants; one click force-mutes their mic on the server |
| 🎬 **Recording** | Host starts/stops room composite recording (MP4, grid layout) via LiveKit Egress |
| 💬 **Chat & screen share** | Included automatically by `@livekit/components-react` |
| 📡 **Real-time host notifications** | WebSocket pushes join requests to the host instantly |

---

## Architecture

```
┌──────────────────┐    HTTPS    ┌──────────────────┐
│   Next.js UI     │ ──────────► │     FastAPI      │
│   (port 3000)    │ ◄────────── │   (port 8000)    │
└────────┬─────────┘  REST + WS  └────────┬─────────┘
         │                                │
         │ WebRTC (audio/video/data)      │ admin API (mute, egress)
         │                                │
         ▼                                ▼
┌────────────────────────────────────────────────────┐
│  LiveKit SFU  —  local (dev) or LiveKit Cloud      │
│  WSS for signaling, UDP for media                  │
└────────────────────────────────────────────────────┘
```

- **Next.js** runs the UI. Uses `@livekit/components-react` for the in-call experience (video grid, mic/camera toggles, screen share, chat).
- **FastAPI** is the room registrar and authorizer. It mints LiveKit JWTs, tracks pending join requests, validates passwords, and proxies host actions (mute, recording) through LiveKit's server SDK.
- **LiveKit** is the SFU that actually routes media between browsers. The backend never sees media bytes.

Auth model: each LiveKit JWT carries grants (`roomJoin`, `room`, `canPublish`, `roomAdmin`). The backend uses the LiveKit secret to both **issue** JWTs and **verify** them when handling host-only endpoints (`auth.py`).

---

## Prerequisites

- **Python 3.10+**
- **Node.js 18+**
- **Docker** — only if you want to run the LiveKit SFU locally. Skip if using LiveKit Cloud.
- **A LiveKit credential pair** — either:
  - the local dev secrets baked into `docker-compose.yml`, or
  - a free [LiveKit Cloud](https://cloud.livekit.io/) project (recommended for any cross-network testing)

---

## Quick start (local)

Open three terminals.

### 1. LiveKit SFU (skip if using LiveKit Cloud)

```bash
docker compose up -d
```

Starts the server on `ws://localhost:7880` with dev key `devkey` / secret `devsecret123456789012345678901234`.

### 2. Backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env       # edit if using LiveKit Cloud
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

### 3. Frontend

```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

Open <http://localhost:3000>. Two browsers (or one + incognito) are needed to see multi-party.

---

## Sharing externally (cloudflared)

`localhost` is only reachable from your machine. To let remote users join, you need:

1. **LiveKit Cloud** for the SFU — `cloudflared` doesn't proxy UDP, so a local LiveKit container can't serve remote browsers.
2. **A tunnel** for the frontend and backend so they're reachable over HTTPS.

```bash
# Download cloudflared (Linux x86_64)
curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o /tmp/cloudflared
chmod +x /tmp/cloudflared

# Start two quick tunnels
/tmp/cloudflared tunnel --url http://localhost:3000   # frontend → https://<random>.trycloudflare.com
/tmp/cloudflared tunnel --url http://localhost:8000   # backend  → https://<random>.trycloudflare.com
```

Then update env files with the tunnel URLs:

```ini
# frontend/.env.local
NEXT_PUBLIC_BACKEND_URL=https://<backend-tunnel>.trycloudflare.com

# backend/.env
CORS_ORIGINS=["http://localhost:3000","https://<frontend-tunnel>.trycloudflare.com"]
```

**Restart both services** after editing env files (`NEXT_PUBLIC_*` vars are baked at start time).

> Quick tunnels are ephemeral — the URLs change every time `cloudflared` restarts. For persistent URLs, use a Cloudflare-account-linked named tunnel, or deploy properly (Vercel + Render).

---

## Configuration

### `backend/.env`

| Variable | Default | Purpose |
|---|---|---|
| `LIVEKIT_API_KEY` | `devkey` | LiveKit API key (signs JWTs and authenticates admin calls) |
| `LIVEKIT_API_SECRET` | `devsecret123…` | LiveKit API secret |
| `LIVEKIT_URL` | `ws://localhost:7880` | WebSocket URL the **browser** uses to reach LiveKit (returned in every token response) |
| `CORS_ORIGINS` | `["http://localhost:3000"]` | JSON array of allowed origins for the frontend |

### `frontend/.env.local`

| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_BACKEND_URL` | `http://localhost:8000` | URL the browser uses to reach the FastAPI backend |

---

## User flow

```
            Browser A (host)                          Browser B (guest)
            ────────────────                          ─────────────────
1. Landing → Create tab                          ──►  Landing → Join tab
   name + room + password                            name + room + password
                │                                        │
                ▼                                        ▼
   POST /api/rooms                                  POST /api/rooms/{room}/join-requests
   ← {token, url, identity}                         ← {request_id, status:"pending"}
                │                                        │
                │ stored in sessionStorage                │ stored in query string
                ▼                                        ▼
   /room/{room}?role=host                           /room/{room}?role=guest&request_id=…
                │                                        │
   Open WS /ws/rooms/{room}/host                    Polls /api/rooms/{room}/join-requests/{id}
                │  ◄── pending_request event ──────────  │
   Host panel shows "Alice" in waiting list             (waiting screen)
                │                                        │
   Click Admit ─► POST /api/rooms/{room}/admit          │
                  (backend mints guest token)           │
                  ◄── 200 ok                            │
                                                         │
                  Poll returns status:"admitted" + token
                                                         │
                                                         ▼
   Both browsers connect to LiveKit  ─────────────► LiveKit SFU
   Video & audio flow over WebRTC
```

For host moderation:

```
Host clicks Mute next to participant
  → POST /api/rooms/{room}/mute  (with Bearer host_token)
  → backend calls LiveKit RoomService.mute_published_track
  → participant's mic is force-muted (they cannot unmute themselves)
```

For recording:

```
Host clicks Start recording
  → POST /api/rooms/{room}/recording/start  (with Bearer host_token)
  → backend calls LiveKit EgressService.start_room_composite_egress (MP4, grid)
  → egress_id stored in room state, returned to UI
  → host panel shows red "● REC" pill
```

---

## Backend API reference

Base URL: whatever `NEXT_PUBLIC_BACKEND_URL` points at (locally `http://localhost:8000`).

All host-only endpoints require `Authorization: Bearer <livekit-jwt>` where the JWT has `video.roomAdmin === true` and `video.room` matches the URL.

### `GET /healthz`

Health probe.

```json
{"status": "ok"}
```

### `POST /api/rooms`

Create a new room. Caller becomes host.

```json
// request
{"room": "standup", "password": "secret123", "host_name": "Vivek"}

// response 200
{
  "room": "standup",
  "token": "eyJhbGciOiJIUzI1NiI...",   // LiveKit JWT with room_admin grant
  "url": "wss://your-project.livekit.cloud",
  "identity": "Vivek-Ab3kL9"
}
```

Errors:
- `409` if a room with that name already exists in memory.

### `POST /api/rooms/{room}/join-requests`

Request to join a room. Returns a request ID; does NOT return a LiveKit token yet.

```json
// request
{"password": "secret123", "name": "Alice"}

// response 200
{"request_id": "_oTu9-KY9HLS0uBr", "status": "pending"}
```

Errors:
- `404` if room doesn't exist.
- `403` if password is wrong.

### `GET /api/rooms/{room}/join-requests/{request_id}`

Poll for the host's decision. Open to anyone (no auth) — the request ID is the bearer credential.

```json
// while pending
{"status": "pending", "token": null, "url": null, "identity": null}

// after admit
{
  "status": "admitted",
  "token": "eyJ...",   // LiveKit JWT, can_publish but NOT room_admin
  "url": "wss://your-project.livekit.cloud",
  "identity": "Alice-2Sag7Q"
}

// after deny
{"status": "denied", "token": null, "url": null, "identity": null}
```

### `POST /api/rooms/{room}/admit` (host)

```json
// request
{"request_id": "_oTu9-KY9HLS0uBr"}

// response 200
{"ok": true}
```

### `POST /api/rooms/{room}/deny` (host)

```json
// request
{"request_id": "_oTu9-KY9HLS0uBr", "reason": "not now"}

// response 200
{"ok": true}
```

### `POST /api/rooms/{room}/mute` (host)

Server-forces a participant's track muted. The participant cannot unmute themselves until the host un-mutes them (send `muted: false`).

```json
// request
{"identity": "Alice-2Sag7Q", "track_sid": "TR_xxxxxxxx", "muted": true}

// response 200
{"ok": true, "muted": true}
```

### `POST /api/rooms/{room}/recording/start` (host)

Starts a room composite egress (grid layout, MP4).

```json
// response 200
{"egress_id": "EG_xxxxxxxxxxxx", "status": "started"}
```

Errors:
- `502` if LiveKit Egress isn't enabled on the project — see [Recording](#recording).

### `POST /api/rooms/{room}/recording/stop` (host)

```json
// response 200
{"egress_id": "EG_xxxxxxxxxxxx", "status": "stopped"}
```

### `GET /api/rooms/{room}/recording/status` (host)

```json
// when recording
{"egress_id": "EG_xxxxxxxxxxxx", "status": "recording"}

// when idle
{"egress_id": null, "status": "idle"}
```

---

## Host WebSocket protocol

```
ws://{backend}/ws/rooms/{room}/host?token={livekit-jwt}
```

The token must have `room_admin` and match the room. On connect, the server immediately sends a snapshot of all currently-pending requests, then streams events as they happen.

### Server → client messages

```json
// New join request appeared
{"type": "pending_request", "request_id": "...", "identity": "...", "name": "Alice"}

// Host admit/deny took effect (echoed so other host tabs stay in sync)
{"type": "request_resolved", "request_id": "...", "status": "admitted" | "denied"}
```

The host panel UI keeps a local list of pending requests, adding on `pending_request` and removing on `request_resolved`.

### Client → server

No client-initiated messages — all host actions go through REST. The WS is a one-way notification channel.

---

## Frontend pages & components

| Path | Type | Purpose |
|---|---|---|
| `app/page.tsx` | Client component | Landing page with **Create** / **Join** tabs |
| `app/room/[name]/page.tsx` | Client component | Routes based on `?role=host\|guest`. Hosts connect immediately; guests show a waiting screen until admitted. |
| `app/room/[name]/host-panel.tsx` | Client component | Slide-out side panel visible only to host. Shows pending requests, participants (with Mute button), and Start/Stop Recording. |
| `lib/api.ts` | Module | Typed fetch client. **All backend calls go through this file.** |

State storage:
- Host's LiveKit token is kept in `sessionStorage` under key `host:{room}` so a page refresh during a host session still works (within the same tab).
- Guest's join request ID lives in the URL query string.

---

## Recording

Recording uses LiveKit's **Egress** service:

- **Layout**: `grid` (Zoom-style tile view)
- **Output**: single MP4 file
- **Storage**: LiveKit Cloud's hosted storage by default — files are listed in your LiveKit Cloud dashboard under **Egress**.

### Enabling on LiveKit Cloud

1. Go to <https://cloud.livekit.io/> → your project → **Settings**
2. Find **Recording / Egress** and enable it. (Free tier includes a limited monthly egress quota.)

### Self-hosted

If you're running LiveKit yourself, you need a separate `egress` service container (see [LiveKit Egress docs](https://docs.livekit.io/realtime/egress/overview/)) and configured cloud storage (S3, GCS, or Azure Blob).

The backend wires the egress call but doesn't manage storage — it relies on whatever the LiveKit deployment is configured with.

---

## Project layout

```
video-conferencing-app/
├── backend/
│   ├── app/
│   │   ├── main.py        # FastAPI routes (REST + /ws host channel)
│   │   ├── rooms.py       # In-memory Room + RoomRegistry
│   │   ├── auth.py        # LiveKit JWT decode + require_host dependency
│   │   ├── config.py      # Settings (LIVEKIT_*, CORS_ORIGINS)
│   │   └── __init__.py
│   ├── requirements.txt
│   └── .env.example
├── frontend/
│   ├── app/
│   │   ├── page.tsx                    # Landing with tabs
│   │   ├── room/[name]/page.tsx        # Gated entry, waiting screen, LiveKit connect
│   │   ├── room/[name]/host-panel.tsx  # Host-only side panel
│   │   ├── layout.tsx
│   │   └── globals.css
│   ├── lib/api.ts                      # Typed backend client
│   ├── package.json
│   ├── tsconfig.json
│   ├── next.config.mjs
│   └── .env.example
├── docker-compose.yml                  # Local LiveKit (dev mode)
├── CLAUDE.md                           # Notes for AI agents
└── README.md
```

---

## Production hardening

The defaults are **demo-grade**, not production. Before exposing this to real users:

| Concern | What to do |
|---|---|
| **No real auth** | The token endpoint only checks a per-room password. Add user accounts (e.g. Auth.js / Clerk / Supabase) and bind room creation to a real identity. |
| **State is in-memory** | All rooms, passwords, and pending requests are lost on backend restart. Move `RoomRegistry` to Postgres or Redis. |
| **CORS is permissive within allowed origins** | Tighten `allow_methods` / `allow_headers` and require credentials only where needed. |
| **Tunnels are ephemeral** | Replace cloudflared quick tunnels with a real deploy (Vercel + Render/Railway/Fly), and use LiveKit Cloud (or a properly NAT-traversed self-hosted SFU with TURN). |
| **No rate limits** | Anyone with the URL can spam join requests. Add per-IP rate limiting (e.g. SlowAPI). |
| **Passwords stored in cleartext** | Either hash them with bcrypt before storing, or stop storing them altogether and use signed magic-link URLs. |
| **No room expiry** | Rooms live forever in memory. Add a TTL sweeper. |
| **Recording storage** | Verify your LiveKit Egress destination has retention policies that match your privacy/compliance needs. |

---

## Troubleshooting

### "Could not join" / token endpoint returns 500

Backend logs (`/tmp/backend.log` if you used the bundled scripts) — usually a misconfigured `LIVEKIT_*` env var or stale `.env` file. Restart the backend after editing `.env`.

### Browser says "camera/microphone permission denied"

Modern browsers only allow `getUserMedia` from a "secure context": `localhost`, or any `https://` origin. Plain `http://192.168.x.x` won't work. Either run on `localhost`, or use the cloudflared tunnel.

### Recording returns `502 Egress failed: …`

LiveKit Egress isn't enabled on the project, or the configured storage destination is misconfigured. See [Recording](#recording).

### Frontend can't reach backend (`Failed to fetch`)

- Open browser dev tools → Network → look at the failing request's URL. Is `NEXT_PUBLIC_BACKEND_URL` pointing where you expect?
- If using tunnels: did you restart `npm run dev` after editing `.env.local`? Next.js bakes public env vars at start time.
- Check CORS: backend log will show a preflight `OPTIONS` request rejection if `CORS_ORIGINS` doesn't include your frontend origin.

### Host WebSocket disconnects immediately

The token in the `?token=` query string must have `roomAdmin: true` and match the `{room}` path segment. Get a fresh host token by re-creating the room from the landing page.

### "Room already exists" on create

Backend keeps room state in memory; if you created the same room name once already this process, you'll hit 409. Either pick a new room name or restart the backend.

---

## License

This is a demo / starter project — adapt as you like.
