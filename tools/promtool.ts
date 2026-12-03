// Runs promtool from the pinned grafana/otel-lgtm image, with the repository
// mounted as the working directory. The image comes from pipeline/compose.yaml
// so there is one place to change it.
//
// CLI: node tools/promtool.ts test rules pipeline/tests/tokens.test.yml

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");

export function image(): string {
  const compose = readFileSync(join(REPO, "pipeline", "compose.yaml"), "utf8");
  const match = compose.match(/^\s*image:\s*(\S+)\s*$/m);
  if (!match) throw new Error("no image: line in pipeline/compose.yaml");
  return match[1];
}

export function run(...args: string[]): number {
  const uid = process.getuid?.() ?? 0;
  const gid = process.getgid?.() ?? 0;
  const result = spawnSync(
    "docker",
    [
      "run", "--rm",
      "--user", `${uid}:${gid}`,
      "-v", `${REPO}:/work:ro`,
      "-w", "/work",
      "--entrypoint", "/otel-lgtm/prometheus/promtool",
      image(),
      ...args,
    ],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  return result.status ?? 1;
}

if (import.meta.main) {
  process.exit(run(...process.argv.slice(2)));
}
