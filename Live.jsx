import React, { useEffect, useState } from "react";
import { Bell, Check, Clock3 } from "lucide-react";
const time = (t) =>
  new Date(t).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });

// Fetch streaming supports Authorization without putting the session in a URL.
export function useUpdates(state, set, watch) {
  const token = state && localStorage.twiggy;
  const active =
    watch ||
    state?.reminder ||
    state?.orders.some((o) => !["DELIVERED", "CANCELLED"].includes(o.status));
  const [mode, modeTo] = useState("");
  useEffect(() => {
    if (!token || !active) return;
    const controller = new AbortController();
    const { signal } = controller,
      headers = { Authorization: "Bearer " + token };
    let retry;
    function update({ orders, due }) {
      if (signal.aborted || token !== localStorage.twiggy) return;
      const byId = new Map(orders.map((x) => [x.order_id, x]));
      set((prev) => ({
        ...prev,
        due,
        orders: prev.orders.map((o) => {
          const latest = byId.get(o.order_id);
          return !latest ||
            o.status === "CANCELLED" ||
            latest.timeline.length < o.timeline.length
            ? o
            : { ...o, ...latest };
        }),
      }));
    }
    async function listen() {
      let timer;
      const timeout = () => {
        clearTimeout(timer);
        timer = setTimeout(() => connection.abort(), 23000);
      };
      const connection = new AbortController();
      try {
        timeout();
        const response = await fetch("/api/events", {
          headers,
          signal: AbortSignal.any([signal, connection.signal]),
        });
        if (!response.ok) throw Error();
        const reader = response.body
          .pipeThrough(new TextDecoderStream())
          .getReader();
        let buffer = "";
        while (!signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          timeout();
          buffer += value;
          const parts = buffer.split("\n\n");
          buffer = parts.pop();
          for (const part of parts)
            if (part.startsWith("data: ")) {
              update(JSON.parse(part.slice(6)));
              modeTo("Live updates");
            }
        }
      } catch {
      } finally {
        clearTimeout(timer);
        connection.abort();
      }
      if (signal.aborted) return;
      modeTo("Reconnecting…");
      try {
        const response = await fetch("/api/state", {
          method: "POST",
          headers,
          signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
        });
        if (response.ok) update(await response.json());
      } catch {}
      if (!signal.aborted) retry = setTimeout(listen, 5000);
    }
    listen();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [token, !!active]);
  return mode;
}
export function Assistant({ s, act, busy }) {
  const [days, change] = useState(s.reminder?.days || [1, 2, 3, 4, 5]);
  const [notice, saved] = useState("");
  return (
    <>
      <h3>Meal reminders</h3>
      <p>
        Get a suggestion in Twiggy when it’s time to eat. Open the app within 90
        minutes of the scheduled time. You always confirm checkout.
      </p>
      {s.reminder && (
        <small>
          Active · {s.reminder.meal} at {s.reminder.time} IST
        </small>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          act(
            "reminder",
            { ...Object.fromEntries(new FormData(e.target)), days },
            () => saved("Reminder saved."),
          );
        }}
      >
        <div className="grid">
          <label>
            Meal
            <select name="meal" defaultValue={s.reminder?.meal || "Lunch"}>
              <option>Breakfast</option>
              <option>Lunch</option>
              <option>Dinner</option>
            </select>
          </label>
          <label>
            Time in India
            <input
              type="time"
              name="time"
              required
              defaultValue={s.reminder?.time || "12:30"}
            />
          </label>
        </div>
        <div className="wrap">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((name, i) => (
            <button
              className={"chip " + (days.includes(i) ? "on" : "")}
              key={name}
              type="button"
              aria-pressed={days.includes(i)}
              onClick={() => {
                change(
                  days.includes(i) ? days.filter((x) => x !== i) : [...days, i],
                );
                saved("");
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <button disabled={busy || !days.length} className="primary">
          <Bell />
          Save reminder
        </button>
      </form>
      {s.reminder && (
        <button
          onClick={() =>
            act("reminder", { disable: true }, () => saved("Reminder stopped."))
          }
        >
          Stop reminder
        </button>
      )}
      <small role="status">{notice}</small>
      <h3>Learn from my orders</h3>
      <p>
        Repeated dishes can influence suggestions for each diner. Turning this
        off clears learned preferences and keeps your order history and saved
        profiles.
      </p>
      <button
        className={"chip " + (s.learning ? "on" : "")}
        aria-pressed={s.learning}
        onClick={() => act("learning", { enabled: !s.learning })}
      >
        {s.learning && <Check />}
        {s.learning ? "Learning on" : "Learning off"}
      </button>
      {s.learning && (
        <>
          {s.insights?.length ? (
            s.insights.map((i) => (
              <div className="line" key={i.person_id + i.dish}>
                {i.label}
                <small>
                  Based on orders · {Math.round(i.confidence * 100)}% confidence
                </small>
              </div>
            ))
          ) : (
            <small>
              Patterns appear after two orders with the same dish within 90
              days.
            </small>
          )}
          <button
            onClick={() =>
              act("learning", { enabled: true, clear: true }, () =>
                saved("Learned preferences cleared."),
              )
            }
          >
            Clear learned preferences
          </button>
        </>
      )}
    </>
  );
}
export function Timeline({ o }) {
  const restaurants = [...new Set(o.items.map((d) => d.restaurant))];
  return (
    <>
      {o.status !== "CANCELLED" && o.status !== "DELIVERED" && (
        <small>
          <Clock3 size={13} /> Simulated arrival around {time(o.arrives)}
        </small>
      )}
      <details>
        <summary>
          Order timeline · {restaurants.length}{" "}
          {restaurants.length === 1 ? "restaurant" : "restaurants"}
        </summary>
        {restaurants.map((r) => (
          <small key={r}>
            {r} ·{" "}
            {o.items
              .filter((i) => i.restaurant === r)
              .map((i) => i.name)
              .join(", ")}
          </small>
        ))}
        <ol className="timeline">
          {o.timeline.map((t) => (
            <li key={t.stage}>
              {t.stage.toLowerCase().replaceAll("_", " ")}{" "}
              {t.at && <time>{time(t.at)}</time>}
            </li>
          ))}
        </ol>
      </details>
    </>
  );
}
