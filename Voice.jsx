import React, { useRef, useState, useEffect } from "react";
import { Mic, ArrowUp, X, Square, Volume2, LoaderCircle } from "lucide-react";

async function wav(blob) {
  const ctx = new OfflineAudioContext(1, 1, 16000);
  const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
  const samples = audio.getChannelData(0).subarray(0, 16000 * 30);
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const word = (at, s) =>
    [...s].forEach((c, i) => data.setUint8(at + i, c.charCodeAt(0)));
  const int = (at, n) => data.setUint32(at, n, true);
  word(0, "RIFF");
  int(4, data.byteLength - 8);
  word(8, "WAVEfmt ");
  int(16, 16);
  int(20, 65537);
  int(24, 16000);
  int(28, 32000);
  int(32, 1048578);
  word(36, "data");
  int(40, samples.length * 2);
  samples.forEach((n, i) =>
    data.setInt16(44 + 2 * i, Math.max(-1, Math.min(1, n)) * 32767, true),
  );
  return new Blob([data], { type: "audio/wav" });
}
export function useVoice({ api, log, error, busy, wait }) {
  const [phase, set] = useState("");
  const [detail, describe] = useState("");
  const session = useRef(null);
  function stop() {
    const c = session.current;
    set("");
    describe("");
    if (!c) return;
    session.current = null;
    clearTimeout(c.timer);
    c.abort.abort();
    if (c.rec?.state === "recording") c.rec.stop();
    c.stream?.getTracks().forEach((t) => t.stop());
    c.context?.close().catch(() => {});
  }
  useEffect(() => stop, []);
  async function start() {
    if (phase === "Listening") {
      session.current.rec.stop();
      set("Transcribing");
      return;
    }
    if (busy) return;
    error("");
    describe("");
    const c = { abort: new AbortController() };
    session.current = c;
    const live = () => session.current === c;
    const fail = (e) => {
      if (live()) {
        stop();

        describe(
          e.name === "NotAllowedError"
            ? "Allow microphone access to use voice."
            : e.name === "NotFoundError"
              ? "Connect a microphone and try again."
              : e.message,
        );
      }
    };
    async function request(path, body) {
      const res = await fetch("/api/voice/" + path, {
        method: body ? "POST" : "GET",
        body,
        signal: c.abort.signal,
        headers: {
          Authorization: "Bearer " + localStorage.twiggy,
          ...(typeof body === "string"
            ? { "Content-Type": "application/json" }
            : {}),
        },
      });
      if (!res.ok)
        throw Error((await res.json()).error || "Voice request failed");
      return res;
    }
    try {
      set("Connecting");
      if (import.meta.env.VITE_DEMO === "1")
        throw Error(
          "Voice needs a connected server. You can still type in this preview.",
        );
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw Error(
          "Use a browser with microphone support on HTTPS or localhost.",
        );
      c.context = new AudioContext();
      await c.context.resume();
      const status = await (await request("status")).json();
      if (!status.ready) throw Error("Gnani voice is not configured yet.");
      if (!live()) return;
      c.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, channelCount: 1 },
      });
      if (!live()) {
        c.stream.getTracks().forEach((t) => t.stop());
        return;
      }
      c.analyser = c.context.createAnalyser();
      c.analyser.fftSize = 1024;
      c.input = c.context.createMediaStreamSource(c.stream);
      c.input.connect(c.analyser);
      c.rec = new MediaRecorder(c.stream);
      const parts = [];
      c.rec.ondataavailable = (e) => parts.push(e.data);
      c.rec.onerror = () => fail(Error("Microphone recording failed."));
      c.rec.onstop = async () => {
        c.stream.getTracks().forEach((t) => t.stop());
        c.input.disconnect();
        clearTimeout(c.timer);
        if (!live()) return;
        try {
          set("Transcribing");
          const blob = await wav(new Blob(parts, { type: c.rec.mimeType }));
          const { text } = await (await request("transcribe", blob)).json();
          if (!live()) return;

          log((m) => [...m, { user: text }]);
          set("Thinking");
          wait(true);
          const { message } = await api("chat", { text, voice: true }).finally(
            () => wait(false),
          );
          log((m) => [...m, message]);

          if (!live() || !message.voiceId) {
            if (live()) stop();
            return;
          }
          set("Preparing audio");
          const audio = await (
            await request("speak", JSON.stringify({ id: message.voiceId }))
          ).arrayBuffer();
          const source = c.context.createBufferSource();
          source.buffer = await c.context.decodeAudioData(audio);
          if (!live()) return;
          source.connect(c.analyser);
          c.analyser.connect(c.context.destination);
          source.onended = () => {
            if (live()) stop();
          };
          set("Speaking");
          source.start();
        } catch (e) {
          fail(e);
        }
      };
      c.rec.start();
      set("Listening");
      c.timer = setTimeout(() => {
        if (c.rec.state === "recording") c.rec.stop();
      }, 30000);
    } catch (e) {
      fail(e);
    }
  }
  const listening = phase === "Listening";
  const capture =
    listening || phase === "Connecting" || phase === "Transcribing";
  const playback = phase === "Speaking" || phase === "Preparing audio";
  const label = listening
    ? "Discard recording"
    : playback
      ? "Stop playback"
      : capture
        ? "Cancel voice"
        : "Voice mode";
  return {
    stop,
    capture,
    feedback: detail ? (
      <div className="voice-error" role="alert">
        {detail}
        <button
          type="button"
          aria-label="Dismiss voice error"
          onClick={() => describe("")}
        >
          <X />
        </button>
      </div>
    ) : (
      (capture || playback) && <VoiceFeedback phase={phase} session={session} />
    ),
    controls: (
      <>
        <button
          type="button"
          className="mic"
          disabled={busy}
          onClick={capture || playback ? stop : start}
          aria-label={label}
          title={label}
        >
          {capture ? (
            <X />
          ) : playback ? (
            <Square size={16} fill="currentColor" />
          ) : (
            <Mic />
          )}
        </button>
        {listening && (
          <button
            type="button"
            className="send"
            onClick={start}
            aria-label="Finish speaking"
            title="Send recording"
          >
            <ArrowUp />
          </button>
        )}
      </>
    ),
  };
}

function VoiceFeedback({ phase, session }) {
  const wave = useRef(null);
  const [seconds, tick] = useState(0);
  const listening = phase === "Listening";
  useEffect(() => {
    if (!listening && phase !== "Speaking") return;
    const analyser = session.current.analyser;
    const samples = new Uint8Array(analyser.fftSize);
    const bars = Array.from(wave.current.children);
    const levels = bars.map(() => 0);
    const began = performance.now();
    tick(0);
    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      let power = 0;
      for (const n of samples) power += ((n - 128) / 128) ** 2;
      levels.shift();
      levels.push(Math.min(1, Math.sqrt(power / samples.length) * 7));
      bars.forEach((bar, i) => (bar.style.height = 4 + levels[i] * 26 + "px"));
      tick(Math.min(30, Math.floor((performance.now() - began) / 1000)));
    }, 60);
    return () => clearInterval(timer);
  }, [phase]);
  const speaking = phase === "Speaking";
  return (
    <div className="voice-feedback">
      <div className="voice-line">
        <strong role="status">
          {listening ? (
            <Mic />
          ) : speaking ? (
            <Volume2 />
          ) : (
            <LoaderCircle className="voice-spinner" />
          )}
          {phase}
        </strong>
        {(listening || speaking) && (
          <div className="wave" ref={wave} aria-hidden="true">
            {Array.from({ length: 60 }, (_, i) => (
              <i key={i} />
            ))}
          </div>
        )}
        {listening && <span>0:{String(seconds).padStart(2, "0")}</span>}
      </div>
      {listening && (
        <small>Tap ↑ to send or wait 30 seconds for auto-send.</small>
      )}
    </div>
  );
}
