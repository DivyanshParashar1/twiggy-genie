import { test } from "node:test";
import assert from "node:assert/strict";
import { chat } from "./chat.js";
import { insights, learn, normalizeRequest } from "./intelligence.js";

const state = () => ({
  people: [],
  cart: [],
  orders: [],
  profile: {
    diet: "nonveg",
    name: "Sameer",
    city: "Bengaluru",
    budget: 500,
    allergens: [],
  },
});

test("Hinglish and Devanagari requests keep prices, timing, dietary requirements and exclusions", async () => {
  for (const text of [
    "Bhai ₹300 ke andar spicy veg bina peanuts 30 minutes",
    "तीन सौ रुपये के अंदर तीखा शाकाहारी खाना, मूंगफली नहीं, ३० मिनट",
  ]) {
    const s = state();
    const res = await chat(s, text);
    assert.ok(res.items?.length);
    assert.match(res.reply, /Cross-contact|संपर्क/);
    assert.equal(s.pendingConstraints.max_total, 300);
    assert.equal(s.pendingConstraints.max_eta, 30);
    assert.equal(s.pendingConstraints.diners.me.diet, "veg");
    assert.deepEqual(s.pendingConstraints.diners.me.exclude, ["peanut"]);
    for (const d of res.items) {
      assert.ok(
        d.price <= 300 &&
          d.spice_level >= 4 &&
          d.veg_type === "veg" &&
          d.eta <= 30 &&
          !d.allergens.includes("peanut"),
      );
      assert.ok(d.reasons.some((reason) => reason.includes("peanut")));
    }
    const added = await chat(s, "पहला जोड़ दो");
    assert.match(added.reply, /कार्ट/);
    assert.equal(s.cart[0].dish_id, res.items[0].id);
    assert.equal(s.constraints.max_total, 300);
  }
  assert.equal(normalizeRequest("Mummy ke liye dosa"), "for Mummy dosa");
  assert.equal(normalizeRequest("get dosa for Priya"), "get dosa for Priya");
});

test("reject unsupported ingredients instead of proposing a dish", async () => {
  const s = state();
  const result = await chat(s, "bina pyaaz aur lehsun ka khana");
  assert.match(result.reply, /verify/);
  assert.equal(result.items, undefined);
});

test("cheaper follow-ups keep the named diner and restrictions, and disclose actual savings", async () => {
  const s = state();
  s.profile.city = "Mumbai";
  await chat(s, "My friend Priya is vegetarian");
  const first = await chat(s, "dinner for Priya under 400 without dairy");
  const next = await chat(s, "make it cheaper");
  assert.ok(next.items?.length);
  for (const item of next.items) {
    assert.equal(item.person_id, s.people[0].id);
    assert.equal(item.veg_type, "veg");
    assert.ok(!item.allergens.includes("dairy"));
    assert.ok(item.price < first.items[0].price);
    assert.ok(
      item.reasons.includes(
        "Saves ₹" + (first.items[0].price - item.price) + " vs the first pick",
      ),
    );
  }
  assert.equal(s.pendingConstraints.max_total, 400);
});

test("dish search ignores restaurant names and does not mistake cuisine for dish", async () => {
  const s = state();
  s.profile.budget = 1000;
  const r = await chat(s, "show me dosa");
  assert.ok(r.items.length && r.items.every((i) => /Dosa/.test(i.name)));
  s.profile.city = "Mumbai";
  const q = await chat(s, "chicken biryani for two");
  assert.ok(
    q.items.length &&
      q.items.every((i) => /Chicken Biryani/.test(i.name) && i.quantity === 2),
  );
});

test("learn distinct orders, deduplicate retries, exclude cancellations, expire and honor opt-out", async () => {
  const s = state();
  for (let i = 0; i < 3; i++) {
    const order = {
      order_id: String(i),
      created: Date.now() - (i === 2 ? 91 : 1) * 86400000,
      items: [{ person_id: "me", name: "Masala Dosa (Special)", quantity: 10 }],
    };
    s.orders.push(order);
    learn(s, order);
    learn(s, order);
    if (!i) assert.deepEqual(insights(s), []);
  }
  const [entry] = insights(s);
  assert.equal(entry.count, 2);
  assert.equal(entry.dish, "Masala Dosa");
  assert.ok(entry.confidence > 0 && entry.confidence < 1);
  const ordinary = await chat(s, "Show me dosa");
  assert.ok(ordinary.items.every((d) => !d.reasons.includes(entry.label)));
  const usual = await chat(s, "my usual breakfast");
  assert.ok(
    usual.items.every(
      (d) =>
        d.name.startsWith("Masala Dosa") && d.reasons.includes(entry.label),
    ),
  );
  s.profile.diet = "jain";
  const filtered = await chat(s, "my usual");
  assert.ok((filtered.items || []).every((d) => d.jain_friendly));
  s.orders[0].cancelled = true;
  assert.deepEqual(insights(s), []);
  s.orders[0].cancelled = false;
  s.learning = false;
  assert.deepEqual(insights(s), []);
  delete s.learned;
  learn(s, s.orders[0]);
  assert.equal(s.learned, undefined);
});

test("a supported exclusion cannot mask an unsupported ingredient or leave a stale suggestion", async () => {
  const s = state();
  const prev = await chat(s, "show me dosa");
  assert.ok(prev.items.length);
  const res = await chat(s, "dosa without peanuts and sesame");
  assert.match(res.reply, /verify/);
  const change = await chat(s, "add the first one");
  assert.match(change.reply, /Which dish/);
  assert.equal(s.cart.length, 0);
});

test("a meal request with an exclusion still produces compatible recommendations", async () => {
  const s = state();
  s.profile.city = "Delhi";
  const result = await chat(s, "jain food, gluten free");
  assert.ok(result.items?.length);
  assert.ok(result.items.every(d => d.jain_friendly && d.veg_type === "veg" && !d.allergens.includes("gluten")));
});
