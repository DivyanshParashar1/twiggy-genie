import { dishName, insights } from "./intelligence.js";
import { z } from "zod";
import {
  allergens,
  cart,
  diner,
  person,
  restaurants,
  search,
} from "./commerce.js";

// Typed messages for the deterministic planning agents. No model or tool
// response is allowed to supply a price, an availability flag or a dish ID.
const guest = z
  .object({
    person_id: z.string().min(1).max(100),
    quantity: z.number().int().min(1).max(20).default(1),
    likes: z.string().trim().max(250).optional(),
    diet: person.shape.diet.optional(),
    exclude: z.array(z.enum(allergens)).max(allergens.length).default([]),
    max_spice: z.number().int().min(1).max(5).optional(),
  })
  .strict();
const request = z
  .object({
    diners: z.array(guest).min(1).max(12),
    max_total: z.number().int().min(1).max(1000000).optional(),
    max_eta: z.number().int().min(1).max(1440).optional(),
    dessert: z.boolean().default(false),
  })
  .strict();
const cuisine = new Map(restaurants.map((r) => [r.id, r.cuisine]));
const words = (t) => [
  ...new Set(
    (t?.toLowerCase().match(/[a-z]+/g) || []).filter(
      (w) =>
        ![
          "and",
          "for",
          "the",
          "food",
          "likes",
          "loves",
          "want",
          "prefers",
          "with",
          "is",
        ].includes(w),
    ),
  ),
];
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

function discover(s, spec, deadline, memory) {
  const p = diner(s, spec.person_id);
  const likes = words(spec.likes || p.likes);
  const exclusions = [...new Set([...p.allergens, ...spec.exclude])];
  return search(s, { ...spec, max_eta: deadline }).map((d) => {
    const menu = cuisine.get(d.restaurant_id);
    const tags = words(d.name + " " + menu);
    const matched = likes.filter((w) => tags.includes(w));
    const favourite = memory.find(
      (m) => m.person_id === spec.person_id && m.dish === dishName(d.name),
    );
    const quantity = spec.quantity;
    const reasons = [
      ...(favourite ? ["Ordered " + favourite.count + " times"] : []),
      ...(matched.length ? ["Matches " + matched.join(", ")] : []),
      ...(p.diet !== "nonveg" ? ["Saved diet · " + p.diet] : []),
      ...(spec.diet && spec.diet !== p.diet
        ? ["Meal diet · " + spec.diet]
        : []),
      ...(exclusions.length
        ? ["Not listed · " + exclusions.join(", ").replaceAll("_", " ")]
        : []),
      "Spice " + d.spice_level + "/5",
      d.rating + " ★",
    ];
    return {
      item: {
        dish_id: d.id,
        person_id: spec.person_id,
        quantity,
        name: d.name,
        for_name: p.name,
        restaurant_id: d.restaurant_id,
        restaurant: d.restaurant,
        price: d.price,
        eta: d.eta,
        reasons,
      },
      matched,
      cost: d.price * quantity,
      sweet: menu === "Desserts",
      score:
        Math.round(d.rating * 100) +
        300 * matched.length +
        Math.round(60 * (favourite?.confidence || 0)),
    };
  });
}

// Exact multiple-choice knapsack. At a given stage, a cheaper partial meal
// with equal or better score dominates a more expensive one for every suffix.
function frontier(list) {
  let best = -Infinity;
  return list
    .sort((a, b) => a.cost - b.cost || b.score - a.score)
    .filter((x) => {
      if (x.score <= best) return false;
      best = x.score;
      return true;
    });
}
function bestMatch(groups, budget) {
  let states = [{ cost: 0, score: 0, items: [] }];
  for (const group of groups) {
    const choices = frontier([...group]);
    const atCost = new Map();
    for (const state of states)
      for (const choice of choices) {
        const cost = state.cost + choice.cost;
        if (cost > budget) break;
        const score = state.score + choice.score;
        if (score > (atCost.get(cost)?.score ?? -Infinity)) {
          atCost.set(cost, {
            cost,
            score,
            items: [...state.items, choice.item],
          });
        }
      }
    states = frontier([...atCost.values()]);
  }
  return states.at(-1);
}
const restaurantCount = (items) =>
  new Set(items.map((item) => item.restaurant_id)).size;

// Plans replace the basket. Search restaurant sets in increasing size, using
// each group's cheapest eligible dish to rule out sets before scoring meals.
function fewestRestaurants(groups, budget, best) {
  const limit = restaurantCount(best.items);
  if (limit === 1) return best.items;
  const menus = groups.map((group) => {
    const byId = Map.groupBy(group, (c) => c.item.restaurant_id);
    for (const [id, choices] of byId) byId.set(id, frontier(choices));
    return byId;
  });
  const ids = [...new Set(menus.flatMap((menu) => [...menu.keys()]))];
  const selected = [];
  let winner;
  function visit(start, remaining) {
    if (remaining) {
      for (let i = start; i <= ids.length - remaining; i++) {
        selected.push(ids[i]);
        visit(i + 1, remaining - 1);
        selected.pop();
      }
      return;
    }
    let floor = 0;
    for (const menu of menus) {
      let min = Infinity;
      for (const id of selected)
        min = Math.min(min, menu.get(id)?.[0].cost ?? Infinity);
      floor += min;
      if (floor > budget) return;
    }
    const choices = menus.map((menu) =>
      selected.flatMap((id) => menu.get(id) ?? []),
    );
    const candidate = bestMatch(choices, budget);
    if (
      !winner ||
      candidate.score > winner.score ||
      (candidate.score === winner.score && candidate.cost < winner.cost)
    )
      winner = candidate;
  }
  for (let size = 1; size < limit; size++) {
    visit(0, size);
    if (winner) return winner.items;
  }
  return best.items;
}
function cheapest(groups) {
  return groups.map((g) =>
    g.reduce((a, b) =>
      a.cost < b.cost || (a.cost === b.cost && a.score >= b.score) ? a : b,
    ),
  );
}
function fastest(groups, budget) {
  // Feasibility is monotone in the delivery deadline.
  const times = [...new Set(groups.flat().map((c) => c.item.eta))].sort(
    (a, b) => a - b,
  );
  const before = (i) =>
    groups.map((g) => g.filter((c) => c.item.eta <= times[i]));
  let low = 0,
    high = times.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2),
      choices = before(mid);
    if (
      choices.every((g) => g.length) &&
      sum(cheapest(choices).map((c) => c.cost)) <= budget
    )
      high = mid;
    else low = mid + 1;
  }
  return bestMatch(before(low), budget).items;
}

const partyRequest = guest.omit({ person_id: true, quantity: true }).extend({
  mode: z.literal("party"),
  guests: z.number().int().min(2).max(99),
  max_total: request.shape.max_total.unwrap(),
  dessert: request.shape.dessert,
});

function partyPlan(s, raw) {
  const input = partyRequest.parse(raw);
  const { guests, max_total, dessert, diet, exclude, max_spice, likes } = input;
  const trace = [
    "Check shared preferences",
    "Price portions for " + guests + " guests",
  ];
  const fail = (reply) => ({ plans: [], input, trace, reply });
  const options = discover(
    s,
    { person_id: "me", quantity: 1, diet, exclude, max_spice, likes },
    undefined,
    [],
  );
  const courses = [options.filter((o) => !o.sweet)];
  if (dessert) courses.push(options.filter((o) => o.sweet));
  if (!courses[0].length)
    return fail(
      "No savoury dishes match the group’s restrictions in your city.",
    );
  if (dessert && !courses[1].length)
    return fail(
      "No matching desserts are available. Try planning without dessert.",
    );
  const minimum = cheapest(courses);
  const floor = sum(minimum.map((o) => o.cost)) * guests;
  if (floor > max_total)
    return fail(
      `For ${guests} guests, the lowest total is ₹${floor}. That’s ₹${floor - max_total} over budget.${dessert ? " Try skipping dessert." : ""}`,
    );

  // Reserve the cheapest complete meal for everyone, then spend the
  // remaining budget on varied dishes in shareable batches.
  let spare = max_total - floor;
  const items = new Map();
  const matches = new Set();
  const names = new Set(),
    vendors = new Set();
  for (const [index, choices] of courses.entries()) {
    const count = Math.min(index ? 2 : 4, Math.ceil(guests / (index ? 6 : 3)));
    let remaining = guests;
    for (let i = 0; i < count; i++) {
      const quantity = Math.ceil(remaining / (count - i));
      const extra = (c) => (c.cost - minimum[index].cost) * quantity;
      const rank = (c) =>
        c.score -
        (names.has(dishName(c.item.name)) ? 380 : 0) +
        (s.profile.order_optimization !== false &&
        vendors.has(c.item.restaurant_id)
          ? 55
          : 0);
      const pick = choices
        .filter((c) => extra(c) <= spare)
        .reduce((a, b) =>
          rank(b) > rank(a) || (rank(b) === rank(a) && b.cost < a.cost) ? b : a,
        );
      pick.matched.forEach((word) => matches.add(word));
      spare -= extra(pick);
      remaining -= quantity;
      const item = pick.item;
      names.add(dishName(item.name));
      vendors.add(item.restaurant_id);
      const prev = items.get(item.dish_id);
      items.set(item.dish_id, {
        ...item,
        quantity: quantity + (prev?.quantity || 0),
        course: index ? "Dessert" : "Savoury",
      });
    }
  }
  const constraints = {
    max_total,
    diners: { me: { diet, exclude, max_spice } },
  };
  const lines = [...items.values()];
  const checked = cart({
    ...s,
    constraints,
    cart: lines.map(({ dish_id, person_id, quantity }) => ({
      dish_id,
      person_id,
      quantity,
    })),
  });
  const basket = {
    label: "Party menu",
    unmatched: words(likes).filter((w) => !matches.has(w)),
    items: lines,
    total: checked.total,
    eta: checked.eta,
    restaurant_count: vendors.size,
    constraints,
  };
  return {
    plans: [basket],
    input,
    trace,
    reply: `Party menu for ${guests} · ₹${checked.total}`,
  };
}

export function plan(s, raw) {
  if (raw?.mode === "party") return partyPlan(s, raw);
  const trace = ["Resolve diners"];
  const clarify = (reply, input) => ({ plans: [], reply, input, trace });
  if (raw?.clarification && typeof raw.clarification === "string")
    return clarify(raw.clarification.slice(0, 240));
  const input = request.parse(raw);
  input.max_total ??= s.profile.budget;
  if (
    new Set(input.diners.map((p) => p.person_id)).size !== input.diners.length
  )
    throw new Error("Choose each diner once and set their quantity.");
  const groups = [];
  const memory = insights(s);
  for (const spec of input.diners) {
    const options = discover(s, spec, input.max_eta, memory);
    const mains = options.filter((c) => !c.sweet),
      sweets = options.filter((c) => c.sweet);
    trace.push(
      diner(s, spec.person_id).name +
        " · " +
        mains.length +
        " savoury matches" +
        (input.dessert ? " · " + sweets.length + " desserts" : ""),
    );
    if (!mains.length || (input.dessert && !sweets.length))
      return clarify(
        "No matching " +
          (!mains.length ? "savoury dish" : "dessert") +
          " for " +
          diner(s, spec.person_id).name +
          ". Check the delivery limit or meal options.",
        input,
      );
    groups.push(mains);
    if (input.dessert) groups.push(sweets);
  }
  const low = cheapest(groups),
    floor = sum(low.map((c) => c.cost));
  trace.push("Minimum complete basket · ₹" + floor);
  if (floor > input.max_total)
    return clarify(
      "The cheapest complete basket costs ₹" +
        floor +
        ", ₹" +
        (floor - input.max_total) +
        " above your limit. Change the portions or budget to try again.",
      input,
    );
  const constraints = {
    max_total: input.max_total,
    max_eta: input.max_eta,
    diners: Object.fromEntries(
      input.diners.map(({ person_id, diet, exclude, max_spice }) => [
        person_id,
        { diet, exclude, max_spice },
      ]),
    ),
  };
  const best = bestMatch(groups, input.max_total);
  const options = [
    ["Best match", best.items],
    ["Lowest price", low.map((c) => c.item)],
    ["Fastest delivery", fastest(groups, input.max_total)],
  ];
  if (s.profile.order_optimization !== false) {
    const compact = fewestRestaurants(groups, input.max_total, best);
    options.push(["Fewest restaurants", compact]);
    trace.push("Minimum restaurants · " + restaurantCount(compact));
  }
  const plans = [];
  for (const [label, items] of options) {
    const existing = plans.find((p) =>
      items.every((item, i) => p.items[i].dish_id === item.dish_id),
    );
    if (existing) {
      existing.label += " · " + label;
      continue;
    }
    const checked = cart({
      ...s,
      constraints,
      cart: items.map(({ dish_id, person_id, quantity }) => ({
        dish_id,
        person_id,
        quantity,
      })),
    });
    if (checked.total > input.max_total || checked.eta > input.max_eta)
      throw new Error("Menu changed. Plan again.");
    plans.push({
      label,
      items,
      restaurant_count: restaurantCount(checked.items),
      total: checked.total,
      eta: checked.eta,
      constraints,
    });
  }
  trace.push(
    "Optimize preferences, price and ETA",
    "Revalidate baskets against the menu",
  );
  const top = plans[0];
  return {
    plans,
    input,
    trace,
    reply:
      "My top pick for " +
      input.diners.map((p) => diner(s, p.person_id).name).join(", ") +
      " costs ₹" +
      top.total +
      " and takes about " +
      top.eta +
      " min. Review the diners and meal limits before adding it to your cart.",
  };
}

const allergenWords = {
  peanut: /\b(?:peanuts?|groundnuts?)\b/,
  tree_nut: /\b(?:tree[ _-]?nuts?|almonds?|cashews?|walnuts?)\b/,
  dairy: /\b(?:milk|dairy|lactose)\b/,
  egg: /\beggs?\b/,
  gluten: /\b(?:gluten|wheat)\b/,
  soy: /\b(?:soy|soya)\b/,
  shellfish: /\b(?:shellfish|prawns?|shrimp|crab)\b/,
};
const dietFrom = (t) =>
  /\bjain\b/.test(t)
    ? "jain"
    : /\beggetarian\b/.test(t)
      ? "eggetarian"
      : /\bveg(?:etarian)?\b/.test(t.replace(/non[- ]?veg(?:etarian)?/g, ""))
        ? "veg"
        : undefined;
const mild = (t) =>
  /\b(?:mild|less spicy|no spice|not spicy|low spice)\b/.test(t)
    ? 2
    : undefined;
const numbers = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};
const escape = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function groupRequest(s, text) {
  const t = text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1");
  if (
    !/\b(?:order|plan|lunch|dinner|breakfast|meal|food|basket|combo|find|get|suggest|recommend|feed)\b/.test(
      t,
    )
  )
    return null;
  const family = /\b(?:family|everyone|all of us|group|whole team)\b/.test(t);
  const count = t.match(
    /\bfor (?:us )?(\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:people|diners|friends|guests|persons)\b/,
  )?.[1];
  const people = [{ ...s.profile, id: "me" }, ...s.people];
  const mentions = [];
  for (const p of people) {
    const aliases =
      p.id === "me"
        ? ["me", "myself", "i"]
        : [
            escape(p.name.toLowerCase()),
            ...(p.notes
              ?.toLowerCase()
              .match(/\bmy (\w+)/)
              ?.slice(1) || []),
          ];
    for (const m of t.matchAll(
      new RegExp(
        "(?<![\\p{L}\\p{N}])(?:" + aliases.join("|") + ")(?![\\p{L}\\p{N}])",
        "gu",
      ),
    )) {
      if (
        p.id === "me" &&
        m[0] === "me" &&
        /\b(?:get|show|find|order) $/.test(t.slice(0, m.index))
      )
        continue;
      if (
        m[0] === "i" &&
        !/\band $/.test(t.slice(0, m.index)) &&
        /\bfor\b/.test(t.slice(m.index + 1).split(/[.,;]/, 1)[0])
      )
        continue;
      mentions.push({ id: p.id, index: m.index, end: m.index + m[0].length });
    }
  }
  mentions.sort((a, b) => a.index - b.index);
  const ids = [...new Set(mentions.map((m) => m.id))];
  const combo =
    /\b(?:meal plan|plan (?:a |my )?(?:meal|basket)|meal combo|(?:with|and|plus) (?:a )?dessert)\b/.test(
      t,
    );
  const listed = /\bfor (?:me and |\w+ and (?:me|i)\b)/.test(t);
  if (!family && !count && ids.length < 2 && !combo && !listed) return null;
  const ask = (clarification) => ({ clarification });
  if (mentions.some((m, i) => i && mentions[i - 1].end > m.index))
    return ask("Some diner names overlap. Choose the diners in the planner.");
  const selected =
    family && !ids.length ? people.map((p) => p.id) : ids.length ? ids : ["me"];
  if (
    ((family || listed) && selected.length < 2) ||
    selected.length > 12 ||
    (count && (numbers[count] || Number(count)) !== selected.length)
  )
    return ask(
      "Who is eating? Save each diner in My people and select up to 12 diners in the planner.",
    );
  if (
    /\b(?:onions?|garlic|without|no|avoid\w*|allerg\w*|intoleran\w*|free|cannot|can't|exclud\w*|except|vegan|halal|only|strictly|bina|nahi|not|don't|before|per person|each)\b/.test(
      t
        .replace(/\b(?:no spice|not spicy)\b/g, "")
        .replace(
          /\b(?:onions?|garlic|without|no|avoid[s]?|allergic to|intolerant to|exclude) (?:peanuts?|groundnuts?|tree[ _-]?nuts?|cashews?|almonds?|walnuts?|milk|dairy|lactose|egg[s]?|gluten|wheat|soy|soya|shellfish|prawns?|shrimp|crab)\b(?!\s*(?:and|or|,\s*(?:onion|garlic))\b)/g,
          "",
        ),
    )
  )
    return ask(
      "I couldn’t verify every restriction. Check each diner’s meal limits in the planner. I can only check listed allergens.",
    );
  if (
    /\b(?:drinks?|beverages?|starters?|appetizers?|courses?|hours?|per head|per diner)\b/.test(
      t,
    )
  )
    return ask(
      "I can plan a savoury dish plus optional dessert per portion. Choose a total budget and delivery limit in minutes.",
    );
  const max_eta = t.match(/\b(\d+)\s*min(?:ute)?s?\b/)?.[1];
  const max_total =
    t.match(
      /(?:under|below|within|budget(?: of)?|up to|max(?:imum)?|less than|₹|\brs\.?|\binr)\s*(?:₹|rs\.?)?\s*(\d+)\b(?!\s*min)/,
    )?.[1] || t.match(/\b(\d+)\s*(?:rupees|rs|inr)\b/)?.[1];
  if (
    (max_total !== undefined && (+max_total < 1 || +max_total > 1000000)) ||
    (max_eta !== undefined && (+max_eta < 1 || +max_eta > 1440))
  )
    return ask("Set a positive total budget and delivery time in the planner.");
  // Shared restrictions apply to the entire basket to avoid guessing which
  // diner a trailing clause belongs to. Person-specific choices stay editable.
  const exclude = /\b(?:without|no|avoids?|allergic|intolerant|exclude)\b/.test(
    t,
  )
    ? allergens.filter((a) => allergenWords[a].test(t))
    : [];
  // Trailing, unassigned restrictions such as “for me and Priya, vegetarian”
  // apply to both. Explicit “Priya is Jain” applies only to Priya.
  const shared =
    t.slice(0, mentions[0]?.index) +
    " " +
    t
      .slice(mentions.at(-1)?.end || 0)
      .replace(/^\s*(?:is|am|likes?|prefers?|wants?|needs?)\s+[^.,;]+/, "");
  const diners = selected.map((person_id) => {
    const clauses = mentions
      .flatMap((m, i) =>
        m.id === person_id ? [t.slice(m.end, mentions[i + 1]?.index)] : [],
      )
      .join(" ");
    const likes = clauses
      .match(/\b(?:likes?|loves?|prefers?|wants?|craves?)\s+([^.,;]+)/)?.[1]
      ?.trim()
      .replace(/\s+and$/, "")
      .slice(0, 250);
    return {
      person_id,
      likes,
      diet: dietFrom(shared + " " + clauses),
      exclude,
      max_spice: mild(shared + " " + clauses),
    };
  });
  return {
    diners,
    max_total: max_total ? Number(max_total) : undefined,
    max_eta: max_eta ? Number(max_eta) : undefined,
    dessert: /\bdesserts?\b/.test(t),
  };
}
