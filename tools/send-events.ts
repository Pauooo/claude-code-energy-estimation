// Sends fake Claude Code api_request events as OTLP/HTTP JSON to /v1/logs.
//
// Each record carries the attributes Claude Code 2.1.335 sends on api_request
// events, including identity and extra attributes the collector must delete.
// Token values are ints, or strings with asStrings.

export interface FakeEvent {
  model: string;
  input: number;
  output: number;
  cache_write: number;
  cache_read: number;
  /** Raw user.id. Omitted: the record has no user.id. */
  user?: string;
  /** Team. Omitted: no team anywhere. */
  team?: string;
  /** Where the team goes: resource attribute (default, as OTEL_RESOURCE_ATTRIBUTES does) or log attribute. */
  teamOn?: "resource" | "log";
  /** query_source. Omitted: the record has no query_source. */
  source?: string;
}

export interface SendOptions {
  endpoint?: string;
  asStrings?: boolean;
  /** Keep retrying connection errors for this long (the collector may be restarting). */
  retryMs?: number;
}

export const LEAKS = {
  email: "leak@example.com",
  accountUuid: "leak-uuid",
  accountId: "leak-account-id",
  organizationId: "leak-org-id",
  sessionId: "leak-session-id",
};

type AnyValue = { stringValue: string } | { intValue: string } | { boolValue: boolean };
type KeyValue = { key: string; value: AnyValue };

function str(key: string, value: string): KeyValue {
  return { key, value: { stringValue: value } };
}

function num(key: string, value: number, asStrings: boolean): KeyValue {
  return { key, value: asStrings ? { stringValue: String(value) } : { intValue: String(value) } };
}

function record(event: FakeEvent, asStrings: boolean, now: bigint): object {
  const attributes: KeyValue[] = [
    str("event.name", "api_request"),
    str("event.timestamp", new Date().toISOString()),
    str("model", event.model),
    num("input_tokens", event.input, asStrings),
    num("output_tokens", event.output, asStrings),
    num("cache_read_tokens", event.cache_read, asStrings),
    num("cache_creation_tokens", event.cache_write, asStrings),
    str("cost_usd", "0.01"),
    num("duration_ms", 1234, asStrings),
    str("user.email", LEAKS.email),
    str("user.account_uuid", LEAKS.accountUuid),
    str("user.account_id", LEAKS.accountId),
    str("organization.id", LEAKS.organizationId),
    str("session.id", LEAKS.sessionId),
    str("anthropic.plan", "team"),
    str("anthropic.seat_type", "standard"),
    str("anthropic.provider", "firstParty"),
    str("anthropic.custom_base_url", "false"),
    str("terminal.type", "xterm-256color"),
  ];
  if (event.user !== undefined) attributes.push(str("user.id", event.user));
  if (event.source !== undefined) attributes.push(str("query_source", event.source));
  if (event.team !== undefined && event.teamOn === "log") attributes.push(str("team", event.team));
  return {
    timeUnixNano: String(now),
    observedTimeUnixNano: String(now),
    severityNumber: 9,
    body: { stringValue: "claude_code.api_request" },
    attributes,
  };
}

export function payload(events: FakeEvent[], asStrings = false): object {
  const now = BigInt(Date.now()) * 1_000_000n;
  return {
    resourceLogs: events.map((event) => {
      const resource: KeyValue[] = [
        str("service.name", "claude-code"),
        str("service.version", "2.1.335"),
        str("os.type", "linux"),
        str("host.arch", "amd64"),
      ];
      if (event.team !== undefined && event.teamOn !== "log") resource.push(str("team", event.team));
      return {
        resource: { attributes: resource },
        scopeLogs: [
          {
            scope: { name: "com.anthropic.claude_code.events", version: "2.1.335" },
            logRecords: [record(event, asStrings, now)],
          },
        ],
      };
    }),
  };
}

export async function send(events: FakeEvent[], options: SendOptions = {}): Promise<void> {
  const endpoint = options.endpoint ?? "http://127.0.0.1:4318";
  const deadline = Date.now() + (options.retryMs ?? 0);
  const body = JSON.stringify(payload(events, options.asStrings ?? false));
  for (;;) {
    let response: Response;
    try {
      response = await fetch(`${endpoint}/v1/logs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
    } catch (error) {
      if (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }
      throw error;
    }
    const text = await response.text();
    if (response.status === 503 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      continue;
    }
    if (!response.ok) throw new Error(`OTLP ${response.status}: ${text}`);
    const parsed = text ? JSON.parse(text) : {};
    if (parsed.partialSuccess?.rejectedLogRecords) {
      throw new Error(`OTLP rejected records: ${text}`);
    }
    return;
  }
}

// CLI: node tools/send-events.ts '<json array of FakeEvent>' [--strings]
if (import.meta.main) {
  const json = process.argv[2];
  if (!json) {
    console.error("usage: node tools/send-events.ts '[{\"model\":\"m\",\"input\":1,\"output\":0,\"cache_write\":0,\"cache_read\":0}]' [--strings]");
    process.exit(2);
  }
  await send(JSON.parse(json) as FakeEvent[], { asStrings: process.argv.includes("--strings") });
  console.log("sent");
}
