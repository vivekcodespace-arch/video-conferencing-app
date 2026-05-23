"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";

type Mode = "create" | "join";

export default function Home() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("create");
  const [name, setName] = useState("");
  const [room, setRoom] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "create") {
        const res = await api.createRoom({
          room: room.trim(),
          password: password.trim(),
          host_name: name.trim(),
        });
        sessionStorage.setItem(
          `host:${res.room}`,
          JSON.stringify({ token: res.token, url: res.url, identity: res.identity, name: name.trim() })
        );
        router.push(`/room/${encodeURIComponent(res.room)}?role=host`);
      } else {
        const req = await api.submitJoinRequest(room.trim(), {
          password: password.trim(),
          name: name.trim(),
        });
        sessionStorage.setItem(
          `join:${room.trim()}:${req.request_id}`,
          JSON.stringify({ name: name.trim() })
        );
        const url = `/room/${encodeURIComponent(room.trim())}?role=guest&request_id=${encodeURIComponent(req.request_id)}&name=${encodeURIComponent(name.trim())}`;
        router.push(url);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const disabled =
    busy || !name.trim() || !room.trim() || !password.trim();

  return (
    <main className="landing">
      <form className="card" onSubmit={submit}>
        <h1>Video meeting</h1>
        <p>
          {mode === "create"
            ? "Create a new room — share the room name + password with others."
            : "Join a room — you'll wait until the host admits you."}
        </p>

        <div className="tabs">
          <button
            type="button"
            className={`tab ${mode === "create" ? "active" : ""}`}
            onClick={() => setMode("create")}
          >
            Create
          </button>
          <button
            type="button"
            className={`tab ${mode === "join" ? "active" : ""}`}
            onClick={() => setMode("join")}
          >
            Join
          </button>
        </div>

        <div className="form-group">
          <label htmlFor="name">Your name</label>
          <input
            id="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Jane Doe"
            autoComplete="off"
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="room">Room name</label>
          <input
            id="room"
            value={room}
            onChange={(e) => setRoom(e.target.value)}
            placeholder="standup"
            autoComplete="off"
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="pw">Password</label>
          <input
            id="pw"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === "create" ? "Set a password" : "Enter password"}
            autoComplete={mode === "create" ? "new-password" : "current-password"}
            required
          />
        </div>

        <button type="submit" className="btn" disabled={disabled}>
          {busy ? "Working…" : mode === "create" ? "Create room" : "Request to join"}
        </button>

        {error && <div className="error">{error}</div>}
      </form>
    </main>
  );
}
