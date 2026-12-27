import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { z } from "zod";
const read = (name) =>
  JSON.parse(
    readFileSync(
      new URL("./twiggy_genie_v1/" + name + ".json", import.meta.url),
    ),
  );
export const restaurants = read("restaurants"),
  dishes = read("dishes");
const byRestaurant = new Map(restaurants.map((r) => [r.id, r]));
const byDish = new Map(dishes.map((d) => [d.id, d]));
export function cartRestaurantIds(s) {
  return new Set(
    (s.cart || [])
      .map((line) => byDish.get(line.dish_id)?.restaurant_id)
      .filter(Boolean),
  );
}
const centres = {
  Bengaluru: [12.972, 77.595],
  Delhi: [28.61, 77.21],
  Mumbai: [19.076, 72.878],
  Pune: [18.52, 73.857],
  Chennai: [13.083, 80.27],
  Hyderabad: [17.385, 78.487],
};
export const cities = Object.keys(centres);
export const allergens = [
  "peanut",
  "tree_nut",
  "dairy",
  "egg",
  "gluten",
  "soy",
  "shellfish",
];
const id = z.string().trim().min(1).max(100),
  diet = z.enum(["veg", "nonveg", "jain", "eggetarian"]);
export const person = z.object({
  name: id,
  diet,
  allergens: z.array(z.enum(allergens)),
  likes: z.string().max(250).default(""),
  notes: z.string().max(500).default(""),
});
export const profile = person.extend({
  order_optimization: z.boolean().default(true),
  city: z.enum(cities),
  budget: z.number().int().positive().max(1000000),
  address: z.string().max(250).default(""),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
export function check(ok, message) {
  if (!ok) throw new Error(message);
}
const money = z.number().nonnegative().optional(),
  who = id.optional();
const filters = {
  person_id: who,
  query: z.string().optional(),
  cuisine: z.string().optional(),
  veg: z.boolean().optional(),
  max_price: money,
  min_rating: money,
  max_eta: money,
  min_spice: money,
  max_spice: money,
  exclude: z.array(z.enum(allergens)).optional(),
  diet: diet.optional(),
};
export const schema = {
  search_restaurants: z.object(filters),
  get_menu: z.object({ ...filters, restaurant_id: id }),
  add_to_cart: z.object({
    dish_id: id,
    quantity: z.number().int().min(1).max(99).default(1),
    person_id: who,
  }),
  update_cart: z.object({
    dish_id: id,
    quantity: z.number().int().min(0).max(99),
    person_id: who,
  }),
  view_cart: z.object({}),
  preview_order: z.object({}),
  place_order: z.object({
    confirmation_id: id,
    idempotency_key: id.optional(),
    confirm_high_value: z.boolean().optional(),
    confirm_budget: z.boolean().optional(),
  }),
  track_order: z.object({ order_id: id }),
  cancel_order: z.object({ order_id: id }),
};
export function diner(s, key = "me") {
  const p = key === "me" ? s.profile : s.people.find((p) => p.id === key);
  check(p, "Unknown diner");
  return p;
}
function compatible(d, type) {
  return (
    !type ||
    type === "nonveg" ||
    (type === "jain"
      ? d.jain_friendly && d.veg_type === "veg"
      : type === "eggetarian"
        ? d.veg_type !== "nonveg"
        : d.veg_type === "veg")
  );
}
function fit(d, p, f = {}) {
  return (
    compatible(d, p.diet) &&
    compatible(d, f.diet) &&
    (!f.veg || d.veg_type === "veg") &&
    !d.allergens.some((a) => p.allergens.includes(a) || f.exclude?.includes(a))
  );
}
function decorate(s, d) {
  const r = byRestaurant.get(d.restaurant_id);
  const [lat, lng] = centres[s.profile.city];
  const km =
    111 *
    Math.hypot(
      r.lat - (s.profile.lat ?? lat),
      (r.lng - (s.profile.lng ?? lng)) * Math.cos((lat * Math.PI) / 180),
    );
  return { ...d, restaurant: r.name, eta: d.prep_minutes + Math.ceil(km * 3) };
}
export function search(s, f = {}) {
  const p = diner(s, f.person_id);
  const chat = s.chatLimits?.diners?.[f.person_id || "me"];
  return dishes
    .filter((d) => {
      const r = byRestaurant.get(d.restaurant_id);
      return (
        r.city === s.profile.city &&
        r.is_open &&
        (!f.restaurant_id || r.id === f.restaurant_id) &&
        r.rating >= (f.min_rating ?? 0) &&
        r.cuisine.toLowerCase().includes(f.cuisine?.toLowerCase() || "") &&
        d.price <= (f.max_price ?? Infinity) &&
        d.spice_level >= (f.min_spice ?? 0) &&
        d.spice_level <= (f.max_spice ?? 5) &&
        fit(d, p, chat) &&
        fit(d, p, f) &&
        (f.query || "")
          .toLowerCase()
          .split(/\s+/)
          .every((word) =>
            (d.name + " " + r.cuisine + " " + r.name)
              .toLowerCase()
              .includes(word),
          )
      );
    })
    .map((d) => decorate(s, d))
    .filter((d) => d.eta <= (f.max_eta ?? Infinity))
    .sort((a, b) => b.rating - a.rating || a.eta - b.eta);
}
// Intersect restrictions. A follow-up search cannot silently weaken an active meal.
export function combine(a = {}, b = {}) {
  const diners = { ...a.diners };
  const lower = (x, y) => (x == null ? y : y == null ? x : Math.min(x, y));
  const strictness = ["nonveg", "eggetarian", "veg", "jain"];
  for (const [id, next] of Object.entries(b.diners || {})) {
    const prev = diners[id] || {};
    diners[id] = {
      diet: strictness[
        Math.max(strictness.indexOf(prev.diet), strictness.indexOf(next.diet))
      ],
      exclude: [...new Set([...(prev.exclude || []), ...(next.exclude || [])])],
      max_spice: lower(prev.max_spice, next.max_spice),
    };
  }
  return {
    diners,
    max_total: lower(a.max_total, b.max_total),
    max_eta: lower(a.max_eta, b.max_eta),
  };
}
function validate(s, line) {
  const d = byDish.get(line.dish_id),
    r = d && byRestaurant.get(d.restaurant_id);
  check(
    r?.is_open && r.city === s.profile.city,
    "Restaurant unavailable in your city",
  );
  check(
    fit(d, diner(s, line.person_id), s.chatLimits?.diners?.[line.person_id]) &&
      fit(
        d,
        diner(s, line.person_id),
        s.constraints?.diners?.[line.person_id],
      ) &&
      d.spice_level <=
        (s.constraints?.diners?.[line.person_id]?.max_spice ?? 5),
    "Dish conflicts with this person’s diet or allergens",
  );
  return {
    ...decorate(s, d),
    ...line,
    for_name: diner(s, line.person_id).name,
  };
}
export function cart(s) {
  const items = s.cart.map((l) => validate(s, l));
  const total = items.reduce((n, i) => n + i.quantity * i.price, 0);
  const limits = s.constraints;
  check(
    total <= (limits?.max_total ?? Infinity),
    "This exceeds the meal limit of ₹" +
      limits?.max_total +
      ". Reduce the quantity or start a new basket.",
  );
  check(
    items.every((i) => i.eta <= (limits?.max_eta ?? Infinity)),
    "This exceeds your delivery time limit.",
  );
  return {
    items,
    total,
    eta: Math.max(0, ...items.map((i) => i.eta)),
    over_budget: total > s.profile.budget,
    high_value: total > 2000,
  };
}
export function status(o) {
  return o.cancelled
    ? "CANCELLED"
    : ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"][
        Math.min(4, Math.floor((Date.now() - o.created) / 30000))
      ];
}
export function run(s, tool, args = {}) {
  const f = schema[tool].parse(args);
  if (tool === "search_restaurants") {
    const results = search(s, f);
    const existing =
      s.profile.order_optimization !== false && cartRestaurantIds(s);
    const available = restaurants.filter((r) =>
      results.some((d) => d.restaurant_id === r.id),
    );
    // Explore has no relevance score. Keep catalogue order within each group.
    if (existing?.size)
      available.sort(
        (a, b) => Number(existing.has(b.id)) - Number(existing.has(a.id)),
      );
    return {
      restaurants: available.map(({ description, ...r }) => {
        const matches = results.filter((d) => d.restaurant_id === r.id);
        return {
          ...r,
          eta: Math.min(...matches.map((d) => d.eta)),
          from_price: Math.min(...matches.map((d) => d.price)),
        };
      }),
    };
  }
  if (tool === "get_menu") return { items: search(s, f) };
  if (tool === "view_cart") return cart(s);
  if (tool === "add_to_cart" || tool === "update_cart") {
    const line = { ...f, person_id: f.person_id || "me" };
    if (line.quantity) validate(s, line);
    const other = s.cart.filter(
      (i) => i.dish_id !== line.dish_id || i.person_id !== line.person_id,
    );
    if (tool === "add_to_cart")
      line.quantity += s.cart.find((i) => !other.includes(i))?.quantity || 0;
    check(line.quantity <= 99, "Maximum quantity is 99");
    const next = line.quantity ? [...other, line] : other;
    const constraints = !next.length
      ? undefined
      : tool === "add_to_cart" && s.pendingConstraints
        ? combine(s.constraints, s.pendingConstraints)
        : s.constraints;
    const result = cart({ ...s, cart: next, constraints });
    s.cart = next;
    s.constraints = constraints;
    delete s.preview;
    return result;
  }
  if (tool === "preview_order") {
    check(s.cart.length, "Your cart is empty");
    s.preview = {
      confirmation_id: randomUUID(),
      expires: Date.now() + 300000,
      ...cart(s),
      address: s.profile.address,
    };
    return s.preview;
  }
  if (tool === "place_order") {
    if (f.idempotency_key) {
      const receipt = s.receipts?.find((r) => r.key === f.idempotency_key);
      if (receipt) {
        check(
          receipt.confirmation_id === f.confirmation_id,
          "This retry key belongs to another preview",
        );
        return run(s, "track_order", { order_id: receipt.order_id });
      }
    }
    const p = s.preview,
      c = cart(s);
    check(
      p &&
        p.confirmation_id === f.confirmation_id &&
        p.expires > Date.now() &&
        p.address === s.profile.address &&
        p.total === c.total &&
        JSON.stringify(p.items) === JSON.stringify(c.items),
      "Please preview the current cart again",
    );
    check(!c.over_budget || f.confirm_budget, "Confirm the budget increase");
    check(
      !c.high_value || f.confirm_high_value,
      "Confirm again for orders above ₹2,000",
    );
    const o = {
      ...c,
      order_id: randomUUID(),
      checkout_id: f.confirmation_id,
      constraints: s.constraints,
      address: s.profile.address,
      created: Date.now(),
    };
    s.orders.unshift(o);
    if (f.idempotency_key)
      s.receipts = [
        {
          key: f.idempotency_key,
          confirmation_id: f.confirmation_id,
          order_id: o.order_id,
        },
        ...(s.receipts || []),
      ].slice(0, 100);
    s.cart = [];
    delete s.constraints;
    delete s.pendingConstraints;
    delete s.lastSuggestions;
    delete s.lastSearch;
    delete s.discussion;
    delete s.suggestionId;
    delete s.planning;
    delete s.preview;
    return { ...o, status: status(o) };
  }
  const o = s.orders.find((o) => o.order_id === f.order_id);
  check(o, "Unknown order");
  if (tool === "cancel_order") {
    check(
      ["PLACED", "ACCEPTED"].includes(status(o)),
      "Cancellation window closed",
    );
    o.cancelled = true;
    o.cancelledAt = Date.now();
  }
  return { ...o, status: status(o) };
}
