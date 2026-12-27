import { dishes, restaurants, cart, combine } from "./commerce.js";
import { dishName } from "./intelligence.js";

const names = [...new Set(dishes.map((d) => dishName(d.name)))].sort(
  (a, b) => b.length - a.length,
);
const byId = new Map(dishes.map((d) => [d.id, d]));
const stores = new Map(restaurants.map((r) => [r.id, r]));
const display = (a) => a.replaceAll("_", " ");
const list = (arr) => arr.map(display).join(", ");
export const more =
  /\b(more|else|others?|another|alternatives?|different|similar|instead|next|other options)\b/;
const positions = { first: 0, second: 1, third: 2, 1: 0, 2: 1, 3: 2 };
function position(t) {
  const w = t.match(
    /\b(first|second|third)\b|(?:option|number|dish|item|#)\s*([123])\b/,
  );
  return w ? positions[w[1] || w[2]] : null;
}

export function facts(s, t, aliases) {
  const mentioned = Object.keys(aliases).filter((a) =>
    new RegExp("\\b(?:" + aliases[a] + ")\\b").test(t),
  );
  if (
    /\b(?:want|prefer|avoid|without|no|allergic|intolerant|allergy|allergies)\b/.test(
      t,
    ) &&
    !/^(?:which|does|do |is |are )/.test(t)
  )
    return;
  if (/^(?:do you have|can (?:i|you) (?:get|find|show|suggest))\b/.test(t))
    return;
  const inspection =
    /\b(?:does|do|has|have|is|are|which|contains?|containing|check|any of|allergens?|ingredients?|what about|how about|in it|in this|in that)\b/.test(
      t,
    ) || t.endsWith("?");
  const continuation =
    s.factTopic &&
    /^(?:and |how about |what about |what of |the )/.test(t) &&
    (position(t) != null ||
      /\b(?:one|it|that|this)\b/.test(t) ||
      names.some((n) => t.includes(n.toLowerCase())));
  const askAll = /\b(?:allergens?|ingredients?)\b/.test(t);
  const detail =
    /\b(?:how much|price|how expensive|cost|how spicy|spice level|how long|eta|how fast|which restaurant|rating)\b/.test(
      t,
    ) &&
    !more.test(t) &&
    /\b(?:first|second|third|it|that|those|these|this|them|one|options?)\b/.test(
      t,
    );
  if (!inspection && !continuation && !detail) return;
  if (
    /\b(?:i(?:'m| am)? (?:allergic|intolerant)|allergy to|don't want|without|avoid|suggest|recommend|show me|find me|order me|give me)\b/.test(
      t,
    ) &&
    !/^(which|does|do |is |are )/.test(t)
  )
    return;
  if (!mentioned.length && !askAll && !continuation && !detail) {
    if (
      /^(?:does|do|is there)\b.*\b(?:contain|have|include|in (?:this|that|the))\b/.test(
        t,
      ) &&
      !/\b(?:you|remember|like)\b/.test(t)
    )
      return {
        reply:
          "I only have the menu’s declared allergens. I can’t verify that ingredient.",
      };
    return;
  }
  if (
    !detail &&
    !askAll &&
    !continuation &&
    !/^(?:does|do |is |are |has |which|what|how|can you (?:check|tell)|check|any |tell me|will |would )/.test(
      t,
    ) &&
    !/(?:\?|\b(?:contains?|has|have|includes?|in it|in this|in that)\b)/.test(t)
  )
    return;
  const topic = askAll ? [] : mentioned.length ? mentioned : s.factTopic || [];
  const suggestions = s.lastSuggestions || [];
  const current = cart(s).items;
  const options = /\bcart\b/.test(t) ? current : suggestions;
  const index = position(t);
  const name = names.find((n) => t.includes(n.toLowerCase()));
  const partial = t.match(
    /\b(dosa|biryani|paneer|thali|paratha|khichdi|roll|salad|noodles|brownie|puri)\b/,
  )?.[1];
  const focused = byId.get(s.focusDish);
  const about = /\b(?:it|this|that|same|one)\b/.test(t);
  const plural = /\b(?:which|these|them|any of|those|all three)\b/.test(t);
  let selected = [];
  if (name) {
    const store = restaurants.find((r) => t.includes(r.name.toLowerCase()));
    const match = (d) =>
      dishName(d.name) === name && (!store || d.restaurant_id === store.id);
    const visible = [...options, ...current].filter(match);
    selected = visible.length
      ? visible
      : dishes.filter(
          (d) =>
            match(d) && stores.get(d.restaurant_id).city === s.profile.city,
        );
    if (!selected.length)
      return {
        reply:
          "I don’t have a matching menu entry in " +
          s.profile.city +
          ". Which restaurant or dish do you mean?",
      };
  } else if (index != null) selected = options.slice(index, index + 1);
  else if (partial) {
    selected = options.filter((d) => d.name.toLowerCase().includes(partial));
    if (!selected.length) {
      const matching = names.filter((n) => n.toLowerCase().includes(partial));
      if (matching.length) {
        s.pendingFact = topic;
        return {
          reply:
            "Which one should I check? " +
            matching.slice(0, 4).join(", ") +
            "?",
        };
      }
    }
  } else if (focused && (about || t.startsWith("what about")) && !plural)
    selected = [focused];
  else if (options.length && (plural || about || askAll || /\bcart\b/.test(t)))
    selected = options;
  else if (options.length && /^(?:what about|how about)/.test(t))
    selected = options;
  else if (
    options.length === 1 &&
    /^(?:dairy|milk|peanut|soy|gluten|egg|shellfish)/.test(t)
  )
    selected = options;
  if (!selected.length) {
    if (!detail) s.pendingFact = topic;
    return {
      reply:
        "Which dish should I check? Give me the name or its number in the last list.",
    };
  }
  delete s.pendingFact;
  s.focusDish = selected.length === 1 ? selected[0].id : undefined;
  const relatedItems = suggestions.filter((item) =>
    selected.some((d) => d.id === item.id),
  );
  if (detail && !mentioned.length && !askAll)
    return {
      reply: selected
        .slice(0, 6)
        .map(
          (d) =>
            d.name +
            " from " +
            d.restaurant +
            " costs ₹" +
            d.price +
            " per portion, spice " +
            d.spice_level +
            "/5, rating " +
            d.rating +
            "/5, ETA " +
            d.eta +
            " min.",
        )
        .join("\n"),
      relatedItems,
      trace: ["Check menu details"],
    };
  s.factTopic = topic;
  const lines = [];
  const groups =
    name && selected.length > 1
      ? [[name, selected]]
      : selected.map((d) => [d.name, [d]]);
  for (const [label, group] of groups) {
    const flags = group.map((d) =>
      d.allergens
        .filter((a) => !topic.length || topic.includes(a))
        .sort()
        .join(", "),
    );
    if (new Set(flags).size > 1)
      lines.push(
        label +
          " has different labels across menu entries. Which restaurant or version do you mean?",
      );
    else if (flags[0]) lines.push(label + " lists " + display(flags[0]) + ".");
    else
      lines.push(
        label +
          " does not list " +
          (topic.length ? list(topic) : "any allergens") +
          ".",
      );
  }
  return {
    reply:
      lines.join("\n") +
      " The menu doesn’t verify cross-contact." +
      (askAll ? " I don’t have a full ingredient list." : ""),
    relatedItems,
    trace: ["Check menu labels"],
  };
}

export function rememberLimit(s, id, exclude, diet) {
  const next = combine(s.chatLimits, { diners: { [id]: { exclude, diet } } });
  const prior = s.chatLimits?.diners?.[id];
  const updated = next.diners[id];
  if (!updated.exclude.length && !updated.diet) return "";
  if (JSON.stringify(updated) === JSON.stringify(prior)) return "";
  s.chatLimits = next;
  delete s.preview;
  delete s.planning;
  delete s.suggestionId;
  delete s.pendingConstraints;
  const before = s.cart.length;
  s.cart = s.cart.filter((line) => {
    if (line.person_id !== id) return true;
    try {
      cart({ ...s, cart: [line] });
      return true;
    } catch {
      return false;
    }
  });
  if (!s.cart.length) delete s.constraints;
  const removed = before - s.cart.length;
  return removed
    ? " I removed " +
        removed +
        " conflicting cart " +
        (removed === 1 ? "item." : "items.")
    : "";
}

// Retain a short structured context instead of forwarding private chat transcripts.
export function context(s, id) {
  const prior = s.lastSearch?.filters?.person_id === id ? s.lastSearch : null;
  const active = s.chatLimits?.diners?.[id];
  if (!prior && !active) return;
  return {
    restrictions: active,
    previousQuery: prior?.filters.query,
    priceLimit: prior?.max_total,
    minutes: prior?.filters.max_eta,
    previousPicks: prior?.ids.map((k) => byId.get(k)?.name).slice(-3),
    selectedDish: prior?.ids.includes(s.focusDish)
      ? byId.get(s.focusDish)?.name
      : undefined,
  };
}
