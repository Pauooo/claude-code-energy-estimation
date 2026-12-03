// End-to-end check of the shared side: fake api_request events in, exact
// counters, increments and every method's estimates out of Prometheus, no
// identity in storage, and a factor change that applies from then on only.
//
// Runs its own compose project (claude-energy-e2e) with a known test salt,
// so `down -v` only removes the e2e volume. Ports 3000, 4317, 4318 and 9090
// must be free (stop the regular stack first).
//
// CLI: node tools/e2e.ts [--keep]   (--keep leaves the stack running)

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { QUANTITIES, runMethods } from "../methods/index.ts";
import { UID as DASHBOARD_UID } from "./dashboard.ts";
import { FACTORS } from "./parity.ts";
import { REPO } from "./promtool.ts";
import { LEAKS, send, type FakeEvent } from "./send-events.ts";

export const PROMETHEUS = "http://127.0.0.1:9090";
export const TEST_SALT = "e2eTestSalt0123456789abcdef";
const PROJECT = "claude-energy-e2e";
const COMPOSE = join(REPO, "pipeline", "compose.yaml");
const POLL_MS = 4 * 60 * 1000;

const RAW_U1 = "e2e-raw-user-id-0001";
const RAW_U2 = "e2e-raw-user-id-0002";
const OPUS = "claude-opus-5-5";
const HAIKU = "claude-haiku-5-5";

export function userHash(salt: string, userId: string): string {
  return createHash("sha256").update(salt + userId).digest("hex");
}

export interface Sample {
  labels: Record<string, string>;
  value: number;
}

export async function query(expr: string): Promise<Sample[]> {
  const url = `${PROMETHEUS}/api/v1/query?query=${encodeURIComponent(expr)}`;
  const response = await fetch(url);
  const body = (await response.json()) as {
    status: string;
    error?: string;
    data: { result: { metric: Record<string, string>; value: [number, string] }[] };
  };
  if (body.status !== "success") throw new Error(`query failed: ${expr}: ${body.error}`);
  return body.data.result.map((r) => ({ labels: r.metric, value: Number(r.value[1]) }));
}

async function allSeries(): Promise<Record<string, string>[]> {
  const url = `${PROMETHEUS}/api/v1/series?match[]=${encodeURIComponent('{__name__=~".+"}')}`;
  const body = (await (await fetch(url)).json()) as { data: Record<string, string>[] };
  return body.data;
}

function compose(...args: string[]): void {
  const result = spawnSync("docker", ["compose", "-f", COMPOSE, "-p", PROJECT, ...args], {
    stdio: "inherit",
    env: { ...process.env, USER_SALT: TEST_SALT },
  });
  if (result.status !== 0) throw new Error(`docker compose ${args.join(" ")} failed`);
}

let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    console.log(`ok   ${name}`);
  } else {
    failures++;
    console.log(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

async function single(expr: string): Promise<number | undefined> {
  const result = await query(expr);
  return result.length === 1 ? result[0].value : undefined;
}

/** Polls until every expression returns exactly one sample equal to its expected value. */
async function waitForValues(name: string, expected: [string, number][], tolerance = 0): Promise<void> {
  const deadline = Date.now() + POLL_MS;
  let last: (number | undefined)[] = [];
  while (Date.now() < deadline) {
    last = await Promise.all(expected.map(([expr]) => single(expr).catch(() => undefined)));
    if (last.every((v, i) => v !== undefined && Math.abs(v - expected[i][1]) <= tolerance)) {
      check(name, true);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  const detail = expected
    .map(([expr, want], i) => `\n    ${expr} = ${last[i]} (want ${want})`)
    .join("");
  check(name, false, detail);
}

function sameSet(actual: Iterable<string>, expected: string[]): boolean {
  const a = [...new Set(actual)].sort();
  const e = [...expected].sort();
  return a.length === e.length && a.every((v, i) => v === e[i]);
}

async function labelNames(metric: string): Promise<string[][]> {
  const url = `${PROMETHEUS}/api/v1/series?match[]=${encodeURIComponent(metric)}`;
  const body = (await (await fetch(url)).json()) as { data: Record<string, string>[] };
  return body.data.map((s) => Object.keys(s));
}

async function checkLabels(metric: string, expected: string[]): Promise<void> {
  const sets = await labelNames(metric);
  const bad = sets.filter((names) => !sameSet(names, expected));
  check(
    `${metric} label names are exactly ${expected.join(", ")}`,
    sets.length > 0 && bad.length === 0,
    sets.length === 0 ? "no series" : `got ${JSON.stringify(bad[0])}`,
  );
}

async function checkPrivacy(when: string): Promise<void> {
  const series = await allSeries();
  const text = JSON.stringify(series);
  const forbiddenValues = [...Object.values(LEAKS), RAW_U1, RAW_U2];
  const found = forbiddenValues.filter((v) => text.includes(v));
  check(`${when}: no series contains ${forbiddenValues.join(", ")}`, found.length === 0, `found ${found}`);
  const names = new Set(series.flatMap((s) => Object.keys(s)));
  const badNames = [...names].filter((n) => /session|email|account|organization|anthropic|terminal|user_id|user\.id/i.test(n));
  check(`${when}: no session, email, account, organization or anthropic label`, badNames.length === 0, `found ${badNames}`);
}

const GRAFANA = "http://127.0.0.1:3000";

/**
 * Every query of the provisioned dashboard returns data for the fake events,
 * and none returns a series with a user label (nothing per person). Range
 * targets run over the last hour at a 1m step, instant ones now.
 */
async function checkDashboard(): Promise<void> {
  let dash: { dashboard: { panels: { title: string; type: string; targets?: { expr: string; instant?: boolean }[] }[] } } | undefined;
  const deadline = Date.now() + POLL_MS;
  while (Date.now() < deadline && !dash) {
    const res = await fetch(`${GRAFANA}/api/dashboards/uid/${DASHBOARD_UID}`).catch(() => undefined);
    if (res?.ok) dash = await res.json();
    else await new Promise((r) => setTimeout(r, 2000));
  }
  check("Grafana serves the provisioned dashboard", !!dash);
  if (!dash) return;
  const vars: [RegExp, string][] = [
    [/\$__range/g, "1h"], [/\$__interval/g, "1m"], [/\$team/g, ".*"], [/\$model/g, ".*"],
    [/\$method/g, "watershed-hyperscaler"], [/\$cache/g, "discount"], [/\$engineers/g, "1"],
  ];
  const mayBeEmpty = /sonnet fallback/; // empty unless a model name has no known family
  const empty: string[] = [];
  const perPerson: string[] = [];
  let n = 0;
  for (const panel of dash.dashboard.panels) {
    for (const t of panel.targets ?? []) {
      n++;
      const expr = vars.reduce((e, [re, v]) => e.replace(re, v), t.expr);
      const end = Math.floor(Date.now() / 1000);
      const url = t.instant
        ? `${PROMETHEUS}/api/v1/query?query=${encodeURIComponent(expr)}`
        : `${PROMETHEUS}/api/v1/query_range?query=${encodeURIComponent(expr)}&start=${end - 3600}&end=${end}&step=60`;
      const body = (await (await fetch(url)).json()) as { status: string; data?: { result: { metric: Record<string, string> }[] } };
      const result = body.status === "success" ? body.data!.result : [];
      if (!result.length && !mayBeEmpty.test(panel.title)) empty.push(`${panel.title}: ${t.expr}`);
      if (result.some((r) => "user" in r.metric)) perPerson.push(`${panel.title}: ${t.expr}`);
    }
  }
  check(`all ${n} dashboard queries return data`, empty.length === 0, empty.join("\n"));
  check("no dashboard query returns a series per person", perPerson.length === 0, perPerson.join("\n"));
}

async function main(): Promise<void> {
  const keep = process.argv.includes("--keep");
  const h1 = userHash(TEST_SALT, RAW_U1);
  const h2 = userHash(TEST_SALT, RAW_U2);

  compose("down", "-v", "--remove-orphans");
  compose("up", "-d", "--wait");
  try {
    // 1. Two events for u1 (team as resource attribute, query_source "sdk"),
    //    one string-typed event without user, team or query_source, and one
    //    event for u2 with team as a log attribute and query_source "subagent".
    const u1: Omit<FakeEvent, "input" | "output" | "cache_write" | "cache_read"> = {
      user: RAW_U1, team: "t1", source: "sdk", model: OPUS,
    };
    await send([
      { ...u1, input: 1000, output: 50, cache_write: 300, cache_read: 90000 },
      { ...u1, input: 200, output: 10, cache_write: 0, cache_read: 1 },
    ], { retryMs: 60_000 });
    await send([{ model: OPUS, input: 7, output: 0, cache_write: 0, cache_read: 0 }], { asStrings: true });
    await send([{
      user: RAW_U2, team: "t2", teamOn: "log", source: "subagent", model: HAIKU,
      input: 11, output: 3, cache_write: 0, cache_read: 0,
    }]);

    // 2. Raw counters.
    const u1Sel = `user="${h1}",team="t1",tool="claude-code",source="main",model="${OPUS}"`;
    const unknownSel = `user="unknown",team="unknown",tool="claude-code",source="unknown",model="${OPUS}"`;
    const u2Sel = `user="${h2}",team="t2",tool="claude-code",source="subagent",model="${HAIKU}"`;
    await waitForValues("raw counters exact (u1 1200/60/300/90001, unknown 7, u2 11/3)", [
      [`claude_tokens_input{${u1Sel}}`, 1200],
      [`claude_tokens_output{${u1Sel}}`, 60],
      [`claude_tokens_cache_write{${u1Sel}}`, 300],
      [`claude_tokens_cache_read{${u1Sel}}`, 90001],
      [`claude_tokens_input{${unknownSel}}`, 7],
      [`claude_tokens_input{${u2Sel}}`, 11],
      [`claude_tokens_output{${u2Sel}}`, 3],
    ]);

    // 3. Increments.
    const inc = (sel: string, type: string) =>
      `sum(sum_over_time(ai_tokens_increment{${sel},token_type="${type}"}[1h]))`;
    await waitForValues("summed increments equal the raw counters", [
      [inc(u1Sel, "input"), 1200],
      [inc(u1Sel, "output"), 60],
      [inc(u1Sel, "cache_write"), 300],
      [inc(u1Sel, "cache_read"), 90001],
      [inc(unknownSel, "input"), 7],
      [inc(u2Sel, "input"), 11],
      [inc(u2Sel, "output"), 3],
    ]);

    const couch = (i: number, o: number, cw: number, cr: number) => (i * 390 + o * 1950 + cw * 490 + cr * 39) / 1e9;
    const couchExpr = `sum(sum_over_time(ai_estimate_increment{${u1Sel},method="couch",cache="default",quantity="kwh"}[1h]))`;
    await waitForValues("couch kWh for u1 matches the factors", [[couchExpr, couch(1200, 60, 300, 90001)]], 1e-12);

    // Every method, cache treatment and quantity for u1 equals runMethods();
    // a quantity a method does not cover has no series.
    const u1Counts = { [OPUS]: { input: 1200, output: 60, cache_write: 300, cache_read: 90001 } };
    const expected: [string, number][] = [];
    const absent: string[] = [];
    for (const cache of ["discount", "full"] as const) {
      for (const [method, r] of Object.entries(runMethods(u1Counts, { cache }))) {
        const label = method.startsWith("watershed-") ? cache : "default";
        if (label === "default" && cache === "full") continue;
        for (const q of QUANTITIES) {
          const e = `sum(sum_over_time(ai_estimate_increment{${u1Sel},method="${method}",cache="${label}",quantity="${q}"}[1h]))`;
          if (r[q] === undefined) absent.push(e);
          else expected.push([e, r[q]!]);
        }
      }
    }
    await waitForValues(`all ${expected.length} estimates for u1 equal methods/`, expected, 1e-12);
    const extra: string[] = [];
    for (const e of absent) if ((await query(e)).length) extra.push(e);
    check(`no series for the ${absent.length} quantities methods do not cover`, extra.length === 0, extra.join("\n"));

    // Hash and labels.
    const users = (await query("claude_tokens_input")).map((s) => s.labels.user);
    check(
      "user label is sha256(test salt + user.id), lowercase hex, or unknown",
      sameSet(users, [h1, h2, "unknown"]),
      `got ${JSON.stringify([...new Set(users)])}, want ${h1}, ${h2}, unknown`,
    );
    const rawLabels = ["__name__", "job", "instance", "user", "team", "tool", "source", "model", "collector_run"];
    for (const metric of ["claude_tokens_input", "claude_tokens_output", "claude_tokens_cache_write", "claude_tokens_cache_read"]) {
      await checkLabels(metric, rawLabels);
    }
    await checkLabels("ai_tokens_total", ["__name__", "user", "team", "tool", "source", "model", "token_type", "collector_run"]);
    await checkLabels("ai_tokens_increment", ["__name__", "user", "team", "tool", "source", "model", "token_type"]);
    await checkLabels("ai_estimate_increment", ["__name__", "user", "team", "tool", "source", "model", "method", "cache", "quantity"]);
    await checkPrivacy("before restart");
    await checkDashboard();

    // 4. Restart, then send immediately.
    compose("restart");
    await send([{ ...u1, input: 5000, output: 0, cache_write: 0, cache_read: 0 }], { retryMs: 180_000 });
    await waitForValues("after a restart, summed input increment for u1 is 6200", [[inc(u1Sel, "input"), 6200]]);
    await waitForValues("after a restart, couch kWh for u1 includes the new tokens", [
      [couchExpr, couch(6200, 60, 300, 90001)],
    ], 1e-12);
    const runs = await query(`count by (collector_run) (count_over_time(claude_tokens_input{${u1Sel}}[1h]))`);
    check("the restart started a new collector_run", runs.length === 2, `got ${runs.length} runs`);

    // 5. and 6. after the restart too.
    await checkLabels("claude_tokens_input", rawLabels);
    await checkPrivacy("after restart");

    // 7. A factor change applies from then on: double couch input, reload,
    //    send 1,000,000 input tokens. Earlier estimates stay as they were.
    const before = couch(6200, 60, 300, 90001);
    const factors = readFileSync(FACTORS, "utf8");
    try {
      writeFileSync(FACTORS, factors.replace("expr: vector(390)", "expr: vector(780)"));
      const reload = await fetch(`${PROMETHEUS}/-/reload`, { method: "POST" });
      check("Prometheus reloaded the rules", reload.ok, `status ${reload.status}`);
      await waitForValues("couch input factor is now 780", [
        ['ai_factor_wh_per_mtok{method="couch",token_type="input"}', 780],
      ]);
      await send([{ ...u1, input: 1_000_000, output: 0, cache_write: 0, cache_read: 0 }]);
      await waitForValues("new tokens use the new factor, earlier ones keep the old one", [
        [couchExpr, before + (1_000_000 * 780) / 1e9],
      ], 1e-12);
    } finally {
      writeFileSync(FACTORS, factors);
      await fetch(`${PROMETHEUS}/-/reload`, { method: "POST" }).catch(() => undefined);
    }
  } finally {
    if (keep) console.log(`stack left running (project ${PROJECT})`);
    else compose("down", "-v");
  }

  if (failures > 0) {
    console.log(`${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("all checks passed");
}

if (import.meta.main) {
  await main();
}
