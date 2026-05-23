"use client";

import {
  useParticipants,
  useTracks,
} from "@livekit/components-react";
import { Track } from "livekit-client";
import { useEffect, useState } from "react";
import { api, hostWsUrl } from "@/lib/api";

type PendingRequest = { request_id: string; identity: string; name: string };

export function HostPanel({ room, hostToken }: { room: string; hostToken: string }) {
  const [pending, setPending] = useState<PendingRequest[]>([]);
  const [recording, setRecording] = useState<{ status: string; egress_id: string | null }>({
    status: "idle",
    egress_id: null,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);

  const participants = useParticipants();
  const tracks = useTracks([Track.Source.Microphone, Track.Source.Camera]);

  useEffect(() => {
    const ws = new WebSocket(hostWsUrl(room, hostToken));
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "pending_request") {
        setPending((prev) =>
          prev.find((r) => r.request_id === msg.request_id)
            ? prev
            : [...prev, { request_id: msg.request_id, identity: msg.identity, name: msg.name }]
        );
      } else if (msg.type === "request_resolved") {
        setPending((prev) => prev.filter((r) => r.request_id !== msg.request_id));
      }
    };
    ws.onerror = () => setError("Lost connection to host channel");
    return () => ws.close();
  }, [room, hostToken]);

  useEffect(() => {
    api.recordingStatus(room, hostToken).then(setRecording).catch(() => {});
  }, [room, hostToken]);

  const handleAdmit = async (req: PendingRequest) => {
    setBusy(req.request_id);
    setError(null);
    try {
      await api.admit(room, req.request_id, hostToken);
      setPending((prev) => prev.filter((r) => r.request_id !== req.request_id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Admit failed");
    } finally {
      setBusy(null);
    }
  };

  const handleDeny = async (req: PendingRequest) => {
    setBusy(req.request_id);
    setError(null);
    try {
      await api.deny(room, req.request_id, hostToken);
      setPending((prev) => prev.filter((r) => r.request_id !== req.request_id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Deny failed");
    } finally {
      setBusy(null);
    }
  };

  const handleMute = async (identity: string) => {
    const audioTrack = tracks.find(
      (t) => t.participant.identity === identity && t.source === Track.Source.Microphone
    );
    if (!audioTrack?.publication?.trackSid) {
      setError(`No microphone track for ${identity}`);
      return;
    }
    setBusy(`mute:${identity}`);
    setError(null);
    try {
      await api.mute(room, identity, audioTrack.publication.trackSid, true, hostToken);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Mute failed");
    } finally {
      setBusy(null);
    }
  };

  const handleRecording = async () => {
    setBusy("recording");
    setError(null);
    try {
      if (recording.status === "recording") {
        const res = await api.stopRecording(room, hostToken);
        setRecording(res);
      } else {
        const res = await api.startRecording(room, hostToken);
        setRecording(res);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Recording action failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <button className="host-panel-toggle" onClick={() => setOpen((o) => !o)}>
        {open ? "›" : "‹"} Host
      </button>
      {open && (
        <aside className="host-panel">
          <header>
            <strong>Host controls</strong>
            <span className={`rec-pill ${recording.status === "recording" ? "live" : ""}`}>
              {recording.status === "recording" ? "● REC" : "idle"}
            </span>
          </header>

          <button
            className="btn"
            onClick={handleRecording}
            disabled={busy === "recording"}
            style={{ background: recording.status === "recording" ? "#c44141" : "#4f8cff" }}
          >
            {busy === "recording"
              ? "Working…"
              : recording.status === "recording"
              ? "Stop recording"
              : "Start recording"}
          </button>

          <section>
            <h3>Waiting room ({pending.length})</h3>
            {pending.length === 0 ? (
              <p className="muted">No one waiting.</p>
            ) : (
              pending.map((req) => (
                <div className="row" key={req.request_id}>
                  <span>{req.name}</span>
                  <div className="row-actions">
                    <button
                      className="btn-sm primary"
                      onClick={() => handleAdmit(req)}
                      disabled={busy === req.request_id}
                    >
                      Admit
                    </button>
                    <button
                      className="btn-sm"
                      onClick={() => handleDeny(req)}
                      disabled={busy === req.request_id}
                    >
                      Deny
                    </button>
                  </div>
                </div>
              ))
            )}
          </section>

          <section>
            <h3>Participants ({participants.length})</h3>
            {participants.map((p) => (
              <div className="row" key={p.identity}>
                <span>
                  {p.name || p.identity}
                  {p.isLocal && <span className="badge">you</span>}
                </span>
                {!p.isLocal && (
                  <button
                    className="btn-sm"
                    onClick={() => handleMute(p.identity)}
                    disabled={busy === `mute:${p.identity}`}
                  >
                    Mute
                  </button>
                )}
              </div>
            ))}
          </section>

          {error && <div className="error">{error}</div>}
        </aside>
      )}
    </>
  );
}
