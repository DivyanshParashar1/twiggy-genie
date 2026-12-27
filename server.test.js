import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApp } from "./server.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

async function setup(t) {
  const app = createApp(":memory:");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    app.locals.db.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  async function post(path, body = {}, token, expected = 200) {
    const res = await fetch(base + "/api/" + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (expected === null) return res.status;
    assert.equal(res.status, expected, data.error);
    return data;
  }
  return { post, base };
}

test("order optimization is a per-account boolean and changing it preserves the cart", async (t) => {
  const { post } = await setup(t);
  const { token, profile } = await post("guest");
  assert.equal(profile.order_optimization, true);
  const { cart } = await post("add_to_cart", { dish_id: "D0001" }, token);
  const toggle = (order_optimization, status) =>
    post("profile", { profile: { order_optimization } }, token, status);
  const off = await toggle(false);
  assert.equal(off.profile.order_optimization, false);
  assert.deepEqual(off.cart, cart);
  await toggle("false", 400);
  await post("profile", { profile: { budget: 800 } }, token);
  assert.equal(
    (await post("state", {}, token)).profile.order_optimization,
    false,
  );
  assert.equal((await post("guest")).profile.order_optimization, true);
  assert.equal((await toggle(true)).profile.order_optimization, true);
});

test("chat re-ranks against the live basket and invalidates old picks on a toggle", async (t) => {
  const { post } = await setup(t);
  const { token } = await post("guest");
  const first = async () => {
    const { message } = await post(
      "chat",
      { text: "Suggest a chocolate brownie" },
      token,
    );
    return message.items[0];
  };
  const baseline = await first();
  const { cart } = await post("add_to_cart", { dish_id: "D0169" }, token);
  const restaurant = cart.items[0].restaurant_id;
  assert.notEqual(baseline.restaurant_id, restaurant);
  const pick = await first();
  assert.equal(pick.restaurant_id, restaurant);
  await post("profile", { profile: { order_optimization: false } }, token);
  await post(
    "add_to_cart",
    { dish_id: pick.id, suggestion_id: pick.suggestion_id },
    token,
    400,
  );
  assert.equal((await first()).id, baseline.id);
  await post("profile", { profile: { order_optimization: true } }, token);
  assert.equal((await first()).id, pick.id);
  await post("clear_cart", {}, token);
  assert.equal((await first()).id, baseline.id);
});

test("guest memory persists through signup and is isolated on login", async (t) => {
  const { post } = await setup(t);
  const { token } = await post("guest");
  const other = await post("guest");
  const { people } = await post(
    "person",
    { person: { name: "Mum", diet: "veg", allergens: ["soy"] } },
    token,
  );
  assert.equal(people.length, 1);
  assert.equal((await post("state", {}, other.token)).people.length, 0);
  await post("forget", { id: people[0].id }, other.token, 400);
  const credentials = {
    email: "owner@example.com",
    password: "good passphrase",
  };
  const owner = await post(
    "signup",
    { ...credentials, profile: { name: "Owner" } },
    token,
  );
  assert.equal(owner.guest, false);
  await post("state", {}, token, 401);
  await post(
    "login",
    { ...credentials, password: "bad passphrase" },
    null,
    400,
  );
  const login = await post("login", credentials);
  assert.deepEqual(login.people, people);
  assert.equal(login.profile.name, "Owner");
  await post(
    "add_to_cart",
    { dish_id: "D0001", person_id: people[0].id },
    login.token,
  );
  const changed = await post("forget", { id: people[0].id }, owner.token);
  assert.equal(changed.cart.items.length, 0);
  assert.deepEqual(changed.people, []);
});

test("MCP client can preview and place a user-specific order exactly once", async (t) => {
  const { post, base } = await setup(t);
  const { token } = await post("eval/token", {
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 500,
  });
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
    requestInit: { headers: { Authorization: "Bearer " + token } },
  });
  await client.connect(transport);
  t.after(() => client.close());
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 9);
  assert.ok(tools.every((tool) => tool.outputSchema));
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return result.structuredContent;
  };
  const { restaurants } = await call("search_restaurants");
  assert.ok(restaurants.some((r) => r.id === "R001"));
  assert.ok(restaurants.every((r) => !r.description));
  const { items } = await call("get_menu", { restaurant_id: "R001" });
  assert.ok(
    items.every((d) => d.veg_type === "veg" && !d.allergens.includes("peanut")),
  );
  assert.ok(
    (
      await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0002" },
      })
    ).isError,
  );
  await call("add_to_cart", { dish_id: "D0001" });
  const { confirmation_id } = await call("preview_order");
  await post("update_cart", { dish_id: "D0001", quantity: 2 }, token);
  await post("place_order", { confirmation_id }, token, 400);
  await call("update_cart", { dish_id: "D0001", quantity: 1 });
  const preview = await call("preview_order");
  const args = { confirmation_id: preview.confirmation_id };
  const { order_id } = await call("place_order", args);
  assert.ok(
    (await client.callTool({ name: "place_order", arguments: args })).isError,
  );
  assert.equal((await call("track_order", { order_id })).status, "PLACED");
  assert.equal((await call("cancel_order", { order_id })).status, "CANCELLED");
  assert.equal((await call("view_cart")).total, 0);
  const other = await post("guest");
  await post("track_order", { order_id }, other.token, 400);
});

test("budget and high-value approvals, simultaneous placement, expired and stale confirmation", async (t) => {
  const { post } = await setup(t);
  const { token } = await post("guest");
  await post("add_to_cart", { dish_id: "D0001", quantity: 7 }, token);
  const { preview } = await post("preview_order", {}, token);
  assert.ok(preview.high_value && preview.over_budget);
  await post(
    "place_order",
    { confirmation_id: preview.confirmation_id, confirm_budget: true },
    token,
    400,
  );
  const payload = {
    confirmation_id: preview.confirmation_id,
    confirm_high_value: true,
    confirm_budget: true,
  };
  await post("profile", { profile: { address: "Updated" } }, token);
  await post("place_order", payload, token, 400);
  const next = await post("preview_order", {}, token);
  payload.confirmation_id = next.preview.confirmation_id;
  t.mock.timers.enable({ apis: ["Date"], now: next.preview.expires + 1 });
  await post("place_order", payload, token, 400);
  t.mock.timers.reset();
  payload.confirmation_id = (
    await post("preview_order", {}, token)
  ).preview.confirmation_id;
  const responses = await Promise.all(
    [1, 2].map(() => post("place_order", payload, token, null)),
  );
  assert.deepEqual(responses.sort(), [200, 400]);
  assert.equal((await post("state", {}, token)).orders.length, 1);
});

test("chat memories are scoped to their owner and survive a new chat", async (t) => {
  const { post } = await setup(t);
  const { token } = await post("guest");
  const { people, profile, usage } = await post(
    "chat",
    { text: "My mom is vegetarian and likes dosa" },
    token,
  );
  assert.equal(people[0].diet, "veg");
  assert.equal(people[0].likes, "dosa");
  assert.equal(profile.diet, "nonveg");
  assert.equal(usage.length, 1);
  await post("new_chat", {}, token);
  const { message } = await post("chat", { text: "Find dosa for Mom" }, token);
  assert.ok(message.items.length);
  assert.ok(
    message.items.every(
      (item) => item.person_id === people[0].id && item.veg_type === "veg",
    ),
  );
  const other = await post("guest");
  assert.deepEqual(other.people, []);
  await post(
    "add_to_cart",
    { dish_id: "D0001", person_id: people[0].id },
    other.token,
    400,
  );
});

test("a new allergy applies only to the named diner and invalidates prior checkout", async (t) => {
  const { post } = await setup(t);
  const { token } = await post("guest");
  const { people } = await post(
    "chat",
    { text: "My friend Priya likes dosa" },
    token,
  );
  const person_id = people[0].id;
  const { result } = await post(
    "get_menu",
    { restaurant_id: "R001", person_id },
    token,
  );
  const dish = result.items.find((d) => d.allergens.length);
  assert.ok(dish);
  await post("add_to_cart", { dish_id: dish.id, person_id }, token);
  await post("add_to_cart", { dish_id: dish.id }, token);
  const { preview } = await post("preview_order", {}, token);
  const changed = await post(
    "chat",
    { text: "She is allergic to " + dish.allergens[0] },
    token,
  );
  assert.deepEqual(changed.profile.allergens, []);
  assert.equal(changed.cart.items.length, 1);
  assert.equal(changed.cart.items[0].person_id, "me");
  await post(
    "place_order",
    { confirmation_id: preview.confirmation_id },
    token,
    400,
  );
  await post("add_to_cart", { dish_id: dish.id, person_id }, token, 400);
  await post("forget", { id: person_id }, token);
  assert.deepEqual((await post("state", {}, token)).people, []);
});

test("voice requires a user and only speaks that user's latest generated reply", async (t) => {
  const { post } = await setup(t);
  const prev = process.env.GNANI_API_KEY;
  process.env.GNANI_API_KEY = "test-key";
  t.after(() => {
    if (prev === undefined) delete process.env.GNANI_API_KEY;
    else process.env.GNANI_API_KEY = prev;
  });
  await post("voice/speak", { id: "anything" }, undefined, 401);
  const { token } = await post("guest");
  const other = await post("guest");
  const { message } = await post(
    "chat",
    { text: "Find dosa", voice: true },
    token,
  );
  assert.ok(message.voiceId);
  await post("voice/speak", { id: message.voiceId }, other.token, 409);
  await post("chat", { text: "Find biryani" }, token);
  await post("voice/speak", { id: message.voiceId }, token, 409);
  await post("voice/transcribe", {}, token, 400);
});
test("Gnani SSE reconstructs MP3 chunks and rejects incomplete responses", async () => {
  const { readAudio } = await import("./voice.js");
  const chunk = 'event: chunk\ndata: {"audio":"YWJj"}\n\n';
  assert.equal(
    readAudio(chunk + chunk + "event: complete\ndata: {}\n\n").toString(),
    "abcabc",
  );
  assert.throws(() => readAudio(chunk));
});

test("keyed retries return one durable order and one learning event, including concurrent placement", async (t) => {
  const { post } = await setup(t);
  const { token } = await post("guest");
  await post("add_to_cart", { dish_id: "D0001" }, token);
  const { preview } = await post("preview_order", {}, token);
  const payload = {
    confirmation_id: preview.confirmation_id,
    idempotency_key: "request-one",
  };
  const [a, b] = await Promise.all([
    post("place_order", payload, token),
    post("place_order", payload, token),
  ]);
  assert.equal(a.result.order_id, b.result.order_id);
  assert.equal(b.orders.length, 1);
  assert.deepEqual(b.insights, []);
  await post("repeat", { order_id: a.result.order_id }, token);
  const second = (await post("preview_order", {}, token)).preview;
  await post(
    "place_order",
    { ...payload, confirmation_id: second.confirmation_id },
    token,
    400,
  );
  const next = await post(
    "place_order",
    { confirmation_id: second.confirmation_id },
    token,
  );
  assert.equal(next.insights[0].count, 2);
  const after = await post("learning", { enabled: false }, token);
  assert.deepEqual(after.insights, []);
  assert.equal(after.orders.length, 2);
});

test("temporary meal limits survive edits, swaps and new chats, with isolated plans and traces", async (t) => {
  const { post } = await setup(t);
  const { token } = await post("guest");
  const other = await post("guest");
  const input = {
    diners: [{ person_id: "me", diet: "veg", exclude: ["peanut"] }],
    max_total: 450,
    max_eta: 40,
  };
  const { planning } = await post("plan", input, token);
  const choice = { plan_id: planning.plans[0].plan_id };
  await post("apply_plan", choice, other.token, 400);
  const added = await post("apply_plan", choice, token);
  const { dish_id, person_id } = added.cart.items[0];
  await post("new_chat", {}, token);
  await post("update_cart", { person_id, dish_id, quantity: 99 }, token, 400);
  const preview = (await post("preview_order", {}, token)).preview;
  const { options } = await post("alternatives", { person_id, dish_id }, token);
  assert.ok(options.length);
  for (const option of options) {
    assert.ok(option.total <= 450 && option.eta <= 40);
    assert.equal(option.dish.veg_type, "veg");
    assert.ok(!option.dish.allergens.includes("peanut"));
  }
  const replaced = await post(
    "apply_plan",
    { plan_id: options[0].plan_id },
    token,
  );
  assert.equal(replaced.preview, null);
  await post(
    "place_order",
    { confirmation_id: preview.confirmation_id },
    token,
    400,
  );
  assert.ok(replaced.traces.some((x) => x.action === "update_cart" && !x.ok));
  const state = await post("state", {}, other.token);
  assert.equal(state.traces.length, 1);
  assert.equal(state.cart.items.length, 0);
});

test("closed restaurant recovery is proposed before any basket change", async (t) => {
  const { post } = await setup(t);
  const { restaurants } = await import("./commerce.js");
  const { token } = await post("guest");
  const { cart } = await post("add_to_cart", { dish_id: "D0001" }, token);
  const { preview } = await post("preview_order", {}, token);
  const restaurant = restaurants.find(
    (r) => r.id === cart.items[0].restaurant_id,
  );
  restaurant.is_open = false;
  t.after(() => {
    restaurant.is_open = true;
  });
  await post(
    "place_order",
    { confirmation_id: preview.confirmation_id },
    token,
    400,
  );
  const result = await post("recover", {}, token);
  assert.ok(result.cart.blocked);
  assert.equal(result.orders.length, 0);
  const applied = await post(
    "apply_plan",
    { plan_id: result.recovery.plan_id },
    token,
  );
  assert.notEqual(applied.cart.items[0].restaurant_id, restaurant.id);
  assert.equal(applied.preview, null);
});

test("authenticated stream reports current order only to the owner", async (t) => {
  const { post, base } = await setup(t);
  const { token } = await post("guest");
  const other = await post("guest");
  await post("add_to_cart", { dish_id: "D0001" }, token);
  const { preview } = await post("preview_order", {}, token);
  const { result } = await post(
    "place_order",
    { confirmation_id: preview.confirmation_id },
    token,
  );
  const url = base + "/api/events";
  assert.equal((await fetch(url)).status, 401);
  async function snapshot(token) {
    const res = await fetch(url, {
      headers: { authorization: "Bearer " + token },
      signal: AbortSignal.timeout(3500),
    });
    const reader = res.body.getReader();
    try {
      return JSON.parse(
        new TextDecoder().decode((await reader.read()).value).slice(6),
      );
    } finally {
      await reader.cancel();
    }
  }
  assert.deepEqual((await snapshot(other.token)).orders, []);
  const data = await snapshot(token);
  assert.equal(data.orders[0].order_id, result.order_id);
  assert.equal(data.orders[0].timeline[0].stage, "PLACED");
  assert.ok(!JSON.stringify(data).includes("address"));
});

test("weekly reminders respect IST, dismissal and midnight without placing orders", async () => {
  const { schedule, due } = await import("./operations.js");
  const s = { orders: [], profile: { budget: 310 } };
  schedule(s, { days: [1], time: "23:50", meal: "Dinner" });
  assert.equal(due(s, Date.parse("2026-01-05T18:19Z")), null);
  assert.equal(due(s, Date.parse("2026-01-05T18:45Z")).date, "2026-01-05");
  assert.equal(due(s, Date.parse("2026-01-05T20:00Z")), null);
  s.reminder.dismissed = "2026-01-05";
  assert.equal(due(s, Date.parse("2026-01-05T18:45Z")), null);
  assert.equal(s.orders.length, 0);
});

test("follow-up cards retain their selection and a new chat rejects stale references", async (t) => {
  const { post } = await setup(t);
  const { token, chatId } = await post("guest");
  const ask = async (text, id = chatId) =>
    (await post("chat", { text, chatId: id }, token)).message;
  const picks = await ask("Show me paneer under ₹300");
  const detail = await ask("How much is the second one?");
  assert.deepEqual(detail.items, [picks.items[1]]);
  const { id, suggestion_id } = detail.items[0];
  const add = { dish_id: id, suggestion_id };
  const { cart } = await post("add_to_cart", add, token);
  assert.equal(cart.items[0].id, id);
  const next = await post("new_chat", {}, token);
  assert.notEqual(next.chatId, chatId);
  assert.deepEqual(next.cart, cart);
  await post("chat", { text: "Add it", chatId }, token, 400);
  await post("add_to_cart", add, token, 400);
  assert.match((await ask("Add it", next.chatId)).reply, /Which dish/);
  assert.match(
    (await ask("Does it have dairy?", next.chatId)).reply,
    /Which dish/,
  );
});
