import Planner from "./Planner.jsx";
import Insights from "./Insights.jsx";
import { Assistant, Timeline, useUpdates } from "./Live.jsx";
import { PartyPopper, Activity, CalendarClock, ChefHat } from "lucide-react";
import { useVoice } from "./Voice.jsx";
import React, { useState as use, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Plus,
  Minus,
  ArrowUp,
  ArrowUpRight,
  ShoppingBag,
  MapPin,
  ChevronDown,
  ChevronRight,
  PanelLeft,
  UsersRound,
  ReceiptText,
  ChartNoAxesCombined,
  Utensils,
  Menu,
  X,
  UserRound,
  Trash2,
  LogOut,
} from "lucide-react";
import "@fontsource-variable/dm-sans";

import "./style.css";
const cities = ["Bengaluru", "Pune", "Chennai", "Delhi", "Hyderabad", "Mumbai"];
const diets = {
  nonveg: "No diet restriction",
  veg: "Vegetarian",
  eggetarian: "Eggetarian",
  jain: "Jain",
};
const blank = { name: "", diet: "nonveg", likes: "", notes: "", allergens: [] };
const prompts = [
  ["Something spicy", "Find me a spicy dinner"],
  ["Under ₹300", "Find a meal under ₹300"],
  ["Plan a party", "Plan a party"],
];
const Count = ({ n, change }) => (
  <span className="step">
    <button onClick={() => change(n - 1)}>
      <Minus />
    </button>
    {n}
    <button onClick={() => change(n + 1)}>
      <Plus />
    </button>
  </span>
);
function Editor({ start, save, self }) {
  const [p, set] = use(start);
  const field = (k) => ({
    value: p[k] ?? "",
    onChange: (e) =>
      set({
        ...p,
        [k]: k === "budget" ? Number(e.target.value) : e.target.value,
      }),
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save(p);
      }}
    >
      <label>
        Name
        <input required placeholder="Name or relationship" {...field("name")} />
      </label>
      {self && (
        <>
          <label>
            City
            <select {...field("city")}>
              {cities.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            Delivery address
            <input {...field("address")} />
          </label>
          <label>
            Default budget (₹)
            <input required min="1" type="number" {...field("budget")} />
          </label>
          <label className="row optimization-setting">
            <span>
              <span id="optimization-label">Order optimization</span>
              <small id="optimization-hint">
                Prefer restaurants already in your cart and compare meal plans
                that use fewer restaurants.
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-labelledby="optimization-label"
              aria-describedby="optimization-hint"
              checked={p.order_optimization !== false}
              onChange={(e) =>
                set({ ...p, order_optimization: e.target.checked })
              }
            />
          </label>
        </>
      )}
      <label>
        Diet
        <select {...field("diet")}>
          {Object.entries(diets).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label>Allergens</label>
      <div className="wrap">
        {[
          "peanut",
          "tree_nut",
          "dairy",
          "egg",
          "gluten",
          "soy",
          "shellfish",
        ].map((a) => (
          <button
            type="button"
            className={"chip " + (p.allergens.includes(a) ? "on" : "")}
            key={a}
            onClick={() =>
              set({
                ...p,
                allergens: p.allergens.includes(a)
                  ? p.allergens.filter((v) => v !== a)
                  : [...p.allergens, a],
              })
            }
          >
            {a.replace("_", " ")}
          </button>
        ))}
      </div>
      <label>
        Likes
        <input {...field("likes")} placeholder="Dosa, mild spice…" />
      </label>
      <label>
        Notes
        <input {...field("notes")} />
      </label>
      <button className="primary">Save {self ? "profile" : "person"}</button>
    </form>
  );
}
function Costs({ usage }) {
  const [b, set] = use(),
    [rates, rate] = use([0.02, 0.15, 0.05, 0.24]);
  useEffect(() => {
    fetch("/benchmark.json")
      .then((r) => r.json())
      .then(set)
      .catch(() => {});
  }, []);
  const total = usage.reduce((n, v) => n + (v.cost ?? 0), 0);
  const estimate = (k) =>
    b.results.reduce((n, row) => {
      const v = row[k],
        i = v.model === b.baseline ? 2 : 0;
      return n + (v.input * rates[i] + v.output * rates[i + 1]) / 1e6;
    }, 0);
  return (
    <>
      <h3>Recent LLM activity</h3>
      <p>
        {usage.length} tasks ·{" "}
        {usage.some((u) => u.cost == null)
          ? "Unpriced usage"
          : "$" + total.toFixed(6) + " API fees"}
      </p>
      {usage
        .slice(-5)
        .reverse()
        .map((v, i) => (
          <div className="row line" key={i}>
            <div>
              {v.task}
              <small>
                {v.model}
                {v.fallback ? " · fallback" : ""}
              </small>
            </div>
            <small>
              {v.input == null || v.output == null
                ? "Unknown"
                : v.input + v.output}{" "}
              tokens · {v.ms} ms
            </small>
          </div>
        ))}
      <h3>Routed vs single model</h3>
      {!b ? (
        <p>Run the paired benchmark to see results here.</p>
      ) : (
        <>
          <p>
            {b.baseline.startsWith("qwen2.5:")
              ? "Historical local Ollama run. "
              : "OpenRouter benchmark. "}
            {b.scope}
          </p>
          {b.savingsPercent != null && (
            <div className="notice">
              <strong>
                {Math.abs(b.savingsPercent).toFixed(1)}%{" "}
                {b.savingsPercent >= 0 ? "lower" : "higher"} LLM cost
              </strong>
              <br />
              Routed ${b.routed.usd.toFixed(7)} · Single $
              {b.single.usd.toFixed(7)}
            </div>
          )}
          <table>
            <thead>
              <tr>
                <th>Strategy</th>
                <th>Passed</th>
                <th>Tokens</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {["routed", "single"].map((k) => (
                <tr key={k}>
                  <td>{k}</td>
                  <td>
                    {b[k].pass}/{b[k].cases}
                  </td>
                  <td>{b[k].input + b[k].output}</td>
                  <td>{(b[k].ms / 1000).toFixed(1)}s</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Baseline · {b.baseline}. {b.pricing}
          </p>
          <details>
            <summary>Compare individual tasks</summary>
            {b.results.map((row, i) => (
              <div className="line" key={i}>
                {row.text}
                {["routed", "single"].map((k) => (
                  <small key={k}>
                    {k} · {row[k].model} · {row[k].pass ? "Passed" : "Failed"} ·{" "}
                    {row[k].ms} ms
                  </small>
                ))}
              </div>
            ))}
          </details>
          <h3>Model pricing calculator</h3>
          <p>
            Illustrative USD rates per million tokens. Edit to model your
            provider’s pricing.
          </p>
          <div className="grid">
            {[
              "Small input",
              "Small output",
              "Baseline input",
              "Baseline output",
            ].map((v, i) => (
              <label key={i}>
                {v}
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={rates[i]}
                  onChange={(e) =>
                    rate(
                      rates.map((x, j) =>
                        j === i ? Math.max(0, +e.target.value) : x,
                      ),
                    )
                  }
                />
              </label>
            ))}
          </div>
          <div className="notice">
            Projected per 1,000 tasks at this mix
            <br />
            Routed ${((estimate("routed") * 1000) / b.routed.cases).toFixed(
              3,
            )}{" "}
            · Single $
            {((estimate("single") * 1000) / b.single.cases).toFixed(3)}
            {estimate("single") > 0 && (
              <b>
                {" "}
                {Math.abs(
                  100 - (100 * estimate("routed")) / estimate("single"),
                ).toFixed(1)}
                %{" "}
                {estimate("routed") <= estimate("single") ? "lower" : "higher"}
              </b>
            )}
          </div>
          {["routed", "single"].map((k) => (
            <small key={k}>
              {k} ·{" "}
              {b[k].pass
                ? "$" +
                  (estimate(k) / b[k].pass).toFixed(6) +
                  " projected per passing task"
                : "No passing tasks"}
            </small>
          ))}
        </>
      )}
      <small>LLM costs exclude Gnani voice and infrastructure.</small>
    </>
  );
}
function App() {
  const [s, set] = use(),
    [panel, open] = use(""),
    [messages, log] = use([]),
    [input, type] = use(""),
    [busy, wait] = use(false),
    [err, error] = use(""),
    [edit, person] = use(blank),
    [mobile, menu] = use(false),
    [collapsed, collapse] = use(false),
    [approve, confirm] = use(false),
    [results, list] = use([]),
    [filter, filterBy] = use(""),
    [who, select] = use("me");
  const chatId = useRef(),
    box = useRef(),
    bottom = useRef();
  async function api(action, body = {}) {
    const request = () =>
      fetch("/api/" + action, {
        signal: AbortSignal.timeout(action === "chat" ? 60000 : 15000),
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + localStorage.twiggy,
        },
        body: JSON.stringify(
          action === "chat" ? { ...body, chatId: chatId.current } : body,
        ),
      });
    let r;
    try {
      r = await request();
    } catch (e) {
      if (action !== "place_order") throw e;
      r = await request();
    }
    if (r.status === 401 && (action === "state" || action === "new_chat"))
      return api("guest");
    const data = await r.json();
    if (!r.ok) throw Error(data.error || "Please try again");
    if (data.token) localStorage.twiggy = data.token;
    if (data.token || action === "new_chat" || body.new_chat)
      chatId.current = data.chatId;
    if (data.profile) set(data);
    return data;
  }
  async function act(action, body = {}, next) {
    if (busy) return;
    wait(true);
    error("");
    try {
      const r = await api(action, body);
      next?.(r);
    } catch (e) {
      if (action === "preview_order") await api("state").catch(() => {});
      if (action === "place_order") {
        try {
          const latest = await api("state");
          if (
            latest.orders.some((o) => o.checkout_id === body.confirmation_id)
          ) {
            show("Orders");
            return;
          }
          show("Cart");
        } catch {
          error("Connection lost. Check Orders before placing again.");
          return;
        }
      }
      error(e.message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    act(localStorage.twiggy ? "new_chat" : "guest");
  }, []);
  const connection = useUpdates(s, set, panel === "Orders");
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);
  const voice = useVoice({ api, log, error, busy, wait });
  function show(v) {
    voice.stop();
    error("");
    menu(false);
    open(v);
    confirm(false);
  }
  function explore() {
    show("Explore menu");
    filterBy("");
    select("me");
    act("search_restaurants", {}, (r) => list(r.result.restaurants));
  }
  function send(text) {
    if (!text.trim() || busy || voice.capture) return;
    if (
      /^(?:(?:please |help me )?plan (?:a |my |the )?party|party mode)[.!?]*$/i.test(
        text.trim(),
      )
    ) {
      type("");
      show("Party mode");
      return;
    }
    show("");
    type("");
    log((m) => [...m, { user: text }]);
    act("chat", { text }, (r) => log((m) => [...m, r.message]));
  }
  function fresh() {
    act("new_chat", {}, () => {
      log([]);
      type("");
      show("");
      box.current?.focus();
    });
  }
  if (!s) return <center>{err || "Starting Genie…"}</center>;
  const { profile: p, cart: c, people, orders, preview } = s;
  const cartRestaurants = new Set(c.items.map((d) => d.restaurant_id));
  const cartBadge = (id) =>
    p.order_optimization !== false &&
    cartRestaurants.has(id) && (
      <small className="cart-match">Restaurant in your cart</small>
    );
  const nav = [
    ["Party mode", PartyPopper],
    ["Meal planner", ChefHat],
    ["Explore menu", Utensils],
    ["Orders", ReceiptText],
    ["My people", UsersRound],
    ["My assistant", CalendarClock],
    ["Agent activity", Activity],
    ["AI costs", ChartNoAxesCombined],
  ];
  const add = (d) =>
    act(
      "add_to_cart",
      {
        suggestion_id: d.suggestion_id,
        dish_id: d.id,
        quantity: d.quantity || 1,
        person_id: d.person_id || "me",
      },
      () => show("Cart"),
    );
  const cards = (items) => (
    <div>
      {items.map((d) => (
        <div className="row line" key={d.id}>
          <div>
            <b>{d.name}</b>
            <small>
              {d.restaurant} · ★ {d.rating} · {d.eta} min
            </small>
            {cartBadge(d.restaurant_id)}
            <small>
              {d.veg_type} · Spice {d.spice_level}/5 ·{" "}
              {d.allergens.length
                ? d.allergens.join(", ")
                : "No listed allergens"}
            </small>
            {!!d.reasons?.length && (
              <details>
                <summary>Why this dish?</summary>
                {d.reasons.map((reason, i) => (
                  <small key={i}>{reason}</small>
                ))}
              </details>
            )}
            {d.person_id && d.person_id !== "me" && (
              <small>
                For{" "}
                {people.find((v) => v.id === d.person_id)?.name ||
                  "saved person"}
              </small>
            )}
          </div>
          {d.suggestion_id && d.suggestion_id !== s.suggestionId ? (
            <small>₹{d.price} · Expired</small>
          ) : (
            <button
              className="add"
              disabled={busy}
              onClick={() => add(d)}
              aria-label={`Add ${d.quantity || 1} × ${d.name} to cart for ₹${d.price * (d.quantity || 1)}`}
            >
              <Plus /> Add{d.quantity > 1 ? " × " + d.quantity : ""} · ₹
              {d.price * (d.quantity || 1)}
            </button>
          )}
        </div>
      ))}
    </div>
  );
  const composer = (
    <form
      className="composer"
      onKeyDown={(e) => {
        if (e.key === "Escape") voice.stop();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        send(input);
      }}
    >
      {voice.feedback}
      <textarea
        hidden={voice.capture}
        rows="2"
        ref={box}
        value={input}
        onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send(input);
          }
        }}
        placeholder="Tell Genie what you’re in the mood for…"
        maxLength={1500}
      />
      <div className="row">
        <button type="button" className="chip" onClick={() => show("Profile")}>
          <UserRound />
          <span>{p.name === "Guest" ? "Preferences" : p.name}</span>
          <ChevronDown />
        </button>
        <div className="row">
          {voice.controls}
          <button
            hidden={voice.capture}
            disabled={busy || !input.trim()}
            className="send"
            aria-label="Send"
          >
            <ArrowUp />
          </button>
        </div>
      </div>
    </form>
  );
  return (
    <div
      className={
        "shell " + (collapsed ? "collapsed " : "") + (mobile ? "mobile" : "")
      }
    >
      {mobile && <div className="shade" onClick={() => menu(false)} />}
      <aside>
        <div className="row brand">
          <span>
            <img src="/genie.svg" />
            Twiggy <em>Genie</em>
          </span>
          <button
            aria-label="Collapse menu"
            onClick={() => (mobile ? menu(false) : collapse(true))}
          >
            <PanelLeft />
          </button>
        </div>
        <button className="new" onClick={fresh}>
          <Plus />
          New chat
        </button>
        {nav.map(([name, Icon]) => (
          <button
            className="nav"
            key={name}
            onClick={() => {
              if (name === "Explore menu") return explore();
              show(name);
              if (name === "Agent activity" || name === "Orders") act("state");
            }}
          >
            <Icon />
            {name}
          </button>
        ))}
        <div className="recent">
          <small>PEOPLE</small>
          {people.slice(0, 6).map((v) => (
            <button
              key={v.id}
              className="nav"
              onClick={() => {
                person(v);
                show("Edit person");
              }}
            >
              <span className="mini">{v.name[0]}</span>
              {v.name}
            </button>
          ))}
          <button
            className="nav muted"
            onClick={() => {
              person(blank);
              show("Add person");
            }}
          >
            <Plus />
            Add person
          </button>
        </div>
        <div className="grow" />
        <button className="row account" onClick={() => show("Profile")}>
          <span className="avatar">{p.name[0]}</span>
          <div>
            {p.name}
            <small>{s.guest ? "Set up your profile" : "My profile"}</small>
          </div>
          <ChevronRight />
        </button>
      </aside>
      <main>
        <header>
          <div className="row">
            <button
              aria-label="Open navigation"
              className="hamb"
              onClick={() => (innerWidth <= 800 ? menu(true) : collapse(false))}
            >
              <Menu />
            </button>
            <button onClick={() => show("Profile")}>
              <MapPin className="accent" />
              {p.city}
              <ChevronDown size={15} />
            </button>
          </div>
          <button className="cart" onClick={() => show("Cart")}>
            <ShoppingBag />
            Cart <span>{c.items.reduce((a, d) => a + d.quantity, 0)}</span>
          </button>
        </header>
        {orders[0] &&
          !["CANCELLED", "DELIVERED"].includes(orders[0].status) &&
          panel !== "Orders" && (
            <button
              className="row notice nudge"
              aria-live="polite"
              onClick={() => show("Orders")}
            >
              <span>
                Latest order ·{" "}
                {orders[0].status.toLowerCase().replaceAll("_", " ")}
              </span>
              Track order <ChevronRight />
            </button>
          )}
        {s.due && (
          <div className="row notice nudge" role="status">
            <span>
              {s.due.meal} time · {s.due.dish || "Find a meal"} under ₹
              {s.due.budget}?
            </span>
            <div className="row">
              <button
                onClick={() =>
                  act(
                    "plan",
                    {
                      diners: [{ person_id: "me", likes: s.due.dish }],
                      max_total: s.due.budget,
                    },
                    () => show("Meal planner"),
                  )
                }
              >
                See options <ArrowUpRight />
              </button>
              <button aria-label="Dismiss today" onClick={() => act("dismiss")}>
                <X />
              </button>
            </div>
          </div>
        )}
        {!messages.length ? (
          <section className="home">
            <img className="hero" src="/genie.svg" />
            <h1>
              What are you <i>craving?</i>
            </h1>
            <p>Ask Genie in English, Hindi or Hinglish.</p>
            {composer}
            <div className="tiles">
              {prompts.map(([title, text], i) => (
                <button
                  key={title}
                  onClick={() => (i === 2 ? show("Party mode") : send(text))}
                >
                  <ArrowUpRight />
                  <img
                    src={["/noodles.jpg", "/dosa.jpg", "/feast.jpg"][i]}
                    alt=""
                  />
                  <b>{title}</b>
                </button>
              ))}
            </div>
          </section>
        ) : (
          <section className="chat">
            <div className="scroll">
              {messages.map((m, i) =>
                m.user ? (
                  <div key={i} className="bubble">
                    {m.user}
                  </div>
                ) : (
                  <article key={i}>
                    <img src="/genie.svg" />
                    <div>
                      {m.reply}
                      {m.planner && (
                        <button
                          className="add"
                          onClick={() => show("Meal planner")}
                        >
                          Open meal planner <ArrowUpRight />
                        </button>
                      )}
                      {!!m.items?.length && cards(m.items)}
                      {!m.items?.length &&
                        !m.planner &&
                        i === messages.length - 1 && (
                          <div className="wrap">
                            {m.trace?.some((step) => step.endsWith("cart")) && (
                              <button
                                className="add"
                                onClick={() => show("Cart")}
                              >
                                View cart
                              </button>
                            )}
                            <button
                              className="add"
                              disabled={busy}
                              onClick={explore}
                            >
                              <Utensils /> Explore menu
                            </button>
                          </div>
                        )}
                      {!!m.trace?.length && (
                        <details>
                          <summary>Activity</summary>
                          {m.trace.map((v, j) => (
                            <small key={j}>{v}</small>
                          ))}
                        </details>
                      )}
                    </div>
                  </article>
                ),
              )}
              {busy && <p>Genie is working…</p>}
              <div ref={bottom} />
            </div>
            {composer}
          </section>
        )}
        <footer>
          Check listed allergens before ordering. Delivery times are estimates.
        </footer>
      </main>
      {panel && (
        <div
          className="shade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) show("");
          }}
        >
          <section className="drawer" key={panel}>
            <div className="row">
              <h2>{panel}</h2>
              <button aria-label="Close" onClick={() => show("")}>
                <X />
              </button>
            </div>
            {(panel === "Meal planner" || panel === "Party mode") && (
              <Planner
                state={s}
                call={api}
                party={panel === "Party mode"}
                initial={
                  (panel === "Party mode") ===
                  (s.planning?.input?.mode === "party")
                    ? s.planning
                    : null
                }
                onPeople={() => show("My people")}
                onApplied={() => show("Cart")}
              />
            )}
            {panel === "Agent activity" && <Insights state={s} />}
            {panel === "My assistant" && (
              <Assistant s={s} act={act} busy={busy} />
            )}
            {panel === "Swap dish" && (
              <>
                <p>
                  Replace one dish and keep the rest of your basket. Prices
                  below are updated basket totals.
                </p>
                {!s.options?.length && <p>No compatible replacements found.</p>}
                {s.options?.map((o) => (
                  <div key={o.plan_id} className="line">
                    <b>
                      {o.label} · {o.dish.name}
                    </b>
                    <small>
                      {o.dish.restaurant} · {o.dish.veg_type} · Spice{" "}
                      {o.dish.spice_level}/5
                    </small>
                    <small>
                      Listed allergens ·{" "}
                      {o.dish.allergens.join(", ") || "None listed"}
                    </small>
                    <p>
                      ₹{o.total} · {o.eta} min{" "}
                      {o.saving > 0
                        ? "· Save ₹" + o.saving
                        : o.saving < 0
                          ? "· Add ₹" + -o.saving
                          : ""}
                    </p>
                    <button
                      className="add"
                      onClick={() =>
                        act("apply_plan", { plan_id: o.plan_id }, () =>
                          show("Cart"),
                        )
                      }
                    >
                      Replace dish
                    </button>
                  </div>
                ))}
                <button onClick={() => show("Cart")}>Back to cart</button>
              </>
            )}
            {panel === "Profile" && (
              <>
                {s.guest ? (
                  <div className="row">
                    <button
                      className="add"
                      onClick={() => show("Create account")}
                    >
                      Create account
                    </button>
                    <button onClick={() => show("Sign in")}>Sign in</button>
                  </div>
                ) : (
                  <button
                    onClick={() =>
                      act("logout", {}, () => {
                        localStorage.removeItem("twiggy");
                        location.reload();
                      })
                    }
                  >
                    <LogOut />
                    Sign out
                  </button>
                )}
                <Editor
                  self
                  start={p}
                  save={(profile) =>
                    act("profile", { profile, new_chat: true }, () => {
                      log([]);
                      show("");
                    })
                  }
                />
                <button className="nav" onClick={() => show("My people")}>
                  <UsersRound />
                  My people ({people.length})
                </button>
              </>
            )}
            {["Sign in", "Create account"].includes(panel) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  act(
                    panel === "Sign in" ? "login" : "signup",
                    Object.fromEntries(new FormData(e.target)),
                    () => {
                      log([]);
                      show("Profile");
                    },
                  );
                }}
              >
                <label>
                  Email
                  <input required type="email" name="email" />
                </label>
                <label>
                  Password
                  <input
                    required
                    type="password"
                    name="password"
                    minLength={8}
                  />
                </label>
                <button className="primary">{panel}</button>
              </form>
            )}
            {panel === "My people" && (
              <>
                <p>
                  Save separate food preferences for family and friends under
                  your profile.
                </p>
                {people.map((v) => (
                  <div key={v.id} className="line">
                    <div className="row">
                      <b>{v.name}</b>
                      <button
                        onClick={() => {
                          person(v);
                          show("Edit person");
                        }}
                      >
                        Edit
                      </button>
                    </div>
                    <small>
                      {[
                        diets[v.diet],
                        v.likes,
                        v.allergens.length
                          ? "Avoid " + v.allergens.join(", ")
                          : "",
                        v.notes,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                    <button
                      className="add"
                      onClick={() => send("Find lunch for " + v.name)}
                    >
                      Order for {v.name}
                    </button>
                  </div>
                ))}
                <button
                  className="primary"
                  onClick={() => {
                    person(blank);
                    show("Add person");
                  }}
                >
                  <Plus />
                  Add person
                </button>
                <p>Or tell Genie in chat</p>
                <button
                  className="notice"
                  onClick={() => {
                    show("");
                    type("My friend Priya loves dosa");
                    box.current?.focus();
                  }}
                >
                  “My friend Priya loves dosa” <ArrowUpRight />
                </button>
              </>
            )}
            {["Edit person", "Add person"].includes(panel) && (
              <>
                <Editor
                  start={edit}
                  save={(person) =>
                    act("person", { person }, () => show("My people"))
                  }
                />
                {edit.id && (
                  <button
                    className="nav"
                    onClick={() =>
                      window.confirm(
                        "Forget this person and remove their cart items?",
                      ) &&
                      act("forget", { id: edit.id }, () => show("My people"))
                    }
                  >
                    <Trash2 />
                    Forget person
                  </button>
                )}
              </>
            )}
            {panel === "AI costs" && <Costs usage={s.usage} />}
            {panel === "Explore menu" && (
              <>
                <label>
                  Ordering for
                  <select
                    value={who}
                    onChange={(e) => {
                      select(e.target.value);
                      act(
                        "search_restaurants",
                        { person_id: e.target.value },
                        (r) => list(r.result.restaurants),
                      );
                    }}
                  >
                    <option value="me">Myself</option>
                    {people.map((v) => (
                      <option value={v.id} key={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </label>
                <input
                  placeholder="Filter restaurants or cuisine"
                  value={filter}
                  onChange={(e) => filterBy(e.target.value)}
                />
                {results
                  .filter((v) =>
                    (v.name + " " + v.cuisine)
                      .toLowerCase()
                      .includes(filter.toLowerCase()),
                  )
                  .map((r) => (
                    <button
                      key={r.id}
                      className="row line"
                      onClick={() =>
                        act(
                          "get_menu",
                          { person_id: who, restaurant_id: r.id },
                          (v) => {
                            list(
                              v.result.items.map((d) => ({
                                ...d,
                                person_id: who,
                              })),
                            );
                            show("Menu");
                          },
                        )
                      }
                    >
                      <div>
                        {r.name}
                        <small>
                          {r.cuisine} · ★ {r.rating} · From ₹{r.from_price}
                        </small>
                        {cartBadge(r.id)}
                      </div>
                      <ChevronRight />
                    </button>
                  ))}
              </>
            )}
            {panel === "Menu" && cards(results)}
            {["Cart", "Review order"].includes(panel) &&
              (!c.items.length ? (
                c.blocked ? (
                  <>
                    <p className="notice">{c.blocked}</p>
                    {s.recovery ? (
                      <div>
                        {s.recovery.replacements.map((r, i) => (
                          <p key={i}>
                            {r.quantity} × {r.from} → {r.to} · {r.restaurant}
                          </p>
                        ))}
                        <button
                          className="add"
                          onClick={() =>
                            act("apply_plan", { plan_id: s.recovery.plan_id })
                          }
                        >
                          Apply replacements · ₹{s.recovery.total} ·{" "}
                          {s.recovery.eta} min
                        </button>
                      </div>
                    ) : (
                      <button className="add" onClick={() => act("recover")}>
                        Find compatible replacements
                      </button>
                    )}
                    <button
                      className="primary"
                      onClick={() => show("Meal planner")}
                    >
                      Build a new basket
                    </button>
                    <button onClick={() => act("clear_cart")}>
                      Clear unavailable items and basket
                    </button>
                  </>
                ) : (
                  <p>
                    Your cart is empty. Ask Genie for a meal to get started.
                  </p>
                )
              ) : (
                <>
                  {c.items.map((d) => (
                    <div className="row line" key={d.id + d.person_id}>
                      <div>
                        <b>{d.name}</b>
                        <small>
                          {d.restaurant} · For {d.for_name}
                        </small>
                        ₹{d.price * d.quantity}
                        {panel === "Cart" && (
                          <button
                            className="swap"
                            onClick={() =>
                              act(
                                "alternatives",
                                { dish_id: d.id, person_id: d.person_id },
                                () => show("Swap dish"),
                              )
                            }
                          >
                            Swap dish
                          </button>
                        )}
                      </div>
                      {panel === "Cart" ? (
                        <Count
                          n={d.quantity}
                          change={(quantity) =>
                            act("update_cart", {
                              person_id: d.person_id,
                              dish_id: d.id,
                              quantity,
                            })
                          }
                        />
                      ) : (
                        <b>× {d.quantity}</b>
                      )}
                    </div>
                  ))}
                  <h3>
                    Total ₹{c.total} · {c.eta} min
                  </h3>
                  <p>
                    {cartRestaurants.size} restaurant
                    {cartRestaurants.size === 1 ? "" : "s"} ·{" "}
                    {p.address || "City centre (simulation)"}, {p.city}
                  </p>
                  {s.constraints && (
                    <div>
                      {s.constraints.max_total != null && (
                        <small>Meal limit · ₹{s.constraints.max_total}</small>
                      )}
                      {s.constraints.max_eta != null && (
                        <small>
                          Delivery limit · {s.constraints.max_eta} min
                        </small>
                      )}
                      {Object.entries(s.constraints.diners || {}).map(
                        ([id, r]) => {
                          const summary = [
                            r.diet,
                            r.max_spice && "Spice ≤ " + r.max_spice,
                            r.exclude?.length
                              ? "Avoid " + r.exclude.join(", ")
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ");
                          return (
                            summary && (
                              <small key={id}>
                                {id === "me"
                                  ? p.name
                                  : people.find((v) => v.id === id)?.name}{" "}
                                · {summary}
                              </small>
                            )
                          );
                        },
                      )}
                    </div>
                  )}
                  <small>
                    Only listed allergens are checked. Cross-contact is unknown.
                  </small>
                  {panel === "Cart" && (
                    <button
                      onClick={() =>
                        window.confirm(
                          "Clear this basket and its meal limits?",
                        ) && act("clear_cart")
                      }
                    >
                      Clear basket
                    </button>
                  )}
                  {c.over_budget && (
                    <p className="notice">
                      Above your ₹{p.budget} budget. Confirming approves ₹
                      {c.total}.
                    </p>
                  )}
                  {panel === "Cart" ? (
                    <button
                      className="primary"
                      onClick={() =>
                        act("preview_order", {}, () => show("Review order"))
                      }
                    >
                      Review order
                    </button>
                  ) : (
                    <>
                      {approve && (
                        <p>
                          This order exceeds ₹2,000. Confirm again to proceed.
                        </p>
                      )}
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() =>
                          c.high_value && !approve
                            ? confirm(true)
                            : act(
                                "place_order",
                                {
                                  confirmation_id: preview?.confirmation_id,
                                  idempotency_key: preview?.confirmation_id,
                                  confirm_high_value: approve,
                                  confirm_budget: c.over_budget,
                                },
                                () => show("Orders"),
                              )
                        }
                      >
                        {approve ? "Confirm again" : "Yes, place order"} · ₹
                        {c.total}
                      </button>
                    </>
                  )}
                </>
              ))}
            {panel === "Orders" && (
              <>
                <small role="status">
                  {connection} · Simulated delivery in two minutes
                </small>
                {!orders.length && <p>No orders yet.</p>}
                {orders.map((o) => (
                  <div className="line" key={o.order_id}>
                    <b>
                      {o.status.replaceAll("_", " ")} · ₹{o.total}
                    </b>
                    <p>
                      {o.items
                        .map((d) => d.quantity + " × " + d.name)
                        .join(", ")}
                    </p>
                    <small>{new Date(o.created).toLocaleString()}</small>
                    <Timeline o={o} />
                    <button
                      onClick={() =>
                        (!c.items.length ||
                          window.confirm(
                            "Replace the current basket with this order?",
                          )) &&
                        act("repeat", { order_id: o.order_id }, () =>
                          show("Cart"),
                        )
                      }
                    >
                      Add again at current prices
                    </button>
                    {o.canCancel && (
                      <button
                        className="add"
                        onClick={() =>
                          act("cancel_order", { order_id: o.order_id })
                        }
                      >
                        Cancel order
                      </button>
                    )}
                  </div>
                ))}
              </>
            )}
          </section>
        </div>
      )}
      {err && (
        <button className="toast" onClick={() => error("")}>
          {err} <X />
        </button>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
