import { randomUUID } from "node:crypto";
import { z } from "zod";
import { cart, run, check, status, search, dishes } from "./commerce.js";
import { learn, insights } from "./intelligence.js";
import { plan } from "./planner.js";

export function resetContext(s) {
  for (const key of [
    "preview",
    "lastSuggestions",
    "pendingConstraints",
    "lastSearch",
    "discussion",
    "focusDish",
    "pendingFact",
    "factTopic",
    "suggestionId",
    "planning",
    "spoken",
  ])
    delete s[key];
}
export function execute(s, action, args) {
  const count = s.orders.length;
  const result = run(s, action, args);
  if (s.orders.length > count) learn(s, result);
  if (["add_to_cart", "update_cart"].includes(action)) delete s.planning;
  return result;
}
export function prepare(s, input) {
  const result = plan(s, input);
  for (const p of result.plans) p.plan_id = randomUUID();
  result.expires = Date.now() + 300000;
  s.planning = result;
  return result;
}
const line = ({ dish_id, person_id, quantity }) => ({
  dish_id,
  person_id,
  quantity,
});
function replace(s, items, constraints) {
  const next = items.map(line);
  const checked = cart({ ...s, cart: next, constraints });
  resetContext(s);
  s.cart = next;
  s.constraints = constraints;
  return checked;
}
export function applyPlan(s, id) {
  const selected = s.planning?.plans.find((p) => p.plan_id === id);
  check(
    selected && s.planning.expires > Date.now(),
    "This plan expired. Generate fresh options.",
  );
  const checked = replace(s, selected.items, selected.constraints);
  check(
    checked.total === selected.total && checked.eta === selected.eta,
    "The menu changed. Plan again.",
  );
}
export function repeat(s, id) {
  const order = s.orders.find((o) => o.order_id === id);
  check(order, "Unknown order");
  replace(s, order.items, order.constraints);
}
// Preserve viable lines. Rebuild failed ones from the current catalogue, then
// validate the entire proposal before offering it for explicit replacement.
export function recover(s) {
  check(s.cart.length, "Your cart is empty.");
  const limits = s.constraints || {};
  const replacements = [];
  const next = [];
  for (const item of s.cart) {
    let add = item;
    try {
      cart({ ...s, cart: [item] });
    } catch {
      const { person_id, quantity } = item;
      const old = dishes.find((d) => d.id === item.dish_id);
      const options = search(s, {
        ...limits.diners?.[person_id],
        person_id,
        max_eta: limits.max_eta,
      });
      const pick = options.sort(
        (a, b) => a.price - b.price || b.rating - a.rating,
      )[0];
      check(
        pick,
        "No compatible replacement. Review this meal in the planner.",
      );
      replacements.push({
        from: old?.name || item.dish_id,
        to: pick.name,
        quantity,
        restaurant: pick.restaurant,
      });
      add = { person_id, quantity, dish_id: pick.id };
    }
    const existing = next.find(
      (l) => l.dish_id === add.dish_id && l.person_id === add.person_id,
    );
    if (existing) {
      check(
        existing.quantity + add.quantity <= 99,
        "Review portions in the planner.",
      );
      existing.quantity += add.quantity;
    } else next.push({ ...add });
  }
  check(
    replacements.length,
    "Review the total and adjust your basket in the planner.",
  );
  const checked = cart({ ...s, cart: next });
  const proposal = {
    plan_id: randomUUID(),
    items: next,
    constraints: limits,
    total: checked.total,
    eta: checked.eta,
    replacements,
  };
  s.planning = { plans: [proposal], expires: Date.now() + 300000 };
  return proposal;
}
export function alternatives(s, body) {
  const current = cart(s);
  const target = current.items.find(
    (i) => i.person_id === body.person_id && i.id === body.dish_id,
  );
  check(target, "Select a current cart item.");
  const { person_id, quantity } = target;
  const limits = s.constraints || {};
  const choices = search(s, {
    person_id,
    ...limits.diners?.[person_id],
    max_eta: limits.max_eta,
  }).filter(
    (d) =>
      !s.cart.some((l) => l.person_id === person_id && l.dish_id === d.id) &&
      current.total + (d.price - target.price) * quantity <=
        (limits.max_total ?? Infinity),
  );
  const best = (score) =>
    choices.reduce((a, b) => (!a || score(b) > score(a) ? b : a), null);
  const matches = new Map();
  for (const [label, d] of [
    ["Cheapest", best((d) => -d.price)],
    ["Fastest", best((d) => -d.eta)],
    [
      "Similar",
      best(
        (d) =>
          d.rating +
          (d.restaurant_id === target.restaurant_id ? 2 : 0) -
          Math.abs(d.spice_level - target.spice_level),
      ),
    ],
  ]) {
    if (!d || matches.has(d.id)) continue;
    const next = s.cart.map((l) =>
      l.dish_id === target.id && l.person_id === person_id
        ? { ...l, dish_id: d.id }
        : l,
    );
    const checked = cart({ ...s, cart: next });
    matches.set(d.id, {
      label,
      plan_id: randomUUID(),
      items: next,
      constraints: limits,
      total: checked.total,
      eta: checked.eta,
      dish: d,
      saving: current.total - checked.total,
    });
  }
  s.planning = { plans: [...matches.values()], expires: Date.now() + 300000 };
  return s.planning.plans;
}

const reminder = z.object({
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  meal: z.enum(["Breakfast", "Lunch", "Dinner"]),
});
export function schedule(s, body) {
  if (body.disable === true) delete s.reminder;
  else s.reminder = reminder.parse(body);
}
export function due(s, now = Date.now()) {
  const r = s.reminder;
  if (!r) return null;
  const local = new Date(now + 330 * 60000);
  const [h, m] = r.time.split(":").map(Number);
  let elapsed = (local.getUTCHours() - h) * 60 + local.getUTCMinutes() - m;
  if (elapsed < 0) {
    elapsed += 1440;
    local.setUTCDate(local.getUTCDate() - 1);
  }
  const date = local.toISOString().slice(0, 10);
  if (
    !r.days.includes(local.getUTCDay()) ||
    elapsed < 0 ||
    elapsed >= 90 ||
    date === r.dismissed
  )
    return null;
  const favourite = insights(s).find((x) => x.person_id === "me");
  return {
    date,
    meal: r.meal,
    dish: favourite?.dish,
    budget: s.profile.budget,
  };
}
const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
export function tracking(o) {
  const state = status(o);
  const end = o.cancelledAt ?? (o.cancelled ? o.created : Date.now());
  const timeline = stages
    .map((stage, i) => ({ stage, at: o.created + i * 30000 }))
    .filter((e) => e.at <= end);
  if (o.cancelled) timeline.push({ stage: "CANCELLED", at: o.cancelledAt });
  return {
    order_id: o.order_id,
    status: state,
    timeline,
    arrives: o.created + 120000,
    canCancel: ["PLACED", "ACCEPTED"].includes(state),
  };
}

// Stream only account-scoped status deltas. Recheck the bearer on every tick,
// including heartbeats, so logout also terminates open subscriptions.
export function subscribe(req, res, getUser) {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "private, no-cache, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  let previous,
    beats = 0;
  function push() {
    try {
      const user = getUser(req);
      if (!user) return res.end();
      const s = JSON.parse(user.data);
      const data = JSON.stringify({
        orders: s.orders.slice(0, 30).map(tracking),
        due: due(s),
      });
      if (data !== previous) {
        res.write("data: " + data + "\n\n");
        previous = data;
      } else if (++beats % 5 === 0) res.write(": heartbeat\n\n");
    } catch {
      res.end();
    }
  }
  const timer = setInterval(push, 3000);
  res.on("close", () => clearInterval(timer));
  push();
}
