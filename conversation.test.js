import { test } from "node:test";
import assert from "node:assert/strict";
import { chat } from "./chat.js";
import { resetContext } from "./operations.js";

test("discussion remembers a recommended option without giving the model cart authority", async (t) => {
  const keys = ["OPENROUTER_API_KEY", "LLM_DISABLED"];
  const old = keys.map((k) => process.env[k]);
  t.after(() =>
    keys.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    }),
  );
  process.env.OPENROUTER_API_KEY = "test";
  process.env.LLM_DISABLED = "0";
  const s = {
    profile: { city: "Bengaluru", budget: 500, diet: "nonveg", allergens: [] },
    cart: [],
    orders: [],
    people: [],
  };
  const calls = [];
  let pick = 2;
  t.mock.method(globalThis, "fetch", async (_, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const content = JSON.stringify({
      reply: "I would pick " + s.lastSuggestions[1].name + ".",
      pick,
    });
    return Response.json({
      choices: [{ message: { content } }],
      message: { content },
      usage: { cost: 0 },
    });
  });
  await chat(s, "I don’t want dairy in my food");
  const { items } = await chat(s, "Find dinner under ₹300");
  assert.ok(items.length >= 2);
  const first = await chat(s, "Which would you pick?");
  assert.equal(first.usage.task, "conversation");
  assert.deepEqual(first.items, [items[1]]);
  assert.equal(s.focusDish, items[1].id);
  assert.equal(s.cart.length, 0);
  await chat(s, "Why that one?");
  assert.ok(JSON.stringify(calls[1].messages).includes(first.reply));
  assert.ok(JSON.stringify(calls[1].messages).includes("dairy"));
  await chat(s, "Add it");
  assert.equal(s.cart[0].dish_id, items[1].id);
  assert.equal(calls.length, 2);
  pick = 9;
  const invalid = await chat(s, "Which would you pick?");
  assert.equal(invalid.usage.fallback, true);
  assert.deepEqual(invalid.items, items);
  resetContext(s);
  assert.equal(s.discussion, undefined);
});

test("hosted overrides cannot silently select an unapproved model", async (t) => {
  const disabled = process.env.LLM_DISABLED;
  process.env.LLM_DISABLED = "0";
  t.after(() => {
    if (disabled === undefined) delete process.env.LLM_DISABLED;
    else process.env.LLM_DISABLED = disabled;
  });
  if (process.env.LLM_PROVIDER === "ollama")
    return t.skip("Local model routing");
  const request = t.mock.method(globalThis, "fetch", async () => {
    throw Error("Unexpected call");
  });
  const { infer } = await import("./models.js");
  const { usage, data } = await infer("search", "dosa", "other/provider");
  assert.equal(request.mock.callCount(), 0);
  assert.equal(usage.fallback, true);
  assert.equal(data, null);
});
