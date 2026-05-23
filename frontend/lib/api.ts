export const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

export type CreateRoomResponse = {
  room: string;
  token: string;
  url: string;
  identity: string;
};

export type JoinRequestResponse = {
  request_id: string;
  status: "pending" | "admitted" | "denied";
};

export type JoinStatusResponse = {
  status: "pending" | "admitted" | "denied";
  token?: string | null;
  url?: string | null;
  identity?: string | null;
};

export type RecordingResponse = {
  egress_id: string | null;
  status: string;
};

async function http<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BACKEND_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.detail) detail = body.detail;
    } catch {}
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  createRoom: (body: { room: string; password: string; host_name: string }) =>
    http<CreateRoomResponse>("/api/rooms", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  submitJoinRequest: (room: string, body: { password: string; name: string }) =>
    http<JoinRequestResponse>(`/api/rooms/${encodeURIComponent(room)}/join-requests`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  pollJoinStatus: (room: string, requestId: string) =>
    http<JoinStatusResponse>(
      `/api/rooms/${encodeURIComponent(room)}/join-requests/${encodeURIComponent(requestId)}`
    ),

  admit: (room: string, requestId: string, hostToken: string) =>
    http<{ ok: boolean }>(`/api/rooms/${encodeURIComponent(room)}/admit`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hostToken}` },
      body: JSON.stringify({ request_id: requestId }),
    }),

  deny: (room: string, requestId: string, hostToken: string, reason?: string) =>
    http<{ ok: boolean }>(`/api/rooms/${encodeURIComponent(room)}/deny`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hostToken}` },
      body: JSON.stringify({ request_id: requestId, reason }),
    }),

  mute: (
    room: string,
    identity: string,
    trackSid: string,
    muted: boolean,
    hostToken: string
  ) =>
    http<{ ok: boolean; muted: boolean }>(`/api/rooms/${encodeURIComponent(room)}/mute`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hostToken}` },
      body: JSON.stringify({ identity, track_sid: trackSid, muted }),
    }),

  startRecording: (room: string, hostToken: string) =>
    http<RecordingResponse>(`/api/rooms/${encodeURIComponent(room)}/recording/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hostToken}` },
    }),

  stopRecording: (room: string, hostToken: string) =>
    http<RecordingResponse>(`/api/rooms/${encodeURIComponent(room)}/recording/stop`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hostToken}` },
    }),

  recordingStatus: (room: string, hostToken: string) =>
    http<RecordingResponse>(`/api/rooms/${encodeURIComponent(room)}/recording/status`, {
      headers: { Authorization: `Bearer ${hostToken}` },
    }),
};

export function hostWsUrl(room: string, token: string): string {
  const wsBase = BACKEND_URL.replace(/^http/, "ws");
  return `${wsBase}/ws/rooms/${encodeURIComponent(room)}/host?token=${encodeURIComponent(token)}`;
}
