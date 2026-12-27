import React, { useEffect, useState } from "react";
import { Activity, ListChecks, CircleCheck, CircleAlert } from "lucide-react";
import "./insights.css";

const pct = (n, total) =>
  total ? ((100 * n) / total).toFixed(1).replace(/\.0$/, "") + "%" : "—";
const date = (at) =>
  new Date(at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
function Metrics({ values }) {
  return (
    <dl>
      {Object.entries(values).map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Filter({ choices, value, change, label }) {
  return (
    <div className="wrap" role="group" aria-label={label}>
      {choices.map((choice) => (
        <button
          type="button"
          className={"chip" + (choice === value ? " on" : "")}
          aria-pressed={choice === value}
          key={choice}
          onClick={() => change(choice)}
        >
          {choice}
        </button>
      ))}
    </div>
  );
}

function Status({ ok }) {
  return ok ? (
    <CircleCheck aria-label="Passed" role="img" className="is-good" />
  ) : (
    <CircleAlert aria-label="Failed" role="img" className="is-bad" />
  );
}

function ActivityLog({ traces }) {
  const [kind, setKind] = useState("All");
  if (!traces.length)
    return (
      <p>
        Your activity will appear here when you ask Genie a question or update
        your cart.
      </p>
    );
  const times = traces
    .map((t) => t.ms)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const p95 = times[Math.ceil(times.length * 0.95) - 1];
  const rows = traces.filter(
    (row) =>
      kind === "All" || (kind === "Errors" ? !row.ok : row.action === "chat"),
  );
  return (
    <>
      <p>
        Recent requests for this account. A successful request can include a
        refusal or a clarifying question.
      </p>
      <Metrics
        values={{
          Requests: traces.length,
          Success: pct(traces.filter((t) => t.ok).length, traces.length),
          "P95 latency": times.length ? Math.ceil(p95) + " ms" : "—",
        }}
      />
      <Filter
        choices={["All", "Chat", "Errors"]}
        value={kind}
        change={setKind}
        label="Filter requests"
      />
      {!rows.length && <p>No matching requests.</p>}
      {rows.map((t) => (
        <details key={t.id}>
          <summary>
            <Status ok={t.ok} />
            <span>
              <b>{t.action.replaceAll("_", " ")}</b>
              <small>{date(t.at)}</small>
            </span>
            <span>{Math.round(t.ms)} ms</span>
          </summary>
          {!!t.steps?.length && (
            <ol>
              {t.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
          )}
          {t.model && (
            <small>
              {t.model} · {t.tokens ?? "Unknown"} tokens ·{" "}
              {Number.isFinite(t.cost)
                ? "$" + t.cost.toFixed(6)
                : "Cost unavailable"}
            </small>
          )}
          <small>Request {t.id}</small>
        </details>
      ))}
    </>
  );
}

function Results({ report }) {
  const [suite, setSuite] = useState("All");
  const [filter, setFilter] = useState("All cases");
  const [limit, setLimit] = useState(12);
  const suites = [...new Set(report.rows.map((r) => r.suite))];
  const rows = report.rows.filter((r) => suite === "All" || suite === r.suite);
  const passed = rows.filter((r) => r.ok).length;
  const visible = rows.filter((r) => filter === "All cases" || !r.ok);
  return (
    <>
      <p>
        Offline API checks from {date(report.at)}. Each case runs in a fresh
        account with model inference disabled. A correct refusal counts as a
        pass.
      </p>
      <label>
        Test suite
        <select
          value={suite}
          onChange={(e) => {
            setSuite(e.target.value);
            setLimit(12);
          }}
        >
          {["All", ...suites].map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <Metrics
        values={{
          Passed: passed + "/" + rows.length,
          "Pass rate": pct(passed, rows.length),
          Failed: rows.length - passed,
        }}
      />
      {suite === "All" && (
        <div className="suite-summary">
          {suites.map((name) => {
            const subset = rows.filter((r) => r.suite === name);
            const count = subset.filter((r) => r.ok).length;
            return (
              <button
                type="button"
                key={name}
                onClick={() => {
                  setSuite(name);
                  setLimit(12);
                }}
              >
                {name}
                <meter
                  min={0}
                  max={subset.length}
                  value={count}
                  aria-label={name + " passes"}
                />
                {count}/{subset.length}
              </button>
            );
          })}
        </div>
      )}
      <Filter
        choices={["All cases", "Failures"]}
        value={filter}
        change={(v) => {
          setFilter(v);
          setLimit(12);
        }}
        label="Filter checks"
      />
      {!visible.length && <p>No failures in this suite.</p>}
      {visible.slice(0, limit).map((r) => (
        <div key={r.suite + r.id} className="test-result">
          <Status ok={r.ok} />
          <div>
            <b>{r.text}</b>
            <small>
              {r.city} · {r.suite} {r.suite === "Competition" ? "#" + r.id : ""}{" "}
              {r.ms != null ? " · " + r.ms + " ms" : ""}
            </small>
            <small className={r.ok ? "is-good" : "is-bad"}>{r.outcome}</small>
          </div>
        </div>
      ))}
      {visible.length > limit && (
        <button
          type="button"
          className="chip"
          onClick={() => setLimit(limit + 20)}
        >
          Show more · {visible.length - limit} remaining
        </button>
      )}
    </>
  );
}

export default function Insights({ state }) {
  const [view, setView] = useState("Activity");
  const [report, setReport] = useState(null);
  useEffect(() => {
    const abort = new AbortController();
    fetch("/evaluation.json", { signal: abort.signal, cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw Error();
        return res.json();
      })
      .then((data) => {
        if (!Array.isArray(data.rows) || !data.rows.length) throw Error();
        setReport(data);
      })
      .catch(() => {
        if (!abort.signal.aborted) setReport(false);
      });
    return () => abort.abort();
  }, []);
  return (
    <section className="insights">
      <div className="insights-tabs">
        {[
          ["Activity", Activity],
          ["Evaluation", ListChecks],
        ].map(([name, Icon]) => (
          <button
            type="button"
            key={name}
            aria-pressed={name === view}
            onClick={() => setView(name)}
          >
            <Icon />
            {name}
          </button>
        ))}
      </div>
      {view === "Activity" ? (
        <ActivityLog traces={state.traces ?? []} />
      ) : report ? (
        <Results report={report} />
      ) : (
        <p role="status">
          {report === false
            ? "Evaluation report unavailable."
            : "Loading report…"}
        </p>
      )}
    </section>
  );
}
