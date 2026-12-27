// Same prompts, output contracts, and inputs; alternate which strategy runs first.
import { infer, baseline } from "./models.js";
import { readFileSync } from "node:fs";
process.env.LLM_TIMEOUT_MS ||= "60000";
const intents = JSON.parse(
  readFileSync(new URL("./twiggy_genie_v1/intents.json", import.meta.url)),
);
const cases = [
  [
    "memory",
    "My friend Priya loves dosa",
    (d) =>
      /^priya$/i.test(d.name) &&
      /dosa/i.test(d.likes) &&
      !d.diet &&
      !d.allergens?.length,
  ],
  [
    "memory",
    "Ravi is vegetarian and allergic to peanuts",
    (d) =>
      /^ravi$/i.test(d.name) &&
      d.diet === "veg" &&
      d.allergens?.join() === "peanut",
  ],
  [
    "search",
    intents[0].text,
    (d) =>
      d.max_price === 300 &&
      d.max_eta === 30 &&
      d.diet === "veg" &&
      d.exclude?.includes("peanut") &&
      d.min_spice >= 4,
  ],
  [
    "search",
    intents[6].text,
    (d) =>
      d.max_price === 350 && d.diet === "veg" && d.exclude?.includes("dairy"),
  ],
  [
    "clarify",
    intents[3].text,
    (d) =>
      /food|cuisine|dish|crav|eat|taste|prefer|meal|budget/i.test(d.question),
  ],
  [
    "clarify",
    intents[10].text,
    (d) => /which|what|item|dish|two of/i.test(d.question),
  ],
];
const results = [];
for (const [i, [task, text, check]] of cases.entries()) {
  const row = { task, text };
  for (const strategy of i % 2 ? ["single", "routed"] : ["routed", "single"]) {
    const { data, usage } = await infer(
      task,
      text,
      strategy === "single" ? baseline : undefined,
    );
    row[strategy] = { ...usage, pass: Boolean(data && check(data)), data };
  }
  results.push(row);
}
function summarize(strategy) {
  const rows = results.map((row) => row[strategy]);
  const total = (key) =>
    rows.every((row) => Number.isFinite(row[key]))
      ? rows.reduce((v, row) => v + row[key], 0)
      : null;
  const complete = rows.every((row) => row.model !== "local rules");
  const pass = rows.filter((r) => r.pass).length;
  const cost = complete ? total("cost") : null;
  return {
    pass,
    cases: rows.length,
    complete,
    input: total("input"),
    output: total("output"),
    ms: total("ms"),
    usd: cost,
    usdPerPassingCase: pass && cost !== null ? cost / pass : null,
  };
}
const routed = summarize("routed"),
  single = summarize("single");
const savingsPercent =
  single.usd > 0 && routed.usd !== null
    ? (100 * (single.usd - routed.usd)) / single.usd
    : null;
console.log(
  JSON.stringify(
    {
      scope:
        "Extraction and clarification probes only. Heuristic checks, wall time includes model loading.",
      pricing:
        process.env.LLM_PROVIDER !== "ollama"
          ? "OpenRouter inference fees only. Voice and hosting excluded."
          : process.env.MODEL_PRICES
            ? "Configured rates per million tokens, unpriced local models count as zero API fees"
            : "Local API fees only, excludes hardware and electricity. Unknown remote pricing is null.",
      baseline,
      routed,
      single,
      savingsPercent,
      results,
    },
    null,
    2,
  ),
);
if (!routed.complete || !single.complete) process.exitCode = 1;
