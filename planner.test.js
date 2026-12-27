import { test } from "node:test";
import assert from "node:assert/strict";
import { groupRequest, plan } from "./planner.js";
import { dishes, restaurants, search } from "./commerce.js";
const session = () => ({
  profile: {
    name: "Guest",
    city: "Bengaluru",
    budget: 500,
    diet: "veg",
    allergens: ["dairy"],
  },
  people: ["Priya", "Rahul", "Mom", "Dad"].map((name) => ({
    name,
    id: name,
    diet: "nonveg",
    allergens: [],
  })),
  orders: [],
  cart: [],
});
test("planner recognizes group preferences, applies constraints and leaves the account untouched", () => {
  const s = session(),
    before = structuredClone(s);
  const input = groupRequest(
    s,
    "Order dinner for five people. Priya is Jain, Rahul loves chicken, Mom avoids peanuts, Dad prefers less spicy food and I want paneer. Keep everything under ₹1,500 and deliver within 40 minutes.",
  );
  const r = plan(s, input);
  assert.equal(input.max_total, 1500);
  assert.equal(input.max_eta, 40);
  assert.deepEqual(s, before);
  assert.ok(r.plans.length);
  for (const p of r.plans) {
    assert.equal(p.items.length, 5);
    assert.ok(p.total <= 1500 && p.eta <= 40);
    for (const item of p.items) {
      const d = dishes.find((d) => d.id === item.dish_id);
      assert.ok(!d.allergens.includes("peanut"));
      if (item.person_id === "Priya")
        assert.ok(d.jain_friendly && d.veg_type === "veg");
      if (item.person_id === "Dad") assert.ok(d.spice_level <= 2);
      if (item.person_id === "me")
        assert.ok(d.veg_type === "veg" && !d.allergens.includes("dairy"));
      assert.ok(item.reasons.length);
    }
  }
});
test("optimization matches exhaustive enumeration under a shared budget", () => {
  const s = session();
  const diners = [
    { person_id: "me", quantity: 2 },
    { person_id: "Priya", quantity: 1 },
  ];
  const sweet = new Set(
    restaurants.filter((r) => r.cuisine === "Desserts").map((r) => r.id),
  );
  const [a, b] = diners.map((spec) =>
    search(s, spec).filter((d) => !sweet.has(d.restaurant_id)),
  );
  let cheapest = Infinity,
    fastest = Infinity,
    score = -Infinity;
  for (const x of a)
    for (const y of b) {
      if (x.price * 2 + y.price > 450) continue;
      cheapest = Math.min(cheapest, x.price * 2 + y.price);
      fastest = Math.min(fastest, Math.max(x.eta, y.eta));
      score = Math.max(score, Math.round(100 * (x.rating + y.rating)));
    }
  const { plans } = plan(s, { diners, max_total: 450 });
  assert.equal(
    plans.find((p) => p.label.includes("Lowest price")).total,
    cheapest,
  );
  assert.equal(
    plans.find((p) => p.label.includes("Fastest delivery")).eta,
    fastest,
  );
  assert.equal(
    plans[0].items.reduce(
      (t, i) =>
        t + Math.round(100 * dishes.find((d) => d.id === i.dish_id).rating),
      0,
    ),
    score,
  );
});
test("fewest restaurants minimizes stops, then maximizes match within budget", () => {
  const s = session();
  const diners = [
    { person_id: "me", quantity: 2, likes: "chinese" },
    { person_id: "Priya", quantity: 1, likes: "chicken" },
  ];
  const input = { diners, max_total: 800 };
  const menus = new Map(restaurants.map((r) => [r.id, r.cuisine]));
  const [a, b] = diners.map((spec) =>
    search(s, spec).filter((d) => menus.get(d.restaurant_id) !== "Desserts"),
  );
  const score = (d, like) =>
    Math.round(d.rating * 100) +
    (like.test(d.name + " " + menus.get(d.restaurant_id)) ? 300 : 0);
  let best = -Infinity;
  for (const x of a)
    for (const y of b) {
      if (
        x.restaurant_id !== y.restaurant_id ||
        2 * x.price + y.price > input.max_total
      )
        continue;
      best = Math.max(
        best,
        score(x, /\bchinese\b/i) + score(y, /\bchicken\b/i),
      );
    }
  const { plans } = plan(s, input);
  const compact = plans.find((p) => p.label.includes("Fewest restaurants"));
  assert.equal(plans[0].restaurant_count, 2);
  assert.equal(compact.restaurant_count, 1);
  const [x, y] = compact.items.map((i) =>
    dishes.find((d) => d.id === i.dish_id),
  );
  assert.equal(x.restaurant_id, y.restaurant_id);
  assert.equal(score(x, /\bchinese\b/i) + score(y, /\bchicken\b/i), best);
  assert.ok(compact.total <= input.max_total);

  s.profile.order_optimization = false;
  const off = plan(s, input);
  assert.ok(off.plans.every((p) => !p.label.includes("Fewest restaurants")));
  assert.deepEqual(off.plans[0], plans[0]);
});
test("planner refuses partial meals, stale diners, invalid values and unclear restrictions", () => {
  const s = session();
  for (const t of [
    "Dinner for me and Chu",
    "Order for five people",
    "Dinner for Priya and me without onion",
    "Meal for me and Priya, allergic to kiwi",
  ]) {
    assert.equal(plan(s, groupRequest(s, t)).plans.length, 0);
  }
  for (const t of [
    "make it two",
    "get me a light jain lunch",
    "Find lunch for Priya",
  ])
    assert.equal(groupRequest(s, t), null);
  const diners = [{ person_id: "me" }];
  assert.match(plan(s, { diners, max_total: 1 }).reply, /cheapest/);
  assert.equal(plan(s, { diners, max_eta: 1 }).plans.length, 0);
  assert.throws(() => plan(s, { diners: [...diners, ...diners] }), /once/);
  assert.throws(
    () => plan(s, { diners: [{ person_id: "unknown" }] }),
    /Unknown/,
  );
  assert.throws(() => plan(s, { diners: [{ person_id: "me", quantity: 0 }] }));
});
test("meal and dessert selection respects a fresh budget and new restrictions", () => {
  const s = session();
  s.constraints = { max_total: 1 };
  const r = plan(s, groupRequest(s, "Plan a meal with dessert under ₹500"));
  assert.ok(r.plans.length);
  assert.ok(r.plans.every((p) => p.total <= 500 && p.items.length === 2));
  assert.equal(
    r.plans.find((p) => p.label.includes("Fewest restaurants"))
      .restaurant_count,
    2,
  );
  assert.equal(
    new Set(r.plans.map((p) => p.items.map((i) => i.dish_id).join())).size,
    r.plans.length,
  );
  assert.equal(s.constraints.max_total, 1);
});

test("party menus cover every guest, respect shared limits and leave the cart alone", () => {
  const s = session();
  s.profile.allergens = ["peanut"];
  const before = structuredClone(s);
  for (const guests of [2, 11, 99]) {
    const input = {
      mode: "party",
      guests,
      max_total: guests * 550,
      likes: "Chinese, unavailable",
      exclude: ["egg"],
      max_spice: 4,
      dessert: true,
    };
    const [menu] = plan(s, input).plans;
    assert.ok(menu.total <= input.max_total);
    assert.deepEqual(menu.unmatched, ["unavailable"]);
    for (const course of ["Savoury", "Dessert"]) {
      assert.equal(
        menu.items
          .filter((i) => i.course === course)
          .reduce((n, i) => n + i.quantity, 0),
        guests,
      );
    }
    for (const item of menu.items) {
      const d = dishes.find((d) => d.id === item.dish_id);
      assert.equal(d.veg_type, "veg");
      assert.ok(d.spice_level <= 4);
      assert.ok(!d.allergens.some((a) => ["peanut", "egg"].includes(a)));
    }
  }
  assert.deepEqual(s, before);
});
test("party mode reports the exact minimum and rejects invalid headcounts", () => {
  const s = session();
  const input = { mode: "party", guests: 15, max_total: 1 };
  const result = plan(s, input);
  assert.deepEqual(result.plans, []);
  const floor = Number(result.reply.match(/lowest total is ₹(\d+)/)[1]);
  assert.equal(plan(s, { ...input, max_total: floor }).plans[0].total, floor);
  for (const guests of [0, 1, 1.5, 100])
    assert.throws(() => plan(s, { ...input, guests }));
});
