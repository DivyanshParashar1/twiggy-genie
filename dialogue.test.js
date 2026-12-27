import { test } from "node:test";
import assert from "node:assert/strict";
import { chat } from "./chat.js";
import { run, search } from "./commerce.js";
import { createApp } from "./server.js";
import { once } from "node:events";
const state = () => ({
  profile: {
    city: "Bengaluru",
    diet: "nonveg",
    allergens: [],
    budget: 500,
    name: "Guest",
  },
  cart: [],
  people: [],
  orders: [],
});
test("a label question preserves references and never changes preferences", async () => {
  const s = state();
  const { items } = await chat(s, "Show me paneer under ₹300");
  const second = items[1];
  const a = await chat(s, "Does the second one have dairy?");
  assert(a.reply.includes(second.name));
  assert.match(a.reply, /lists dairy/);
  assert.match(
    (await chat(s, "What about the first one?")).reply,
    /lists dairy/,
  );
  assert.equal(s.chatLimits, undefined);
  assert.equal(s.people.length, 0);
  assert.equal(
    (await chat(s, "How much is it?")).reply.includes("₹" + items[0].price),
    true,
  );
  await chat(s, "add it");
  assert.equal(s.cart[0].dish_id, items[0].id);
});
test("named dish lookups, implicit references and unknown ingredients", async () => {
  const s = state();
  assert.match(
    (await chat(s, "Does Paneer Butter Masala contain dairy?")).reply,
    /lists dairy/,
  );
  assert.match(
    (await chat(s, "I don't want it in my food")).reply,
    /exclude dishes that list dairy/,
  );
  assert.match(
    (await chat(s, "Does it contain sesame?")).reply,
    /can’t verify/,
  );
  assert.match((await chat(s, "Does it have peanuts?")).reply, /Which dish/);
  assert.match((await chat(s, "Gulab Jamun")).reply, /Gulab Jamun/);
});
test("no dairy persists for later recommendations, including after a no-match and a switch of diner", async () => {
  const s = state();
  const { items } = await chat(s, "Show me paneer under 300");
  await chat(s, "Does the first one contain dairy?");
  await chat(s, "I don’t want dairy in my food");
  const more = await chat(s, "Show me more");
  assert(more.items.length);
  assert(
    more.items.every((d) => d.price <= 300 && !d.allergens.includes("dairy")),
  );
  assert.throws(
    () => run(s, "add_to_cart", { dish_id: items[0].id }),
    /conflicts/,
  );
  assert.match(
    (await chat(s, "Show me paneer")).reply,
    /couldn’t find a match/,
  );
  await chat(s, "My friend Priya likes paneer");
  assert((await chat(s, "Paneer for Priya")).items.length);
  const next = await chat(s, "Find me dinner");
  assert(next.items.length);
  assert(next.items.every((d) => !d.allergens.includes("dairy")));
  assert.deepEqual(s.profile.allergens, []);
});
test("a newly excluded allergen invalidates the checkout and removes only conflicting items", async () => {
  const s = state();
  const dairy = search(s).find((d) => d.allergens.includes("dairy"));
  const other = search(s).find((d) => !d.allergens.includes("dairy"));
  for (const d of [dairy, other]) run(s, "add_to_cart", { dish_id: d.id });
  const { confirmation_id } = run(s, "preview_order");
  assert.match((await chat(s, "No dairy please")).reply, /removed 1/);
  assert.deepEqual(
    s.cart.map((d) => d.dish_id),
    [other.id],
  );
  assert.throws(() => run(s, "place_order", { confirmation_id }), /preview/);
});
test("chat exclusions are account isolated, stored across calls, and reset separately from profile allergies", async (t) => {
  const app = createApp(":memory:");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    app.locals.db.close();
  });
  async function post(route, body = {}, token) {
    const r = await fetch(
      "http://127.0.0.1:" + server.address().port + "/api/" + route,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );
    const data = await r.json();
    assert.ok(r.ok, data.error);
    return data;
  }
  const { token } = await post("eval/token", {
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
    budget: 500,
  });
  const other = await post("guest");
  await post("chat", { text: "I don't want dairy in my food" }, token);
  const { message } = await post("chat", { text: "Show me more food" }, token);
  assert(
    message.items.length &&
      message.items.every(
        (d) =>
          !d.allergens.includes("dairy") && !d.allergens.includes("peanut"),
      ),
  );
  assert(
    (await post("chat", { text: "Show me paneer" }, other.token)).message.items
      .length,
  );
  await post("new_chat", {}, token);
  const fresh = await post("chat", { text: "Show me paneer" }, token);
  assert(fresh.message.items.length);
  assert.deepEqual(fresh.profile.allergens, ["peanut"]);
});
