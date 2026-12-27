import { facts, rememberLimit, context, more } from "./dialogue.js";
import {
  normalizeRequest,
  language,
  localize,
  dishName,
  insights,
} from "./intelligence.js";
import { randomUUID } from "node:crypto";
import {
  allergens,
  cartRestaurantIds,
  dishes,
  person,
  restaurants,
  run,
} from "./commerce.js";
import { infer } from "./models.js";

// In the standard score one point equals one star. Keep the preference
// bounded so a better match can win even when it adds a restaurant.
const cartBonus = 0.5;
const catalogueOrder = new Map(restaurants.map((r, i) => [r.id, i]));

const diets = {
  jain: "Jain",
  veg: "vegetarian",
  eggetarian: "eggetarian",
  nonveg: "unrestricted",
};
const words = new Set(
  [
    ...dishes.map((d) => d.name.split(" (")[0]),
    ...restaurants.map((r) => r.cuisine),
  ]
    .join(" ")
    .toLowerCase()
    .split(" "),
);
const tokens = (t) =>
  t
    .toLowerCase()
    .replace(/biryanis/g, "biryani")
    .replace(/dosas/g, "dosa")
    .replace(/dessert\b/g, "desserts")
    .match(/[a-z]+/g) || [];
const query = (t) =>
  [
    ...new Set(
      tokens(t).filter(
        (w) => words.has(w) && !["veg", "egg", "food"].includes(w),
      ),
    ),
  ].join(" ");
function diet(t) {
  if (/\bjain\b/i.test(t)) return "jain";
  if (/\bnon[- ]?veg(etarian)?\b/i.test(t)) return "nonveg";
  if (/\beggetarian\b/i.test(t)) return "eggetarian";
  if (/\bveg(etarian)?\b/i.test(t)) return "veg";
}
const aliases = {
  peanut: "peanuts?|groundnuts?",
  tree_nut: "tree[ _-]?nuts?|almonds?|cashews?|walnuts?",
  dairy: "milk|dairy|lactose",
  egg: "eggs?",
  gluten: "gluten|wheat",
  soy: "soy|soya",
  shellfish: "shellfish|prawns?|shrimp|crab",
};
const knownAllergen = new RegExp(
  "^(?:" + Object.values(aliases).join("|") + "|nuts?)\\b",
  "i",
);
function unsupportedRestriction(t) {
  // Check each named exclusion. One supported ingredient must not mask
  // another that the catalogue cannot check.
  for (const match of t.matchAll(
    /\b(?:without|avoids?|no|allergic to|intolerant to|allergy to|cannot eat|can't eat)\s+/gi,
  )) {
    let rest = t.slice(match.index + match[0].length).replace(/^any\s+/i, "");
    while (true) {
      const ingredient = rest.match(knownAllergen);
      if (!ingredient) return true;
      rest = rest.slice(ingredient[0].length);
      const next = rest.match(/^\s+(?:and|or)\s+|^,\s*(?:(?:and|or)\s+)?/i);
      if (!next) break;
      rest = rest.slice(next[0].length);
      if (
        !rest ||
        /^(?:i|she|he|they|my|no|avoid|without|under|within|in|for|make|deliver|please|veg|jain|less|mild|spicy|\d+)\b/i.test(
          rest,
        )
      )
        break;
    }
  }
  return false;
}

function avoid(t) {
  const clauses = t
    .toLowerCase()
    .split(
      /[.;]|(?=\b(?:without|avoid|no|allergic to|intolerant to|cannot eat|can't eat)\b)|\b(?:likes?|loves?|prefers?|wants?|but)\b/,
    )
    .filter((x) =>
      /allerg|intoleran|without|avoid|\bno\b|free|can't eat|cannot eat/.test(x),
    );
  const found = allergens.filter((a) =>
    clauses.some((x) => new RegExp("\\b(?:" + aliases[a] + ")\\b").test(x)),
  );
  if (clauses.some((x) => /\bnuts?\b/.test(x) && !/tree[ -]?nuts?/.test(x)))
    found.push("peanut", "tree_nut");
  return [...new Set(found)];
}
const unique = (arr) => [...new Set(arr.filter(Boolean))];
const relations =
  "mom|mum|mother|mummy|maa|dad|papa|father|brother|sister|wife|husband|son|daughter|friend|partner|girlfriend|boyfriend|roommate|colleague|cousin";
const relation = new RegExp("^(?:my )?(" + relations + ")\\b *", "i");
const fact =
  /^(.+?)\s+(is\b|likes?\b|loves?\b|prefers?\b|has\b|avoids?\b|eats?\b|cannot\b|can't\b|hates?\b|doesn.t\b|dislikes?\b|only\b|enjoys?\b)/i;
function title(t) {
  return t.replace(/\b\w/g, (c) => c.toUpperCase());
}
function mentioned(s, t) {
  const name = s.people
    .slice()
    .sort((a, b) => b.name.length - a.name.length)
    .find((p) =>
      (" " + t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ") + " ").includes(
        " " + p.name.toLowerCase() + " ",
      ),
    );
  if (name) return name;
  const role = t
    .toLowerCase()
    .match(new RegExp("\\b(?:my )?(" + relations + ")\\b"))?.[1];
  if (role) {
    const matches = s.people.filter((p) =>
      p.notes
        ?.toLowerCase()
        .split(". ")
        .includes("my " + role),
    );
    if (matches.length === 1) return matches[0];
  }
  if (/\b(she|her|he|him|they|them|his|their)\b/i.test(t))
    return s.people.find((p) => p.id === s.lastPersonId);
}
function details(p) {
  return (
    [
      p.diet === "nonveg" ? "" : diets[p.diet],
      p.likes && "likes " + p.likes,
      p.allergens.length && "avoids " + p.allergens.join(", "),
      p.notes,
    ]
      .filter(Boolean)
      .join(" · ") || "no preferences saved yet"
  );
}
function save(s, name, t, data, usage, role) {
  const old = s.people.find((p) => p.name.toLowerCase() === name.toLowerCase());
  const foods = t.match(
    /\b(?:likes?|loves?|enjoys?|prefers?)\s+(.+?)(?=\s+(?:and |but )?(?:is |has |avoids? |cannot |can.t |(?:he|she|they) )|[,.;]|$)/i,
  )?.[1];
  const restrictions = avoid(t);
  if (
    unsupportedRestriction(t) ||
    (/allerg|intoleran/i.test(t) && !restrictions.length)
  )
    return {
      reply:
        "Which allergen should I record? I can check " +
        allergens.join(", ") +
        ".",
      usage,
    };
  const statedLike =
    data?.likes && t.toLowerCase().includes(data.likes.toLowerCase())
      ? data.likes
      : undefined;
  const likes = unique([old?.likes, foods || statedLike]).join(", ");
  const notes = unique([
    ...(old?.notes || "").split(". "),
    role && "My " + role.toLowerCase(),
    !foods && !restrictions.length && !diet(t) ? t : "",
  ]).join(". ");
  const next = person.safeParse({
    name,
    likes,
    notes,
    diet: diet(t) || old?.diet || "nonveg",
    allergens: unique([...(old?.allergens || []), ...restrictions]),
  });
  if (!next.success)
    return {
      reply: "Please shorten this memory or edit it in your profile.",
      usage,
    };
  const p = { ...next.data, id: old?.id || randomUUID() };
  s.people = [...s.people.filter((x) => x.id !== p.id), p];
  s.lastPersonId = p.id;
  delete s.lastSearch;
  delete s.lastSuggestions;
  delete s.suggestionId;
  delete s.pendingConstraints;
  delete s.planning;
  delete s.preview;
  const before = s.cart.length;
  s.cart = s.cart.filter((line) => {
    if (line.person_id !== p.id) return true;
    try {
      run({ ...s, cart: [line] }, "view_cart");
      return true;
    } catch {
      return false;
    }
  });
  return {
    reply:
      "Saved under your profile for " +
      p.name +
      " — " +
      details(p) +
      "." +
      (before > s.cart.length
        ? " I removed items that conflict with these preferences."
        : ""),
    usage,
    trace: ["Save memory"],
  };
}
const numbers = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10 };
const amount = (t) => numbers[t] || Number(t);
const review = " Open your cart and select Review order to confirm.";
function edit(s, t, p) {
  const result = run(s, "view_cart");
  const qty = t.match(
    /(?:make (?:it|that|them)|change (?:it )?to|set (?:it )?to) (\d+|one|two|three|four|five|six|ten)\b/,
  )?.[1];
  if (qty || /^(?:please )?(?:remove|delete|drop)\b/.test(t)) {
    const matches = result.items.filter(
      (x) =>
        (!p || x.person_id === p.id) &&
        query(t)
          .split(" ")
          .every((w) => x.name.toLowerCase().includes(w)),
    );
    if (matches.length !== 1)
      return {
        reply: "Which dish should I " + (qty ? "change" : "remove") + "?",
      };
    const item = matches[0],
      quantity = amount(qty) || 0;
    if (quantity > 99) return { reply: "Choose a quantity between 1 and 99." };
    const cart = run(s, "update_cart", {
      dish_id: item.id,
      person_id: item.person_id,
      quantity,
    });
    return {
      reply:
        (quantity ? "Changed to " + quantity + " × " : "Removed ") +
        item.name +
        ". Cart total ₹" +
        cart.total +
        "." +
        (cart.over_budget ? " That exceeds your saved budget." : ""),
      trace: ["view_cart", "update_cart"],
    };
  }
  const pick = t.match(
    /\b(?:add|take|choose|pick|get|order|go with) (?:the |option )?(first|second|third|1|2|3|this one|that one|it)\b(?: one)?(?: to (?:my |the )?cart)?[.! ]*$/,
  );
  if (pick) {
    if (
      ["it", "that one", "this one"].includes(pick[1]) &&
      s.discussion &&
      !s.focusDish &&
      s.lastSuggestions?.length > 1
    )
      return {
        reply: "Which one should I add? You can say first, second or third.",
      };
    const item =
      ["it", "that one", "this one"].includes(pick[1]) && s.focusDish
        ? s.lastSuggestions?.find((d) => d.id === s.focusDish)
        : s.lastSuggestions?.[
            ({ first: 1, second: 2, third: 3 }[pick[1]] ||
              Number(pick[1]) ||
              1) - 1
          ];
    if (!item || (p && p.id !== item.person_id))
      return { reply: "Which dish would you like to add?" };
    if (
      item.person_id !== "me" &&
      !s.people.some((person) => person.id === item.person_id)
    )
      return { reply: "Who should I look for meals for?" };
    s.focusDish = item.id;
    const c = run(s, "add_to_cart", {
      person_id: item.person_id,
      dish_id: item.id,
      quantity: item.quantity || 1,
    });
    return {
      reply:
        "Added " +
        item.name +
        ". Cart total ₹" +
        c.total +
        "." +
        (c.over_budget ? " That exceeds your budget." : "") +
        review,
      trace: ["add_to_cart"],
    };
  }
  if (
    /^(?:yes|confirm|checkout|check out|place (?:the |my )?order|show (?:my |the )?cart|view cart|cart)[.! ?]*$/.test(
      t,
    )
  )
    return {
      reply: result.items.length
        ? "Your cart total is ₹" + result.total + "." + review
        : "Your cart is empty. What would you like to eat?",
      trace: ["view_cart"],
    };
}

// A discussion can focus a visible dish. Only the existing cart tool may add it.
async function discuss(s, text, id) {
  const options = (s.lastSuggestions || []).filter((d) => d.person_id === id);
  const picks = options.map(
    (
      {
        name,
        restaurant,
        price,
        eta,
        rating,
        spice_level,
        quantity,
        veg_type,
        allergens,
      },
      i,
    ) => ({
      number: i + 1,
      name,
      restaurant,
      price,
      eta,
      rating,
      spice_level,
      quantity,
      veg_type,
      allergens,
    }),
  );
  const recent = s.discussion?.id === id ? s.discussion.turns : [];
  const { data, usage } = await infer("conversation", text, undefined, {
    ...context(s, id),
    picks,
    recent,
  });
  const chosen = options[data?.pick - 1];
  const invalid =
    !data ||
    (data.pick &&
      (!chosen ||
        !data.reply
          .toLowerCase()
          .includes(dishName(chosen.name).toLowerCase()))) ||
    /\b(?:allergen[- ]free|safe (?:to eat|for)|order (?:is )?(?:confirmed|placed)|added .{0,60}cart|placed your order)\b/i.test(
      data.reply,
    );
  if (invalid) {
    return {
      reply: options.length
        ? "Here are the options to compare."
        : "What are you in the mood to eat?",
      relatedItems: options,
      usage: { ...usage, fallback: true },
    };
  }
  if (chosen) s.focusDish = chosen.id;
  else if (options.length > 1) delete s.focusDish;
  if (s.learning !== false)
    s.discussion = {
      id,
      turns: [
        ...recent,
        { question: text.slice(0, 300), answer: data.reply.slice(0, 400) },
      ].slice(-3),
    };
  return {
    reply: data.reply,
    relatedItems: chosen ? [chosen] : options,
    usage,
    trace: ["Discuss meal options"],
  };
}

export async function chat(s, text) {
  const original = normalizeRequest(text)
    .trim()
    .replace(/’/g, "'")
    .replace(
      /\b(?:don'?t|do not|wouldn'?t|would not) (?:want|like|eat|consume|have|include)(?: any)?\s+/gi,
      "avoid ",
    )
    .replace(
      /\b(?:cut out|leave out|stay away from|skip|exclude)\s+/gi,
      "avoid ",
    );
  const t = original
      .toLowerCase()
      .replace(/\bavoid (it|that)\b/g, (phrase) =>
        s.factTopic?.length === 1 ? "avoid " + s.factTopic[0] : phrase,
      ),
    p = mentioned(s, t);
  const local = await respond(s, original, t, p);
  localize(s, local, language(text));
  // Reuse only verified picks. Keep translated answers and their original ordering.
  if (local.relatedItems?.length) local.items = local.relatedItems;
  delete local.relatedItems;
  local.usage ??= {
    task: local.trace?.includes("Save memory")
      ? "memory"
      : local.items
        ? "search"
        : "chat",
    model: "local rules",
    input: 0,
    output: 0,
    cost: 0,
    ms: 0,
  };
  return local;
}
async function respond(s, original, t, p) {
  if (
    /^(?:what (?:am i|did i|are we)|remind me|what are my).*\b(?:avoid(?:ing)?|excluded|allergies|restrictions|preferences|not to eat)\b/.test(
      t,
    ) &&
    !p
  ) {
    const excluded = unique([
      ...s.profile.allergens,
      ...(s.chatLimits?.diners?.me?.exclude || []),
    ]);
    return {
      reply: excluded.length
        ? "I’m excluding " + excluded.join(", ") + " for you."
        : "You haven’t specified any exclusions.",
      trace: ["Read chat preferences"],
    };
  }
  const inspection = facts(s, t, aliases);
  if (inspection) return inspection;
  if (
    s.pendingFact &&
    /^(?:the )?(?:first|second|third|[123]|option [123])(?: one)?[.! ]*$/.test(
      t,
    )
  ) {
    const topic = s.pendingFact.length ? s.pendingFact.join(" ") : "allergens";
    return facts(
      s,
      "does option " +
        t.replace(/^(the |option )/, "") +
        " contain " +
        topic +
        "?",
      aliases,
    );
  }
  if (
    s.pendingFact &&
    query(t) &&
    !avoid(t).length &&
    !/\b(?:order|find|show|suggest|recommend|add)\b/.test(t)
  ) {
    const topic = s.pendingFact.length ? s.pendingFact.join(" ") : "allergens";
    return facts(s, "does " + t + " contain " + topic + "?", aliases);
  }
  delete s.pendingFact;
  const discussionId = p?.id || s.lastSuggestions?.[0]?.person_id || "me";
  const asking =
    /^(?:why\b|compare\b|which\b|what (?:would|do you think|do you recommend|makes|is the difference)|how (?:would|do they|does|come)|tell me (?:more|about (?:it|that|the))|can you (?:compare|explain|help me decide)|help me (?:choose|decide)|is (?:it|that|the)|should i|do you think|and why|i(?:'m| am) torn)/.test(
      t,
    );
  const sensitive =
    /\b(?:allerg\w*|ingredients?|safe|intoleran\w*|avoid|without|no|vegan|gluten|dairy|peanuts?|milk|eggs?|shellfish|nuts?|soy|jain|vegetarian|nonveg|veg|diet|preferences|remember)\b/.test(
      t,
    );
  if (
    !sensitive &&
    !p &&
    ((asking &&
      s.lastSuggestions?.length &&
      !query(t) &&
      !/\b(under|within|below|minutes?|instead)\b/.test(t)) ||
      /^(?:what can you do|how does (?:this|genie) work|who are you|what are you|thanks|thank you)\b/.test(
        t,
      ))
  ) {
    return discuss(s, original, discussionId);
  }
  const change = edit(s, t, p);
  if (change) return change;
  if (
    (p ||
      /\b(?:preferences|remember|recall|diet|allergies|likes?)\b/.test(t)) &&
    /^(what (?:do|does|are|is)|tell me about|recall|who is|show (?:me )?.*preferences|do you remember|what.s .*(?:diet|like|allerg))/.test(
      t,
    )
  ) {
    if (!p)
      return {
        reply: s.people.length
          ? "Whose preferences should I show? I remember " +
            s.people.map((x) => x.name).join(", ") +
            "."
          : "Tell me about someone first, for example “My mom is vegetarian and likes dosa”.",
      };
    s.lastPersonId = p.id;
    return { reply: p.name + " — " + details(p) + ".", trace: ["Read memory"] };
  }
  const raw = original
    .replace(
      /^(?:please )?(?:remember|note|save|keep in mind)(?: that)?[,: ]+/i,
      "",
    )
    .replace(/'s (?=(?:a |an )?(?:veg|jain|allergic))/i, " is ");
  const statement = raw.match(fact);
  if (
    statement &&
    !/^(?:i|we|order|find|get|show|suggest|what|where|who|which|why|how|can|please|something|food|it|this|that|there|is|are|do|does)\b/i.test(
      statement[1],
    )
  ) {
    const role = statement[1].match(relation)?.[1];
    const named = statement[1].replace(relation, "").trim();
    const key = named || statement[1].replace(/^my /i, "");
    const name = /^(she|he|they)$/i.test(key)
      ? p?.name
      : !named && p
        ? p.name
        : title(key);
    if (!name) return { reply: "Whose preferences should I remember?" };
    if (/^[\p{L} '-]{1,45}$/u.test(name)) {
      const facts = raw.slice(statement[1].length).trim();
      const complex =
        facts.length > 60 ||
        (!diet(facts) &&
          !avoid(facts).length &&
          !/likes?|loves?|prefers?|enjoys?/i.test(facts));
      const { data, usage } = complex ? await infer("memory", original) : {};
      return save(s, name, facts, data, usage, named && role);
    }
  }
  if (
    raw !== original &&
    /^((?:please )?remember|note|save|keep in mind)/i.test(original)
  ) {
    const { data, usage } = await infer("memory", original);
    if (
      data?.name &&
      raw.toLowerCase().includes(data.name.toLowerCase()) &&
      !/^(i|me|my)$/i.test(data.name)
    )
      return save(s, title(data.name), raw, data, usage);
    return {
      reply:
        "Who should I remember? Try “My friend Priya is Jain and loves rice”.",
      usage,
    };
  }
  if (
    !p &&
    (/\bfor (?:her|him|them)\b/.test(t) ||
      new RegExp("\\bfor (?:my )?(" + relations + ")\\b").test(t) ||
      /\bfor [A-Z][a-z]+[.!?]*$/.test(original))
  )
    return {
      reply:
        "What are their dietary preferences and allergies? You can say “My mom is vegetarian and loves dosa”.",
    };
  const previous = s.lastSearch;
  const refinement =
    more.test(t) ||
    /^(?:(?:please |make it |show me |find |something |a |give me |can you |any |a bit )*(?:cheaper|less expensive|faster|quicker|deliver faster|less spicy|milder|similar|another|different|other|alternatives?)\b)/.test(
      t,
    );
  const usual = /\b(usual|repeat|reorder|regular order)\b/.test(t);
  if (refinement && !previous && !query(t) && !more.test(t))
    return { reply: "Which dish would you like alternatives for?" };
  const follow =
    refinement &&
    previous &&
    !/\bfor (me|myself)\b/.test(t) &&
    (!p || p.id === previous.filters.person_id)
      ? previous
      : null;
  if (follow && follow.filters.person_id !== "me") {
    p = s.people.find((person) => person.id === follow.filters.person_id);
    if (!p) return { reply: "Whose meal should I look for?" };
  }
  const trace = p ? ["Read memory"] : [];
  // A deadline after "from the same restaurant" is not a numbered store.
  const namedStore =
    /\bfrom (?!(?:(?:the )?same |any )?restaurants?\b)(.+? \d+)\b/;
  const restaurant = t.match(namedStore)?.[1];
  const r = restaurant
    ? restaurants.find(
        (x) => x.name.toLowerCase() === restaurant && x.city === s.profile.city,
      )
    : restaurants.find((x) => x.id === follow?.restaurant_id);
  if (restaurant && !r)
    return {
      reply:
        "I couldn’t find " +
        title(restaurant) +
        " in " +
        s.profile.city +
        ". Which restaurant should I try instead?",
    };
  const request = t
    .replace(namedStore, "")
    .replace(
      /\b(?:no|without|avoid|allergic to) (?:egg|peanut|prawn|crab|soy)s?\b/g,
      "",
    );
  if (
    unsupportedRestriction(t) ||
    /\b(vegan|excluded)\b/.test(t) ||
    (/allerg|intoleran|\b(?:without|avoid|no)\b/.test(t) && !avoid(t).length)
  ) {
    delete s.lastSuggestions;
    delete s.lastSearch;
    delete s.suggestionId;
    delete s.pendingConstraints;
    return {
      reply:
        "I can’t verify that restriction from the available menu labels. Could you check with the restaurant before ordering?",
    };
  }
  if (
    /^(hi|hey|hello|something nice|i.m hungry|food|something|anything)[.! ]*$/.test(
      t,
    ) ||
    !t
  )
    return {
      reply: "What sounds good today — a light snack, a full meal or dessert?",
    };
  const excludedNow = avoid(t);
  const id = p?.id || "me";
  const explicitDiet = diet(t);
  const removed = rememberLimit(
    s,
    id,
    excludedNow,
    explicitDiet === "nonveg" ? undefined : explicitDiet,
  );
  const limits = s.chatLimits?.diners?.[id];
  if (
    excludedNow.length &&
    !query(request.replace(/\b(?:eggs?|peanuts?|prawns?|crab|soy)\b/g, "")) &&
    !/\b(?:show|recommend|find|suggest|order|get|give|more|dinner|lunch|breakfast|under|food|meal|options|spicy|snack|dessert|something)\b/.test(
      t.replace(
        /\b(?:in|with|from) (?:my |our |the )?(?:food|meals?|dinner|lunch|order)\b/g,
        "",
      ),
    )
  ) {
    if (s.lastSearch?.filters.person_id === id) {
      s.lastSearch.changedExclusions = true;
      delete s.lastSuggestions;
    }
    return {
      reply:
        "I’ll exclude dishes that list " +
        limits.exclude.map((a) => a.replace("_", " ")).join(", ") +
        " for " +
        (p?.name || "you") +
        " for the rest of this chat." +
        removed,
      trace: ["Update chat preferences"],
    };
  }
  const simple = query(request);
  const limit =
    t.match(
      /(?:under|below|within|max(?:imum)?|budget(?: of)?|less than)\s*(?:rs\.?|₹)?\s*(\d+)(?![\d ]*min)/,
    )?.[1] || t.match(/₹\s*(\d+)/)?.[1];
  const eta = t.match(/(\d+)\s*min/)?.[1];
  const mild = /\b(mild|milder|less spicy|not spicy|low spice)\b/.test(t);
  const spicy = !mild && /\b(spicy|teekha|tikha)\b/.test(t);
  const quantity =
    amount(
      t.match(
        /\b(?:add|order|get|bring|quantity) (\d+|one|two|three|four|five|six|ten)\b/,
      )?.[1] ||
        t.match(/\bfor (two|three|four|five|six|ten)\b/)?.[1] ||
        t.match(/^(\d+) (?=dosa|biryani|plate)/)?.[1],
    ) ||
    follow?.quantity ||
    1;
  if (quantity > 99) return { reply: "How many would you like, up to 99?" };
  const existing = cartRestaurantIds(s);
  const sameOnly =
    /\b(?:from (?:the )?same restaurant|only .*restaurants? (?:already )?in (?:my |the )?cart|only .*restaurants? i(?:'m| am) already ordering from)\b/.test(
      t,
    );
  if (sameOnly && !existing.size)
    return { reply: "Your cart is empty. Which restaurant should I use?" };
  const known =
    sameOnly ||
    more.test(t) ||
    simple ||
    follow ||
    usual ||
    limit ||
    eta ||
    spicy ||
    mild ||
    diet(t) ||
    p ||
    r ||
    avoid(t).length ||
    /\b(options|choices|recommendations|foods|meals|lunch|breakfast|dinner|snack|surprise|quick|fast|popular|cheap|recommend|hungry|meal|best|trending|nearby|light|food|comfort|filling|treat)\b/.test(
      t,
    );
  if (!known) {
    if (!sensitive && s.lastSuggestions?.length && !p)
      return discuss(s, original, discussionId);
    const { data, usage } = await infer(
      "clarify",
      original,
      undefined,
      context(s, id),
    );
    return {
      reply: data?.question?.endsWith("?")
        ? data.question
        : "Which dish or cuisine should I look for?",
      usage,
    };
  }
  const { data, usage } =
    !follow &&
    !sameOnly &&
    !usual &&
    (t.length > 55 ||
      /\b(craving|comfort|refreshing|filling|protein|treat)\b/.test(t))
      ? await infer("search", original, undefined, context(s, id))
      : {};
  const person_id = p?.id || "me",
    target = p || s.profile;
  const learned = usual
    ? insights(s).filter((entry) => entry.person_id === person_id)
    : [];
  const repeat = /\b(repeat|reorder)\b/.test(t);
  const lastItems = repeat
    ? s.orders
        .find(
          (o) =>
            !o.cancelled &&
            o.items.some((item) => item.person_id === person_id),
        )
        ?.items.filter((item) => item.person_id === person_id)
    : [];
  const preferred = repeat
    ? lastItems?.map((item) => dishName(item.name))
    : learned.map((entry) => entry.dish);
  if (usual && !preferred?.length)
    return {
      reply: repeat
        ? "I don’t have a previous order for this diner. What would you like?"
        : "I haven’t learned a usual dish for this diner yet. What would you like?",
    };
  const prior = follow?.filters ?? {};
  const active = s.constraints?.diners?.[person_id] ?? {};
  const minimum = (...values) => {
    const numbers = values.filter(Number.isFinite);
    return numbers.length ? Math.min(...numbers) : undefined;
  };
  const max_total = minimum(
    limit ? Number(limit) : undefined,
    follow?.max_total,
    s.constraints?.max_total,
  );
  const remaining = (max_total ?? s.profile.budget) - run(s, "view_cart").total;
  const diets = [diet(t), prior.diet, active.diet, limits?.diet, data?.diet];
  const filters = {
    person_id,
    query:
      simple ||
      (follow?.changedExclusions ||
      /\b(?:more food|something else|other food|different food|anything else|what else)\b/.test(
        t,
      )
        ? ""
        : prior.query) ||
      query(data?.query || ""),
    diet: ["jain", "veg", "eggetarian"].find((d) => diets.includes(d)),
    exclude: unique([
      ...(limits?.exclude ?? []),
      ...(prior.exclude ?? []),
      ...(active.exclude ?? []),
      ...avoid(t),
      ...(Array.isArray(data?.exclude)
        ? data.exclude.filter((a) => allergens.includes(a))
        : []),
    ]),
    max_price: Math.max(
      0,
      Math.floor(
        minimum(remaining, limit ? undefined : data?.max_price || undefined) /
          quantity,
      ),
    ),
    max_eta: minimum(
      eta ? Number(eta) : data?.max_eta || undefined,
      prior.max_eta,
      s.constraints?.max_eta,
    ),
    min_spice: spicy
      ? 4
      : mild
        ? undefined
        : (prior.min_spice ?? (data?.min_spice || undefined)),
    max_spice: minimum(
      mild ? 2 : spicy ? undefined : data?.max_spice || undefined,
      prior.max_spice,
      active.max_spice,
    ),
  };
  if (/\begg\b/.test(request) && !filters.exclude.includes("egg"))
    filters.query += " egg";
  const cheaper = /\b(cheaper|less expensive)\b/.test(t);
  const faster = /\b(faster|quicker)\b/.test(t);
  const byPrice = cheaper || /\b(cheap|cheapest|budget|value)\b/.test(t);
  const byTime = faster || /\b(quick|fast|fastest|soon)\b/.test(t);
  const anyRestaurant =
    /\b(?:regardless of (?:the )?restaurant|from any restaurant|ignore (?:the |my )?cart)\b/.test(
      t,
    );
  const preferCart =
    s.profile.order_optimization !== false &&
    !byPrice &&
    !byTime &&
    !r &&
    !usual &&
    !sameOnly &&
    !anyRestaurant;
  const locations = run(s, "search_restaurants", filters)
    .restaurants.filter(
      (loc) => (!r || r.id === loc.id) && (!sameOnly || existing.has(loc.id)),
    )
    // Keep Explore sorting out of tie-breaks for explicit price/time requests.
    .sort((a, b) => catalogueOrder.get(a.id) - catalogueOrder.get(b.id));
  trace.push("search_restaurants");
  const terms = filters.query.split(/\s+/).filter(Boolean);
  const candidates = locations
    .flatMap(
      (loc) => run(s, "get_menu", { ...filters, restaurant_id: loc.id }).items,
    )
    .filter((d) => {
      if (usual && !preferred.includes(dishName(d.name))) return false;
      const cuisine = restaurants
        .find((r) => r.id === d.restaurant_id)
        .cuisine.toLowerCase();
      if (
        !terms.every(
          (word) =>
            d.name.toLowerCase().split(/\W+/).includes(word) ||
            (word !== "biryani" && cuisine.split(" ").includes(word)),
        )
      )
        return false;
      if (!follow?.first) return true;
      if (cheaper && d.price >= follow.first.price) return false;
      if (faster && d.eta >= follow.first.eta) return false;
      if (mild && d.spice_level >= follow.first.spice_level) return false;
      return !follow.ids.includes(d.id);
    });
  if (locations.length) trace.push("get_menu");
  const favorite = query(target.likes || "")
    .split(" ")
    .filter(Boolean);
  const ranked = candidates.map((d) => {
    const cuisine = restaurants.find((r) => r.id === d.restaurant_id).cuisine;
    const likes = favorite.some((w) =>
      (d.name + " " + cuisine).toLowerCase().includes(w),
    );
    const learnedDish = learned.find(
      (entry) => entry.dish === dishName(d.name),
    );
    const taste = /\b(mild|less spicy|not spicy)\b/i.test(target.likes)
      ? -d.spice_level
      : /\bspicy\b/i.test(target.likes)
        ? d.spice_level
        : 0;
    const consolidated = preferCart && existing.has(d.restaurant_id);
    const score = byPrice
      ? -d.price
      : byTime
        ? -d.eta
        : (likes ? 10 : 0) +
          (learnedDish?.confidence ?? 0) * 2 +
          taste +
          d.rating -
          d.price / 1000 -
          d.eta / 150;
    const excluded = unique([...filters.exclude, ...target.allergens]);
    const reasons = [
      consolidated && "From a restaurant already in your cart",
      likes && "Matches a saved favourite",
      learnedDish?.label,
      follow?.first &&
        cheaper &&
        "Saves ₹" +
          (follow.first.price - d.price) * quantity +
          " vs the first pick",
      follow?.first &&
        faster &&
        follow.first.eta - d.eta + " min faster than the first pick",
      d.jain_friendly && d.veg_type === "veg"
        ? "Jain-friendly"
        : d.veg_type === "veg" && "Vegetarian",
      excluded.length &&
        "No listed " + excluded.map((a) => a.replace("_", " ")).join(", "),
      "Spice " + d.spice_level + "/5",
      "₹" + (remaining - d.price * quantity) + " left after adding " + quantity,
      filters.max_eta && "Within " + filters.max_eta + " min estimate",
    ].filter(Boolean);
    return {
      d,
      score,
      reasons,
      boosted: score + (consolidated ? cartBonus : 0),
    };
  });
  const best = ranked.reduce((a, b) => (!a || b.score > a.score ? b : a), null);
  ranked.sort((a, b) => b.boosted - a.boosted);
  const seen = new Set();
  const picks = ranked
    .filter(({ d }) => {
      const key = dishName(d.name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
  // A single dish may be sold by several restaurants. Keep a comparison
  // when consolidation displaced the otherwise best option.
  if (picks.length === 1 && best !== picks[0]) picks.push(best);
  const items = picks.map(({ d, reasons }) => ({
    ...d,
    person_id,
    quantity,
    reasons,
  }));
  if (p) s.lastPersonId = p.id;
  if (items.length || !follow || avoid(t).length || diet(t) || eta || limit) {
    delete s.focusDish;
    delete s.factTopic;
    delete s.discussion;
    s.lastSuggestions = items;
    s.lastSearch = {
      filters,
      max_total,
      quantity,
      restaurant_id: r?.id,
      first: items[0],
      ids: unique([
        ...(follow?.ids || []),
        ...items.map((item) => item.id),
      ]).slice(-60),
    };
    s.pendingConstraints = {
      max_total,
      max_eta: filters.max_eta,
      diners: {
        [person_id]: {
          diet: filters.diet,
          exclude: filters.exclude,
          max_spice: filters.max_spice,
        },
      },
    };
  }
  const forWhom = p ? " for " + p.name : "";
  if (!items.length)
    return {
      items,
      reply:
        "I couldn’t find a match" +
        forWhom +
        (sameOnly ? " from the restaurants in your cart in " : " in ") +
        s.profile.city +
        " within ₹" +
        filters.max_price * quantity +
        " and the dietary restrictions." +
        removed +
        (quantity > 1
          ? " A total above ₹2,000 will need an extra confirmation."
          : "") +
        " Would you like to try another dish?",
      trace,
      usage,
    };
  return {
    reply:
      "Here " +
      (items.length === 1 ? "is a match" : "are my picks") +
      forWhom +
      " in " +
      s.profile.city +
      (quantity > 1 ? " for " + quantity + " portions (prices per item)" : "") +
      "." +
      (preferCart && existing.has(items[0].restaurant_id)
        ? " The first pick is from " +
          items[0].restaurant +
          ", a restaurant already in your cart."
        : "") +
      removed +
      (target.allergens.length || filters.exclude.length
        ? " I excluded dishes listing " +
          unique([...target.allergens, ...filters.exclude])
            .map((a) => a.replace("_", " "))
            .join(", ") +
          ". Cross-contact isn’t verified."
        : ""),
    items,
    trace,
    usage,
  };
}
