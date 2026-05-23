"use client";

import {
  LiveKitRoom,
  RoomAudioRenderer,
  VideoConference,
} from "@livekit/components-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { HostPanel } from "./host-panel";

type Connection = { token: string; url: string; identity: string; isHost: boolean };

export default function RoomPage({ params }: { params: { name: string } }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const roomName = decodeURIComponent(params.name);
  const role = searchParams.get("role") || "guest";
  const requestId = searchParams.get("request_id");
  const displayName = searchParams.get("name") || "Guest";

  const [conn, setConn] = useState<Connection | null>(null);
  const [status, setStatus] = useState<string>("Initializing…");
  const [error, setError] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (role === "host") {
      const raw = sessionStorage.getItem(`host:${roomName}`);
      if (!raw) {
        setError("Host session not found. Please create the room again.");
        return;
      }
      const { token, url, identity } = JSON.parse(raw);
      setConn({ token, url, identity, isHost: true });
      return;
    }

    // Guest flow — poll for admission
    if (!requestId) {
      setError("Missing join request. Please try joining again from the home page.");
      return;
    }
    setStatus("Waiting for host to admit you…");
    pollTimer.current = setInterval(async () => {
      try {
        const s = await api.pollJoinStatus(roomName, requestId);
        if (s.status === "admitted" && s.token && s.url && s.identity) {
          if (pollTimer.current) clearInterval(pollTimer.current);
          setConn({ token: s.token, url: s.url, identity: s.identity, isHost: false });
        } else if (s.status === "denied") {
          if (pollTimer.current) clearInterval(pollTimer.current);
          setError("The host denied your request.");
        }
      } catch (e) {
        if (pollTimer.current) clearInterval(pollTimer.current);
        setError(e instanceof Error ? e.message : "Poll failed");
      }
    }, 1500);

    return () => {
      if (pollTimer.current) clearInterval(pollTimer.current);
    };
  }, [role, requestId, roomName]);

  if (error) {
    return (
      <main className="landing">
        <div className="card">
          <h1>Could not join</h1>
          <p className="error">{error}</p>
          <button className="btn" onClick={() => router.push("/")}>
            Back
          </button>
        </div>
      </main>
    );
  }

  if (!conn) {
    return (
      <main className="landing">
        <div className="card">
          <h1>Waiting room</h1>
          <p>Room: <strong>{roomName}</strong></p>
          <p>Name: <strong>{displayName}</strong></p>
          <p style={{ marginTop: 16 }}>{status}</p>
          <button className="btn" onClick={() => router.push("/")} style={{ marginTop: 16, background: "#2a2f3d" }}>
            Cancel
          </button>
        </div>
      </main>
    );
  }

  return (
    <div className="room-shell" data-lk-theme="default">
      <LiveKitRoom
        token={conn.token}
        serverUrl={conn.url}
        connect
        video
        audio
        onDisconnected={() => router.push("/")}
      >
        <VideoConference />
        <RoomAudioRenderer />
        {conn.isHost && <HostPanel room={roomName} hostToken={conn.token} />}
      </LiveKitRoom>
    </div>
  );
}
