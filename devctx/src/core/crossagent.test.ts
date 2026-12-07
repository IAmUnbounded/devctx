import { generatePrompt, buildBriefing } from "./prompt";
import { detectAgent, canonicalAgentId, findAgent } from "./agents";
import { redact, redactDeep } from "./redact";
import { mergeContexts, sessionFileName } from "./context";
import { upsertBlock, removeBlock, protocolBlock, BLOCK_START } from "../commands/agents";
import { parseBundle } from "../commands/portable";
import { ContextEntry } from "./types";

function entry(over: Partial<ContextEntry>): ContextEntry {
  return {
    id: Math.random().toString(16).slice(2) + "aaaaaaaa",
    timestamp: "2026-12-01T10:00:00.000Z",
    branch: "main",
    repo: "demo",
    author: "dev",
    task: "task",
    approaches: [],
    decisions: [],
    currentState: "state",
    nextSteps: [],
    filesChanged: [],
    filesStaged: [],
    recentCommits: [],
    ...over,
  };
}

describe("agents", () => {
  test("canonicalises aliases and MCP client names", () => {
    expect(canonicalAgentId("codex-mcp-client")).toBe("codex");
    expect(canonicalAgentId("Claude")).toBe("claude-code");
    expect(canonicalAgentId("gemini-cli-mcp-client")).toBe("gemini-cli");
    expect(canonicalAgentId("my-bot")).toBe("my-bot");
    expect(findAgent("claude-code (vscode)")?.id).toBe("claude-code");
  });

  test("detects agent: explicit > env var > fingerprint > human", () => {
    expect(detectAgent({}, {}).name).toBe("human");
    expect(detectAgent({}, { CLAUDECODE: "1" }).name).toBe("claude-code");
    expect(detectAgent({}, { CLAUDECODE: "1", DEVCTX_AGENT: "codex" }).name).toBe("codex");
    const a = detectAgent({ name: "gemini", model: "gemini-3-pro" }, { CLAUDECODE: "1" });
    expect(a).toEqual({ name: "gemini-cli", provider: "google", model: "gemini-3-pro" });
  });
});

describe("prompt", () => {
  const history = [
    entry({
      timestamp: "2026-12-01T10:00:00.000Z",
      task: "Build payments",
      decisions: ["Use Postgres for transactions"],
      approaches: ["Tried Mongo, no multi-doc txns"],
      nextSteps: ["Add idempotency keys"],
      agent: { name: "claude-code", provider: "anthropic", model: "claude-opus-5-5" },
    }),
    // A thin git-hook auto-save must not erase what came before.
    entry({ timestamp: "2026-12-01T11:00:00.000Z", task: "Auto-saved on commit: wip", currentState: "Auto-saved on commit: wip" }),
  ];

  test("carries decisions forward past thin auto-saves", () => {
    const b = buildBriefing(history);
    expect(b.task).toBe("Build payments");
    expect(b.decisions).toContain("Use Postgres for transactions");
    expect(b.nextSteps).toEqual(["Add idempotency keys"]);
    expect(b.timeline[1].agent).toBe("Claude Code (claude-opus-5-5)");
  });

  test("format follows receiving agent: xml for Claude, markdown for Codex", () => {
    expect(generatePrompt(history, { forAgent: "claude-code" })).toMatch(/^<devctx_context /);
    expect(generatePrompt(history, { forAgent: "codex" })).toMatch(/^## Project Context/);
    const json = JSON.parse(generatePrompt(history, { format: "json" }));
    expect(json.decisions).toContain("Use Postgres for transactions");
  });

  test("xml escapes content", () => {
    const out = generatePrompt([entry({ task: "fix <script> & stuff" })], { format: "xml" });
    expect(out).toContain("fix &lt;script&gt; &amp; stuff");
  });

  test("includes the hand-back protocol unless disabled", () => {
    expect(generatePrompt(history, { forAgent: "codex" })).toContain("devctx save");
    expect(generatePrompt(history, { protocol: false })).not.toContain("Instructions for the Receiving Agent");
  });

  test("shows open handoff addressed to the receiver only", () => {
    const withHandoff = [
      ...history,
      entry({
        timestamp: "2026-12-01T12:00:00.000Z",
        task: "Build payments",
        handoffNote: "Write the integration tests",
        handoff: { from: "claude-code", to: "codex", status: "open" },
        agent: { name: "claude-code" },
      }),
    ];
    expect(generatePrompt(withHandoff, { forAgent: "codex" })).toContain("Handoff from Claude Code to codex");
    expect(generatePrompt(withHandoff, { forAgent: "gemini-cli" })).not.toContain("Handoff from");
  });

  test("budget drops low-priority sections but keeps task and state", () => {
    const big = [
      entry({
        task: "Core task",
        currentState: "Core state",
        recentCommits: Array.from({ length: 200 }, (_, i) => `abc${i} commit message number ${i}`),
      }),
    ];
    const out = generatePrompt(big, { budget: 300, protocol: false });
    expect(out).toContain("Core task");
    expect(out).toContain("Core state");
    expect(out).not.toContain("Recent Commits");
  });
});

describe("redaction", () => {
  test("strips common credentials", () => {
    const s = redact("key sk-ant-api03-abcdefghijklmnopqrstuvwxyz and ghp_" + "a".repeat(36) + " AKIAABCDEFGHIJKLMNOP password=hunter2hunter2");
    expect(s).not.toMatch(/sk-ant-api03|ghp_a|AKIAABCD|hunter2/);
    expect(redactDeep({ a: ["Bearer abcdefghijklmnopqrstuvwxyz123"] }).a[0]).toBe("Bearer [REDACTED]");
  });
  test("leaves normal text alone", () => {
    expect(redact("Use the token bucket algorithm")).toBe("Use the token bucket algorithm");
  });
});

describe("storage helpers", () => {
  test("session file names are unique within the same millisecond", () => {
    const a = entry({ id: "11111111-x" });
    const b = entry({ id: "22222222-x" });
    expect(sessionFileName(a)).not.toBe(sessionFileName(b));
  });
  test("merge dedupes by id and sorts", () => {
    const a = entry({ id: "a", timestamp: "2026-01-02T00:00:00Z" });
    const b = entry({ id: "b", timestamp: "2026-01-01T00:00:00Z" });
    expect(mergeContexts([a], [b, a]).map((e) => e.id)).toEqual(["b", "a"]);
  });
});

describe("instruction-file block", () => {
  test("upsert is idempotent and preserves user content", () => {
    const user = "# My rules\n\nBe nice.\n";
    const once = upsertBlock(user, protocolBlock("codex"));
    const twice = upsertBlock(once, protocolBlock("codex"));
    expect(twice).toBe(once);
    expect(once.startsWith(user)).toBe(true);
    expect(removeBlock(once)).toBe(user.trim());
  });
  test("block tells the agent its own id", () => {
    expect(protocolBlock("gemini-cli")).toContain("--agent gemini-cli");
    expect(protocolBlock("gemini-cli")).toContain(BLOCK_START);
  });
});

describe("bundles", () => {
  test("accepts bundle, array, or single entry; drops junk", () => {
    const e = entry({});
    expect(parseBundle(JSON.stringify({ format: "devctx-bundle", entries: [e, { nope: 1 }] }))).toHaveLength(1);
    expect(parseBundle(JSON.stringify([e, e]))).toHaveLength(2);
    expect(parseBundle(JSON.stringify(e))).toHaveLength(1);
  });
});
