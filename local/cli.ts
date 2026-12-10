#!/usr/bin/env node
/**
 * Your own Claude Code footprint, computed on this machine.
 *
 *   node local/cli.ts install                 add the hook to ~/.claude/settings.json, then import
 *   node local/cli.ts uninstall               remove the hook (your usage store is kept)
 *   node local/cli.ts import                  import every transcript under ~/.claude/projects/
 *   node local/cli.ts hook                    run as a Claude Code hook (reads hook JSON on stdin)
 *   node local/cli.ts summary                 tokens per day and model
 *   node local/cli.ts report [options]        electricity and emissions per method, with the range
 *   node local/cli.ts html [file]             the same as a page with charts (default footprint.html)
 *   node local/cli.ts export-csv <file>       every stored request as CSV
 *
 * Options for report and html:
 *   --by total|day|model        one block per day or model (report only; default total)
 *   --from YYYY-MM-DD --to YYYY-MM-DD
 *   --cache discount|full       Watershed electricity: how cached tokens count (default discount)
 *   --grid N --grid-market N    Watershed: your grid factors, gCO2e/kWh
 *   --csv FILE                  report only: also write the results as CSV
 *   --per day|week              html only: one bar per day or per week (default day)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { CacheTreatment, MethodOptions } from "../methods/index.ts";
import { renderHtml, type Period } from "./html.ts";
import { addHook, removeHook, settingsPath, updateSettingsFile } from "./install.ts";
import { buildReport, csvRows, formatReport } from "./report.ts";
import { UsageStore, type GroupBy } from "./store.ts";
import { allTranscripts, hookTranscripts } from "./transcripts.ts";

const USAGE = readFileSync(import.meta.filename, "utf8").match(/\/\*\*([\s\S]*?)\*\//)![1].replace(/^ \* ?/gm, "");

function hook(): void {
  // Never break Claude Code: report any error on stderr and exit 0.
  try {
    const payload = JSON.parse(readFileSync(0, "utf8"));
    const store = UsageStore.open();
    try {
      store.recordTranscripts(hookTranscripts(payload));
    } finally {
      store.close();
    }
  } catch (e) {
    console.error(`footprint hook error: ${(e as Error).message}`);
  }
}

function importAll(): void {
  const files = allTranscripts();
  const n = withStore((s) => s.recordTranscripts(files));
  console.log(`Scanned ${files.length} transcripts, read ${n} usage lines.`);
}

function withStore<T>(fn: (s: UsageStore) => T): T {
  const store = UsageStore.open();
  try {
    return fn(store);
  } finally {
    store.close();
  }
}

function main(argv: string[]): void {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      by: { type: "string", default: "total" },
      from: { type: "string" },
      to: { type: "string" },
      cache: { type: "string", default: "discount" },
      grid: { type: "string" },
      "grid-market": { type: "string" },
      csv: { type: "string" },
      per: { type: "string", default: "day" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, arg] = positionals;
  if (values.help || !command) {
    console.log(USAGE);
    return;
  }
  if (!["discount", "full"].includes(values.cache!)) throw new Error("--cache must be discount or full");
  if (!["total", "day", "model"].includes(values.by!)) throw new Error("--by must be total, day or model");
  if (!["day", "week"].includes(values.per!)) throw new Error("--per must be day or week");
  const opts: MethodOptions = {
    cache: values.cache as CacheTreatment,
    grid: values.grid === undefined ? undefined : Number(values.grid),
    gridMarket: values["grid-market"] === undefined ? undefined : Number(values["grid-market"]),
  };
  const range = { from: values.from, to: values.to };

  switch (command) {
    case "hook":
      return hook();
    case "install": {
      const changed = updateSettingsFile((s) => addHook(s));
      console.log(changed ? `Added the hook to ${settingsPath()} (previous file kept as settings.json.bak).` : `The hook is already in ${settingsPath()}.`);
      importAll();
      console.log("Done. New sessions are recorded automatically. See your footprint with: node local/cli.ts html");
      return;
    }
    case "uninstall": {
      const changed = updateSettingsFile((s) => removeHook(s));
      console.log(changed ? `Removed the hook from ${settingsPath()} (previous file kept as settings.json.bak). Your usage store is kept.` : `No hook of this tool in ${settingsPath()}.`);
      return;
    }
    case "import":
      return importAll();
    case "summary": {
      const days = withStore((s) => s.tokenCounts("day", range));
      const n = (v: number, w: number) => v.toLocaleString("en-US").padStart(w);
      console.log("day".padEnd(11) + "model".padEnd(30) + "reqs".padStart(6) + "input".padStart(12) + "output".padStart(12) + "cache_w".padStart(12) + "cache_r".padStart(14));
      for (const day of Object.keys(days).sort().reverse()) {
        for (const [model, t] of Object.entries(days[day])) {
          console.log(day.padEnd(11) + model.slice(0, 29).padEnd(30) + String(t.requests).padStart(6) + n(t.input, 12) + n(t.output, 12) + n(t.cache_write, 12) + n(t.cache_read, 14));
        }
      }
      return;
    }
    case "report": {
      const by = values.by as GroupBy;
      const groups = withStore((s) => s.tokenCounts(by, range));
      if (!Object.keys(groups).length) throw new Error("No usage in that range. To import past sessions: node local/cli.ts import");
      const blocks = buildReport(groups, opts);
      console.log(formatReport(blocks, groups, opts));
      if (values.csv) {
        writeFileSync(values.csv, csvRows(blocks, by));
        console.log(`Wrote ${values.csv}`);
      }
      return;
    }
    case "html": {
      const out = arg ?? "footprint.html";
      const days = withStore((s) => s.tokenCounts("day", range));
      if (!Object.keys(days).length) throw new Error("No usage in that range. To import past sessions: node local/cli.ts import");
      writeFileSync(out, renderHtml(days, opts, values.per as Period));
      console.log(`Wrote ${out}`);
      return;
    }
    case "export-csv": {
      if (!arg) throw new Error("export-csv needs a file name");
      const rows = withStore((s) => s.requests());
      if (!rows.length) throw new Error("The usage store is empty.");
      const cols = Object.keys(rows[0]);
      const cell = (v: unknown) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
      writeFileSync(arg, [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n");
      console.log(`Exported to ${arg}`);
      return;
    }
    default:
      throw new Error(`Unknown command: ${command}. Run with --help.`);
  }
}

try {
  main(process.argv.slice(2));
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
