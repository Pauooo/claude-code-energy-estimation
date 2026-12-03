// Adds or removes this tool's hook in Claude Code's user settings
// (~/.claude/settings.json, or $CLAUDE_CONFIG_DIR/settings.json).
//
// The hook runs `node "<this repo>/local/cli.ts" hook` on Stop, SubagentStop
// and SessionEnd. Other settings and other hooks are kept as they are. A hook
// of this tool registered from another folder (the repo moved) is updated.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const EVENTS = ["Stop", "SubagentStop", "SessionEnd"] as const;
export const CLI = join(import.meta.dirname, "cli.ts");

type Hook = { type?: string; command?: string };
type Matcher = { matcher?: string; hooks?: Hook[] };
export type Settings = { hooks?: Record<string, Matcher[]>; [key: string]: unknown };

export const settingsPath = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "settings.json");
export const hookCommand = (cli = CLI) => `node "${cli}" hook`;

/** True for this tool's hook command, wherever the repo is. */
const isOurs = (h: Hook) => typeof h.command === "string" && /local\/cli\.ts"? hook$/.test(h.command.trim());

/** Settings with our hook on each event, and whether anything changed. Does not modify its input. */
export function addHook(settings: Settings, command = hookCommand()): { settings: Settings; changed: boolean } {
  const out: Settings = structuredClone(settings);
  const hooks = (out.hooks ??= {});
  let changed = false;
  for (const event of EVENTS) {
    const matchers = (hooks[event] ??= []);
    const ours = matchers.flatMap((m) => m.hooks ?? []).filter(isOurs);
    if (!ours.length) {
      matchers.push({ hooks: [{ type: "command", command }] });
      changed = true;
    }
    for (const h of ours) {
      if (h.command !== command) {
        h.command = command;
        changed = true;
      }
    }
  }
  return { settings: out, changed };
}

/** Settings without our hook; events and matchers left empty are removed. */
export function removeHook(settings: Settings): { settings: Settings; changed: boolean } {
  const out: Settings = structuredClone(settings);
  let changed = false;
  for (const event of EVENTS) {
    const matchers = out.hooks?.[event];
    if (!matchers) continue;
    for (const m of matchers) {
      const kept = (m.hooks ?? []).filter((h) => !isOurs(h));
      if (kept.length !== (m.hooks ?? []).length) changed = true;
      m.hooks = kept;
    }
    const left = matchers.filter((m) => m.hooks!.length);
    if (left.length) out.hooks![event] = left;
    else delete out.hooks![event];
  }
  if (out.hooks && !Object.keys(out.hooks).length) delete out.hooks;
  return { settings: out, changed };
}

/**
 * Applies addHook or removeHook to the settings file. Keeps a copy of the
 * previous file as settings.json.bak. Refuses to touch a file that is not
 * valid JSON. Returns whether the file changed.
 */
export function updateSettingsFile(change: (s: Settings) => { settings: Settings; changed: boolean }, path = settingsPath()): boolean {
  let current: Settings = {};
  if (existsSync(path)) {
    try {
      current = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      throw new Error(`${path} is not valid JSON; fix it first, nothing was changed.`);
    }
  }
  const { settings, changed } = change(current);
  if (!changed) return false;
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) copyFileSync(path, `${path}.bak`);
  writeFileSync(path, JSON.stringify(settings, null, 2) + "\n");
  return true;
}
