import { groupRequest } from "./planner.js";
import { insights, normalizeRequest } from "./intelligence.js";
import { telemetry } from "./telemetry.js";
import {
  execute,
  resetContext,
  prepare,
  applyPlan,
  repeat,
  alternatives,
  recover,
  schedule,
  due,
  tracking,
  subscribe,
} from "./operations.js";
import { voiceRoutes } from "./voice.js";
import { rateLimit } from "express-rate-limit";
import express from "express";
import { DatabaseSync } from "node:sqlite";
import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { profile, person, schema, cart, check } from "./commerce.js";

const derive = promisify(scrypt);
const digest = (t) => createHash("sha256").update(t).digest("hex");
const base = {
  name: "Guest",
  diet: "nonveg",
  city: "Bengaluru",
  allergens: [],
  budget: 500,
};
function startChat(s) {
  resetContext(s);
  delete s.chatLimits;
  delete s.lastPersonId;
  s.chatId = randomUUID();
}
const fresh = (p) => ({
  chatId: randomUUID(),
  profile: profile.parse({ ...base, ...p }),
  people: [],
  orders: [],
  cart: [],
  usage: [],
});
const credentials = z.object({
  email: z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((s) => s.toLowerCase()),
  password: z.string().min(8).max(256),
});
function response(s, extras = {}) {
  let basket;
  try {
    basket = cart(s);
  } catch (e) {
    // Let the owner recover a stale basket even if the catalogue changed.
    basket = { items: [], total: 0, eta: 0, blocked: e.message };
  }
  return {
    chatId: s.chatId,
    suggestionId: s.suggestionId,
    // Profiles saved before this setting existed also default to enabled.
    profile: { order_optimization: true, ...s.profile },
    people: s.people,
    orders: s.orders.map((o) => ({ ...o, ...tracking(o) })),
    cart: basket,
    constraints: s.constraints,
    learning: s.learning !== false,
    insights: insights(s),
    reminder: s.reminder,
    due: due(s),
    planning:
      s.planning?.expires > Date.now() && s.planning?.input ? s.planning : null,
    usage: s.usage,
    preview: s.preview?.expires > Date.now() ? s.preview : null,
    ...extras,
  };
}
function refreshCart(s) {
  resetContext(s);
  s.cart = s.cart.filter((line) => {
    try {
      cart({ ...s, cart: [line] });
      return true;
    } catch {
      return false;
    }
  });
  if (!s.cart.length) delete s.constraints;
}

const num = z.number(),
  str = z.string();
const dish = z.object({
  id: str,
  restaurant_id: str,
  name: str,
  veg_type: str,
  jain_friendly: z.boolean(),
  spice_level: num,
  allergens: z.array(str),
  price: num,
  prep_minutes: num,
  rating: num,
  restaurant: str,
  eta: num,
});
const basket = z.object({
  items: z.array(
    dish.extend({ dish_id: str, person_id: str, for_name: str, quantity: num }),
  ),
  total: num,
  eta: num,
  over_budget: z.boolean(),
  high_value: z.boolean(),
});
const order = basket.extend({
  order_id: str,
  address: str,
  status: str,
  created: num,
  cancelled: z.boolean().optional(),
});
const tools = {
  search_restaurants: [
    "Search open restaurants in your city for compatible meals.",
    z.object({
      restaurants: z.array(
        z.object({
          id: str,
          name: str,
          city: str,
          cuisine: str,
          rating: num,
          is_open: z.boolean(),
          lat: num,
          lng: num,
          open_hours: str,
          price_band: num,
          eta: num,
          from_price: num,
        }),
      ),
    }),
  ],
  get_menu: [
    "List compatible dishes with prices in rupees and ETA in minutes.",
    z.object({ items: z.array(dish) }),
  ],
  add_to_cart: ["Add an eligible dish to this diner’s cart.", basket],
  update_cart: ["Set a cart line quantity. Zero removes the line.", basket],
  view_cart: ["Review items and current totals.", basket],
  preview_order: [
    "Show this preview to the user before requesting approval. Confirmation expires after five minutes.",
    basket.extend({ confirmation_id: str, expires: num, address: str }),
  ],
  place_order: [
    "Only after explicit user approval of the preview. Ask again above ₹2,000 and request permission for budget overrides.",
    order,
  ],
  track_order: ["Get the current order status.", order],
  cancel_order: ["Cancel a placed or accepted order.", order],
};

export function createApp(path = process.env.TWIGGY_DB || "twiggy.db") {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE, salt TEXT, password BLOB, data TEXT NOT NULL, version INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, uid INTEGER REFERENCES users(id), expires INTEGER);
 CREATE INDEX IF NOT EXISTS by_user ON sessions(uid);`);
  const traces = telemetry(db);
  const app = express();
  app.locals.db = db;
  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));
  app.use(express.static("dist"));
  const getUser = (req) => {
    const key = req.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    return (
      key &&
      db
        .prepare(
          "SELECT users.* FROM users JOIN sessions ON users.id=sessions.uid WHERE hash=? AND expires>?",
        )
        .get(digest(key), Date.now())
    );
  };
  function issue(uid) {
    const token = randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
      digest(token),
      uid,
      Date.now() + 30 * 86400000,
    );
    return token;
  }
  function create(s, email = null, salt = null, password = null) {
    const { lastInsertRowid } = db
      .prepare("INSERT INTO users(email,salt,password,data) VALUES(?,?,?,?)")
      .run(email, salt, password, JSON.stringify(s));
    return issue(lastInsertRowid);
  }
  // Async model calls may overlap a cart update from another client. Never overwrite a newer revision.
  function save(user, s) {
    const json = JSON.stringify(s);
    if (user.data === json) return;
    const result = db
      .prepare(
        "UPDATE users SET data=?,version=version+1 WHERE id=? AND version=?",
      )
      .run(json, user.id, user.version);
    conflict(result);
  }
  function conflict(result) {
    if (result.changes !== 1)
      throw Object.assign(
        new Error("Your account changed. Refresh and try again."),
        { status: 409 },
      );
  }
  function auth(req, res, next) {
    const user = getUser(req);
    if (!user)
      return res
        .status(401)
        .set("WWW-Authenticate", "Bearer")
        .json({ error: "Sign in again" });
    req.started = performance.now();
    req.user = user;
    res.set("Cache-Control", "private, no-store");
    next();
  }
  app.get("/health", (_, res) => res.json({ ok: true }));
  if (process.env.RAILWAY_ENVIRONMENT) {
    app.set("trust proxy", 1);
    app.use(
      "/api",
      rateLimit({
        windowMs: 60000,
        limit: 150,
        message: { error: "Slow down and try again in a minute." },
      }),
    );
    app.use(
      ["/api/chat", "/api/voice/transcribe", "/api/voice/speak"],
      rateLimit({
        windowMs: 86400000,
        limit: Number(process.env.DAILY_DEMO_LIMIT || 1000),
        keyGenerator: () => "demo",
        message: { error: "Daily demo limit reached." },
      }),
    );
    app.use(
      ["/api/chat", "/api/voice"],
      rateLimit({
        windowMs: 60000,
        limit: 90,
        keyGenerator: () => "provider",
        message: { error: "Provider capacity reached. Try again shortly." },
      }),
    );
  }
  voiceRoutes(app, auth);
  app.post("/api/eval/token", (req, res) =>
    res.json({ token: create(fresh(req.body)) }),
  );
  app.post("/api/guest", (req, res) => {
    const s = fresh();
    res.json(response(s, { token: create(s), guest: true }));
  });
  app.post("/api/signup", async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const user = getUser(req);
    check(!user?.email, "Sign out before creating another account");
    const s = user ? JSON.parse(user.data) : fresh();
    s.profile = profile.parse({ ...s.profile, ...req.body.profile });
    startChat(s);
    refreshCart(s);
    const salt = randomBytes(16).toString("hex");
    const hash = await derive(password, salt, 64);
    check(
      !db.prepare("SELECT id FROM users WHERE email=?").get(email),
      "Email already registered",
    );
    let token;
    if (user) {
      conflict(
        db
          .prepare(
            "UPDATE users SET email=?,salt=?,password=?,data=?,version=version+1 WHERE id=? AND version=?",
          )
          .run(email, salt, hash, JSON.stringify(s), user.id, user.version),
      );
      db.prepare("DELETE FROM sessions WHERE uid=?").run(user.id);
      token = issue(user.id);
    } else token = create(s, email, salt, hash);
    res.json(response(s, { token, guest: false }));
  });
  app.post("/api/login", async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const user = db.prepare("SELECT * FROM users WHERE email=?").get(email);
    const hash = await derive(password, user?.salt || "missing", 64);
    check(
      user && timingSafeEqual(hash, user.password),
      "Incorrect email or password",
    );
    const s = JSON.parse(user.data);
    startChat(s);
    save(user, s);
    res.json(response(s, { token: issue(user.id), guest: false }));
  });
  const streams = new Map();
  app.get("/api/events", auth, (req, res) => {
    const id = req.user.id;
    if ((streams.get(id) || 0) >= 5) return res.sendStatus(429);
    streams.set(id, (streams.get(id) || 0) + 1);
    res.on("close", () => {
      const count = streams.get(id) - 1;
      if (count) streams.set(id, count);
      else streams.delete(id);
    });
    subscribe(req, res, getUser);
  });
  app.post("/api/:action", auth, async (req, res) => {
    const { action } = req.params,
      user = req.user,
      s = JSON.parse(user.data),
      body = req.body ?? {};
    const extras = { guest: !user.email };
    switch (action) {
      case "logout":
        db.prepare("DELETE FROM sessions WHERE hash=?").run(
          digest(req.get("Authorization").split(" ")[1]),
        );
        return res.json({ ok: true });
      case "state":
        break;
      case "learning":
        s.learning = z.boolean().parse(body.enabled);
        if (!s.learning || body.clear) delete s.learned;
        resetContext(s);
        break;
      case "reminder":
        schedule(s, body);
        break;
      case "dismiss":
        if (due(s)) s.reminder.dismissed = due(s).date;
        break;
      case "plan":
        extras.planning = prepare(s, body);
        break;
      case "apply_plan":
        applyPlan(s, body.plan_id);
        break;
      case "repeat":
        repeat(s, body.order_id);
        break;
      case "recover":
        extras.recovery = recover(s);
        break;
      case "alternatives":
        extras.options = alternatives(s, body);
        break;
      case "clear_cart":
        resetContext(s);
        s.cart = [];
        delete s.constraints;
        break;
      case "new_chat":
        startChat(s);
        break;
      case "profile":
        s.profile = profile.parse({ ...s.profile, ...body.profile });
        if (body.new_chat) startChat(s);
        refreshCart(s);
        break;
      case "person": {
        const p = person.parse(body.person);
        const index = body.person.id
          ? s.people.findIndex((v) => v.id === body.person.id)
          : -1;
        check(!body.person.id || index >= 0, "Unknown person");
        check(
          !s.people.some(
            (v, i) =>
              i !== index && v.name.toLowerCase() === p.name.toLowerCase(),
          ),
          "That name is already saved",
        );
        if (index >= 0) s.people[index] = { ...p, id: body.person.id };
        else s.people.push({ ...p, id: randomUUID() });
        refreshCart(s);
        break;
      }
      case "forget":
        check(
          s.people.some((p) => p.id === body.id),
          "Unknown person",
        );
        delete s.learned?.[body.id];
        delete s.chatLimits?.diners?.[body.id];
        delete s.constraints?.diners?.[body.id];
        s.people = s.people.filter((p) => p.id !== body.id);
        refreshCart(s);
        break;
      case "chat": {
        check(
          !body.chatId || body.chatId === s.chatId,
          "A new chat started elsewhere. Reload to start fresh.",
        );
        const text = str.trim().min(1).max(1500).parse(body.text);
        const { chat } = await import("./chat.js");
        const before = JSON.stringify([s.people, s.profile]);
        const group = groupRequest(s, normalizeRequest(text));
        if (group) {
          delete s.lastSuggestions;
          delete s.pendingConstraints;
          delete s.lastSearch;
          delete s.suggestionId;
          const planning = prepare(s, group);
          extras.message = {
            reply: planning.reply,
            trace: planning.trace,
            planner: true,
          };
        } else {
          const prev = s.lastSuggestions;
          const oldCart = JSON.stringify(s.cart);
          extras.message = await chat(s, text);
          if (oldCart !== JSON.stringify(s.cart)) delete s.planning;
          if (extras.message.items?.length) {
            if (prev !== s.lastSuggestions) {
              delete s.planning;
              s.suggestionId = randomUUID();
            }
            extras.message.items = extras.message.items.map((d) => ({
              ...d,
              suggestion_id: s.suggestionId,
            }));
          } else if (prev !== s.lastSuggestions) delete s.suggestionId;
        }
        if (before !== JSON.stringify([s.people, s.profile])) refreshCart(s);
        delete s.spoken;
        if (body.voice && process.env.GNANI_API_KEY) {
          const m = extras.message;
          const picks = m.items
            ?.map((d) => d.name + " for " + d.price + " rupees")
            .join(", ");
          m.voiceId = randomUUID();
          s.spoken = {
            id: m.voiceId,
            text: [m.reply, picks].filter(Boolean).join(" ").slice(0, 500),
          };
        }
        if (extras.message.usage) s.usage.push(extras.message.usage);
        s.usage = s.usage.slice(-300);
        break;
      }
      default:
        if (!Object.hasOwn(schema, action))
          return res.status(404).json({ error: "Unknown action" });
        if (action === "add_to_cart" && body.suggestion_id)
          check(
            body.suggestion_id === s.suggestionId,
            "Choose from your most recent recommendations.",
          );
        extras.result = execute(s, action, body);
    }
    const payload = response(s, extras);
    save(user, s);
    if (action !== "state") traces.record(req, action, true, extras);
    payload.traces = traces.list(user.id);
    res.json(payload);
  });
  app.post("/mcp", auth, async (req, res) => {
    const server = new McpServer({ name: "twiggy-genie", version: "1.0.0" });
    for (const [name, [description, outputSchema]] of Object.entries(tools)) {
      server.registerTool(
        name,
        { description, inputSchema: schema[name], outputSchema },
        async (args) => {
          try {
            const s = JSON.parse(req.user.data);
            const data = outputSchema.parse(execute(s, name, args));
            save(req.user, s);
            traces.record(req, "mcp." + name, true);
            return {
              content: [{ type: "text", text: JSON.stringify(data) }],
              structuredContent: data,
            };
          } catch (e) {
            traces.record(req, "mcp." + name, false);
            return {
              isError: true,
              content: [{ type: "text", text: e.message }],
            };
          }
        },
      );
    }
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => server.close().catch(() => {}));
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all("/mcp", auth, (_, res) => res.set("Allow", "POST").sendStatus(405));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (req.user)
      traces.record(
        req,
        req.route?.path === "/api/:action" ? req.path.slice(5, 55) : "request",
        false,
      );
    if (err instanceof z.ZodError) {
      const first = err.issues[0];
      return res
        .status(400)
        .json({ error: first.path.join(".") + " " + first.message });
    }
    if (err.code || err instanceof TypeError) {
      console.error(err);
      return res.status(500).json({ error: "Could not complete request" });
    }
    res.status(err.status || 400).json({ error: err.message });
  });
  return app;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, process.env.HOST || "127.0.0.1", () =>
    console.log("Twiggy Genie at http://localhost:" + port),
  );
}
