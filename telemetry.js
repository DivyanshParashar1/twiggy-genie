import { randomUUID } from "node:crypto";
export function telemetry(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS traces(id INTEGER PRIMARY KEY,uid INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS trace_user ON traces(uid,id);`);
  const insert = db.prepare("INSERT INTO traces(uid,data) VALUES(?,?)");
  const trim = db.prepare(
    "DELETE FROM traces WHERE uid=? AND id <= (SELECT id FROM traces WHERE uid=? ORDER BY id DESC LIMIT 1 OFFSET 60)",
  );
  const read = db.prepare(
    "SELECT data FROM traces WHERE uid=? ORDER BY id DESC LIMIT 60",
  );
  function record(req, action, ok, extra = {}) {
    const uid = req.user.id;
    const usage = extra.message?.usage;
    const steps = extra.message?.trace || extra.planning?.trace || [action];
    const entry = {
      id: randomUUID(),
      at: Date.now(),
      action,
      steps: steps.map((step) =>
        String(step)
          .replace(/^.* · (\d+ savoury matches.*)$/, "Diner · $1")
          .slice(0, 120),
      ),
      ok,
      ms: Math.round(performance.now() - req.started),
      model: usage?.model,
      cost: usage?.cost,
      tokens: usage && usage.input + usage.output,
    };
    try {
      insert.run(uid, JSON.stringify(entry));
      trim.run(uid, uid);
    } catch {
      console.warn("Trace storage unavailable");
    }
  }
  return {
    record,
    list: (uid) => read.all(uid).map((r) => JSON.parse(r.data)),
  };
}
