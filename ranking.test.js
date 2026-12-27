import { test } from "node:test";
import assert from "node:assert/strict";
import { chat } from "./chat.js";
import { run } from "./commerce.js";

function state(...ids) {
  const s = {
    profile: {
      name: "Dev",
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 2000,
    },
    people: [],
    cart: [],
    orders: [],
  };
  for (const dish_id of ids) run(s, "add_to_cart", { dish_id });
  return s;
}

test("cart preference is live, defaults on and keeps the displaced brownie as a comparison", async () => {
  const s = state();
  const suggest = () => chat(s, "suggest chocolate brownie");
  const original = await suggest();
  assert.equal(original.items.length, 1);
  run(s, "add_to_cart", { dish_id: "D0169" });
  const { items, reply } = await suggest();
  assert.deepEqual(
    items.map((d) => d.id),
    ["D0170", original.items[0].id],
  );
  assert.match(reply, /Dosa Junction 7/);
  assert.match(items[0].reasons[0], /already in your cart/);
  assert.ok(!items[1].reasons.some((r) => r.includes("already in your cart")));
  s.profile.order_optimization = false;
  const off = await suggest();
  assert.deepEqual(
    off.items.map((d) => d.id),
    [original.items[0].id],
  );
  assert.doesNotMatch(off.reply, /already in your cart/);
  s.profile.order_optimization = true;
  assert.equal((await suggest()).items[0].id, items[0].id);
  run(s, "update_cart", { dish_id: "D0169", quantity: 0 });
  assert.deepEqual((await suggest()).items, original.items);
});

test("a shared cart boosts each restaurant once and leaves unrelated matches available", async () => {
  const s = state("D0169", "D0007");
  assert.equal((await chat(s, "brownie")).items[0].restaurant_id, "R007");
  const dosa = await chat(s, "dosa");
  assert.deepEqual(
    dosa.items.map((d) => d.restaurant_id),
    ["R001", "R085"],
  );
  run(s, "add_to_cart", { dish_id: "D0007", quantity: 2 });
  assert.equal((await chat(s, "mysore dosa")).items[0].restaurant_id, "R085");
});

test("explicit sorts, restaurant requests, price, ETA and allergens take precedence", async () => {
  for (const q of [
    "cheapest dosa",
    "fastest dosa",
    "dosa from Sweet Corner 85",
    "dosa from any restaurant",
    "dosa under ₹560",
    "dosa in 25 minutes",
    "dosa from any restaurant in 25 minutes",
  ]) {
    const s = state("D0007");
    const result = await chat(s, q);
    assert.equal(result.items[0].restaurant_id, "R085", q);
    s.profile.order_optimization = false;
    assert.deepEqual((await chat(s, q)).items, result.items, q);
  }
  const s = state("D0007");
  s.profile.allergens = ["peanut"];
  const rice = await chat(s, "rice");
  assert.ok(rice.items.length);
  assert.ok(rice.items.every((d) => !d.allergens.includes("peanut")));
  s.profile.order_optimization = false;
  const same = await chat(s, "dosa from the same restaurant");
  assert.ok(same.items.length);
  assert.ok(same.items.every((d) => d.restaurant_id === "R001"));
  assert.deepEqual(
    (await chat(s, "dosa from the same restaurant in 25 minutes")).items,
    [],
  );
  assert.deepEqual(
    (await chat(s, "brownie from the same restaurant")).items,
    [],
  );
});

test("Explore groups cart restaurants first without filtering other matches", () => {
  const s = state("D0169");
  const ids = () => run(s, "search_restaurants").restaurants.map((r) => r.id);
  const optimized = ids();
  s.profile.order_optimization = false;
  const normal = ids();
  assert.notEqual(normal[0], "R007");
  assert.deepEqual(optimized, [
    "R007",
    ...normal.filter((id) => id !== "R007"),
  ]);
});

test("price and speed requests give no cart bonus even when the cart restaurant wins", async () => {
  for (const q of ["cheapest dosa", "fastest dosa"]) {
    const s = state("D2118");
    const result = await chat(s, q);
    assert.equal(result.items[0].restaurant_id, "R085");
    assert.doesNotMatch(result.reply, /already in your cart/);
    s.profile.order_optimization = false;
    assert.deepEqual((await chat(s, q)).items, result.items);
  }
});
