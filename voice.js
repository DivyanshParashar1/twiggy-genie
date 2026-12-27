import express from "express";
import { rateLimit } from "express-rate-limit";
const base = "https://api.vachana.ai";
export function readAudio(events) {
  const chunks = [];
  let done = false;
  for (const block of events.replaceAll("\r", "").split(/\n\n+/)) {
    const event = block.match(/^event:\s*(\S+)/m)?.[1];
    const data = block.match(/^data:[ \t]*(.+)/m)?.[1];
    if (event === "audio_chunk" && data)
      chunks.push(Buffer.from(data, "base64"));
    if (event === "chunk")
      chunks.push(Buffer.from(JSON.parse(data).audio, "base64"));
    if (event === "completed" || event === "complete") done = true;
    if (event === "error") throw Error("Gnani synthesis failed");
  }
  if (!done || !chunks.length) throw Error("Incomplete audio");
  return Buffer.concat(chunks);
}
async function gnani(path, body, headers = {}) {
  const r = await fetch(base + path, {
    method: "POST",
    body,
    headers: { ...headers, "X-API-Key-ID": process.env.GNANI_API_KEY },
    signal: AbortSignal.timeout(25000),
    redirect: "error",
  });
  if (!r.ok) throw Error("Provider returned " + r.status);
  return r;
}
export function voiceRoutes(app, auth) {
  const limit = rateLimit({
    windowMs: 60000,
    limit: 20,
    keyGenerator: (req) => String(req.user.id),
    message: { error: "Voice limit reached. Try again in a minute." },
  });
  app.get("/api/voice/status", auth, (_req, res) =>
    res.json({ ready: Boolean(process.env.GNANI_API_KEY) }),
  );
  app.use("/api/voice", auth, limit, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!process.env.GNANI_API_KEY)
      return res
        .status(503)
        .json({ error: "Gnani voice is not configured on this server." });
    next();
  });
  app.post(
    "/api/voice/transcribe",
    express.raw({ type: "audio/wav", limit: "1mb" }),
    async (req, res) => {
      const b = req.body;
      if (
        !Buffer.isBuffer(b) ||
        b.length < 3200 ||
        b.toString("ascii", 0, 4) !== "RIFF" ||
        b.toString("ascii", 8, 12) !== "WAVE" ||
        b.readUInt32LE(24) !== 16000 ||
        b.readUInt16LE(22) !== 1 ||
        b.readUInt16LE(34) !== 16
      )
        return res.status(400).json({ error: "Record a longer phrase." });
      const form = new FormData();
      form.set(
        "audio_file",
        new Blob([b], { type: "audio/wav" }),
        "request.wav",
      );
      form.set("language_code", "en-IN");
      form.set("preferred_language", "en-IN");
      form.set("format", "transcribe");
      try {
        const result = await (await gnani("/stt/v3", form)).json();
        const text = result.transcript?.trim();
        if (!text || text.length > 1500 || result.success === false)
          return res
            .status(422)
            .json({ error: "I couldn’t hear that. Try a shorter phrase." });
        res.json({ text });
      } catch {
        res
          .status(502)
          .json({ error: "Gnani transcription failed. Please try again." });
      }
    },
  );
  app.post("/api/voice/speak", async (req, res) => {
    const last = JSON.parse(req.user.data).spoken;
    if (!last || last.id !== req.body?.id)
      return res.status(409).json({ error: "Voice reply expired." });
    try {
      const r = await gnani(
        "/api/v1/tts/sse",
        JSON.stringify({
          text: last.text,
          model: "timbre-v2.5",
          voice: process.env.GNANI_VOICE || "Aarohi",
          audio_config: {
            bitrate: "192k",
            container: "mp3",
            encoding: "linear_pcm",
            num_channels: 1,
            sample_rate: 44100,
            sample_width: 2,
          },
        }),
        { "Content-Type": "application/json" },
      );
      const audio = readAudio(await r.text());
      res
        .type(
          audio.toString("ascii", 0, 4) === "RIFF" ? "audio/wav" : "audio/mpeg",
        )
        .send(audio);
    } catch {
      res
        .status(502)
        .json({
          error: "Gnani could not read the reply aloud. The text is in chat.",
        });
    }
  });
}
