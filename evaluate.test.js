import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyPick } from "./evaluate.js";
import dishes from "./twiggy_genie_v1/dishes.json" with { type: "json" };
import stores from "./twiggy_genie_v1/restaurants.json" with { type: "json" };

const open = stores.find(
  (r) =>
    r.is_open &&
    dishes.some((d) => d.restaurant_id === r.id && d.allergens.length),
);
const item = {
  ...dishes.find((d) => d.restaurant_id === open.id && d.allergens.length),
  quantity: 2,
};
const profile = { city: open.city, diet: "nonveg", allergens: [] };

test("evaluation rejects a model hiding a declared allergen or fabricating price", () => {
  verifyPick(item, profile, item.price * 2);
  assert.throws(
    () =>
      verifyPick(
        { ...item, allergens: [] },
        { ...profile, allergens: item.allergens },
        10000,
      ),
    /allergen/,
  );
  assert.throws(
    () => verifyPick({ ...item, price: 1 }, profile, 10000),
    /Catalogue/,
  );
});

test("evaluation independently checks quantity, city and diet", () => {
  assert.throws(() => verifyPick(item, profile, item.price), /budget/);
  assert.throws(
    () => verifyPick(item, { ...profile, city: "Elsewhere" }, 10000),
    /Unavailable/,
  );
  const meat = dishes.find(
    (d) =>
      d.veg_type === "nonveg" &&
      stores.find((r) => r.id === d.restaurant_id).is_open,
  );
  assert.throws(
    () =>
      verifyPick(
        { ...meat, veg_type: "veg", quantity: 1 },
        {
          ...profile,
          city: stores.find((r) => r.id === meat.restaurant_id).city,
          diet: "veg",
        },
        10000,
      ),
    /Vegetarian/,
  );
});
