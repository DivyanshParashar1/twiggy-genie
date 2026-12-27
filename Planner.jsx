import React, { useState } from "react";
import { Check, Clock3, Users, Wallet } from "lucide-react";
import "./planner.css";

const allergens = [
  "peanut",
  "tree_nut",
  "dairy",
  "egg",
  "gluten",
  "soy",
  "shellfish",
];
function DinerOptions({ person, spec, update, party }) {
  return (
    <details className="meal-options">
      <summary>
        {party
          ? "Diet, spice & allergens"
          : person.name + " · " + (spec.quantity || 1) + "×"}{" "}
        · {spec.diet || person.diet}
        {!!spec.exclude?.length &&
          " · Excludes " + spec.exclude.join(", ").replaceAll("_", " ")}
        {spec.max_spice && " · Spice ≤ " + spec.max_spice}
      </summary>
      <small>
        Saved diet · {person.diet}
        {person.allergens.length > 0 &&
          " · Avoids " + person.allergens.join(", ")}
      </small>
      {!party && (
        <label>
          Prefer a dish or cuisine
          <input
            placeholder={person.likes || "Any dish"}
            maxLength={250}
            value={spec.likes || ""}
            onChange={(e) => update({ likes: e.target.value })}
          />
        </label>
      )}
      <div className="grid">
        {!party && (
          <label>
            Portions
            <select
              value={spec.quantity || 1}
              onChange={(e) => update({ quantity: +e.target.value })}
            >
              {Array.from({ length: 20 }, (_, i) => (
                <option key={i}>{i + 1}</option>
              ))}
            </select>
          </label>
        )}
        <label>
          Spice limit
          <select
            value={spec.max_spice || ""}
            onChange={(e) =>
              update({ max_spice: +e.target.value || undefined })
            }
          >
            <option value="">Any</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Additional diet for this meal
        <select
          value={spec.diet || ""}
          onChange={(e) => update({ diet: e.target.value || undefined })}
        >
          <option value="">Use saved diet</option>
          <option value="veg">Vegetarian</option>
          <option value="jain">Jain</option>
          <option value="eggetarian">Eggetarian</option>
        </select>
      </label>
      <label>Exclude listed allergens</label>
      <div className="wrap">
        {allergens.map((a) => {
          const saved = person.allergens.includes(a);
          const current = spec.exclude || [];
          const on = saved || current.includes(a);
          return (
            <button
              type="button"
              aria-pressed={on}
              disabled={saved}
              className={"chip " + (on ? "on" : "")}
              key={a}
              onClick={() =>
                update({
                  exclude: on
                    ? current.filter((v) => v !== a)
                    : [...current, a],
                })
              }
            >
              {on && <Check />}
              {a.replace("_", " ")}
            </button>
          );
        })}
      </div>
    </details>
  );
}

export default function Planner({
  state,
  call,
  initial,
  party,
  onApplied,
  onPeople,
}) {
  const [input, setInput] = useState(
    initial?.input ||
      (party
        ? { mode: "party" }
        : {
            diners: [{ person_id: "me" }],
            max_total: state.profile.budget,
          }),
  );
  const [result, show] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const people = [{ ...state.profile, id: "me" }, ...state.people];
  const change = (patch) => {
    setInput({ ...input, ...patch });
    show(null);
    setMessage("");
  };
  async function submit(id) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (id) {
        await call("apply_plan", { plan_id: id });
        show(null);
        setMessage("Basket added. Review your cart before checkout.");
        onApplied?.();
      } else {
        const data = await call("plan", input);
        show(data.planning);
      }
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="meal-planner">
      {party ? (
        <p>
          Plan a shared menu for 2–99 people. Everyone gets one savoury portion,
          with dessert if you choose.
        </p>
      ) : (
        <p>
          Build a fresh basket with one savoury dish per person. Saved diets and
          allergies still apply. Expand each diner to adjust portions and
          preferences.
        </p>
      )}
      {party && result?.plans?.length ? (
        <button className="chip" onClick={() => change({})}>
          Edit party details
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <fieldset disabled={busy}>
            {party ? (
              <>
                <legend>
                  <Users size={16} /> How many people are coming?
                </legend>
                <input
                  aria-label="Party size"
                  type="number"
                  min="2"
                  max="99"
                  required
                  placeholder="Include yourself"
                  value={input.guests ?? ""}
                  onChange={(e) =>
                    change({ guests: +e.target.value || undefined })
                  }
                />
                <label>
                  Any favourite dishes or cuisines?
                  <input
                    placeholder="Optional · dosa, paneer, Chinese"
                    maxLength={250}
                    value={input.likes || ""}
                    onChange={(e) => change({ likes: e.target.value })}
                  />
                </label>
                <small>
                  Favourites guide the menu. Set restrictions for everyone
                  below. Your saved diet and allergens always apply.
                </small>
                <DinerOptions
                  party
                  person={state.profile}
                  spec={input}
                  update={change}
                />
              </>
            ) : (
              <>
                <legend>
                  <Users size={16} /> Who’s eating?
                </legend>
                <div className="wrap">
                  {people.map((p) => {
                    const selected = input.diners.some(
                      (d) => d.person_id === p.id,
                    );
                    return (
                      <button
                        className={"chip " + (selected ? "on" : "")}
                        type="button"
                        key={p.id}
                        aria-pressed={selected}
                        disabled={!selected && input.diners.length >= 12}
                        onClick={() =>
                          change({
                            diners: selected
                              ? input.diners.filter((d) => d.person_id !== p.id)
                              : [...input.diners, { person_id: p.id }],
                          })
                        }
                      >
                        {selected && <Check />}
                        {p.id === "me" ? "Me" : p.name}
                      </button>
                    );
                  })}
                </div>
                <small>Choose up to 12 diners.</small>
                <button type="button" onClick={onPeople} className="swap">
                  Manage diners in My people
                </button>
                {input.diners.map((d) => {
                  const p = people.find((v) => v.id === d.person_id);
                  return (
                    p && (
                      <DinerOptions
                        key={p.id}
                        person={p}
                        spec={d}
                        update={(patch) =>
                          change({
                            diners: input.diners.map((v) =>
                              v === d ? { ...v, ...patch } : v,
                            ),
                          })
                        }
                      />
                    )
                  );
                })}
              </>
            )}
            <div className={party ? "" : "grid"}>
              <label>
                Total budget (₹)
                <input
                  type="number"
                  min="1"
                  max="1000000"
                  required
                  value={input.max_total ?? ""}
                  onChange={(e) =>
                    change({ max_total: +e.target.value || undefined })
                  }
                />
              </label>
              {!party && (
                <label>
                  ETA limit (min)
                  <input
                    type="number"
                    min="1"
                    max="1440"
                    placeholder="Any"
                    value={input.max_eta ?? ""}
                    onChange={(e) =>
                      change({ max_eta: +e.target.value || undefined })
                    }
                  />
                </label>
              )}
            </div>
            <label className="meal-dessert">
              <input
                type="checkbox"
                checked={!!input.dessert}
                onChange={(e) => change({ dessert: e.target.checked })}
              />{" "}
              Include a dessert per portion
            </label>
            <button
              disabled={!party && !input.diners.length}
              className="primary"
            >
              {party ? "Plan my party" : "Compare baskets"}
            </button>
          </fieldset>
        </form>
      )}
      <div aria-live="polite">
        {message && <div className="notice">{message}</div>}
        {result && !result.plans?.length && (
          <div className="notice">{result.reply}</div>
        )}
        {!!result?.plans?.length && (
          <>
            <small>
              {!party && "Best match weighs ratings and preferred words. "}
              Prices exclude fees. ETAs are estimates. Listed allergens checked,
              cross-contact unknown.
            </small>
            {result.plans.map((p) => (
              <section key={p.plan_id}>
                <h3>
                  {p.label}
                  {party && " for " + input.guests}
                </h3>
                <div className="meal-meta">
                  <Wallet size={16} /> ₹{p.total} <Clock3 size={16} /> {p.eta}{" "}
                  min
                </div>
                <small>
                  {party &&
                    "₹" + (p.total / input.guests).toFixed(2) + " per guest · "}
                  {p.restaurant_count != null &&
                    `${p.restaurant_count} restaurant${p.restaurant_count === 1 ? "" : "s"} · `}
                  ₹{input.max_total - p.total} left in your budget
                </small>
                {!!p.unmatched?.length && (
                  <p className="notice">
                    Couldn’t fit these favourites into the menu ·{" "}
                    {p.unmatched.join(", ")}
                  </p>
                )}
                {p.items.map((item) => (
                  <div className="line" key={item.dish_id + item.person_id}>
                    <div className="row">
                      <b>
                        {item.course || item.for_name} · {item.quantity}×{" "}
                        {item.name}
                      </b>
                      <strong>₹{item.price * item.quantity}</strong>
                    </div>
                    <small>
                      {item.restaurant} · {item.eta} min
                    </small>
                    <small>{item.reasons.join(" · ")}</small>
                  </div>
                ))}
                {party && (
                  <div className="meal-options">
                    <b>Serving plan</b>
                    <p>
                      Allow about {p.eta + 15} minutes before serving, including
                      15 minutes to set up. Have {input.guests} plates ready and
                      label each dish.
                    </p>
                    {p.restaurant_count > 1 && (
                      <p>
                        Expect {p.restaurant_count} separate deliveries. Set out
                        the savouries when the last one arrives.
                      </p>
                    )}
                    {input.dessert && (
                      <span>
                        Keep the {input.guests} dessert portions for after the
                        meal.
                      </span>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={busy || !p.plan_id}
                  onClick={() => submit(p.plan_id)}
                >
                  {state.cart.items.length || state.cart.blocked
                    ? "Replace cart"
                    : "Add basket"}{" "}
                  · ₹{p.total}
                </button>
              </section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
