# Passing context between agents from different providers

Claude Code, Codex, Gemini CLI, Cursor, Copilot and Windsurf each keep their own memory in their own format,
and none of them can read the others'. DevContext is the neutral layer between them: a plain-JSON store in
`.devctx/` plus a small protocol that every agent follows.

```
 Claude Code ──save──▶ ┌──────────────┐ ──resume --for codex──▶ Codex
 (Anthropic)           │  .devctx/    │                        (OpenAI)
                       │  sessions/   │
 Gemini CLI ◀─resume── │  *.json      │ ◀──handoff --to gemini── Codex
 (Google)              └──────────────┘
```

## 1. Teach every agent the protocol (once per repo)

```bash
devctx init
devctx agents install          # writes the protocol into each agent's instruction file
git add AGENTS.md CLAUDE.md GEMINI.md .cursor .github .windsurf .agent && git commit -m "Shared agent context"
```

| Agent | Provider | File it reads automatically |
|---|---|---|
| Claude Code | Anthropic | `CLAUDE.md` |
| Codex | OpenAI | `AGENTS.md` |
| Gemini CLI | Google | `GEMINI.md` |
| Antigravity | Google | `.agent/rules/devctx.md` |
| Cursor | Anysphere | `.cursor/rules/devctx.mdc` (always applied) |
| GitHub Copilot | GitHub | `.github/copilot-instructions.md` |
| Windsurf | Codeium | `.windsurf/rules/devctx.md` |
| Aider and others | n/a | `AGENTS.md` (point the tool at it, e.g. aider `--read AGENTS.md`) |

The block sits between `<!-- devctx:start -->` and `<!-- devctx:end -->` markers. Your own content in those files is left
alone, re-running is idempotent, and `devctx agents remove` takes it out again. For tools with no shell or MCP access
(e.g. Copilot chat), `devctx agents install --embed` also inlines the latest context, and `devctx agents sync`
refreshes it.

## 2. The protocol

1. **Start of a task:** `devctx resume --stdout --for <me>` (or the `devctx_resume` MCP tool).
2. **Handoff addressed to me?** `devctx handoff --accept --agent <me>`.
3. **Before stopping:** `devctx save "<task>" --agent <me> --decisions ... --approaches ... --state ... --next-steps ...`.
4. **Passing work on:** `devctx handoff --to <agent> --agent <me> "<note>"`, then the receiver does step 1.
5. **Finished a handoff:** `devctx handoff --done --agent <me>`.

Every resume ends with these instructions, so even an agent that never read its instruction file learns how
to hand back.

## 3. What makes this work across providers

**Agent identity.** Every entry records who wrote it: `agent: { name, provider, model, sessionId }`. It is
resolved, in order, from `--agent`/`--model`, then `DEVCTX_AGENT`/`DEVCTX_MODEL`, then the MCP handshake
(`clientInfo.name`, so MCP saves need no flags), then the variables agents set in the shells they spawn
(`CLAUDECODE=1`, `CODEX_SANDBOX`, `GEMINI_CLI=1`). If none match, it falls back to `human`.

**Receiver-shaped output.** `--for <agent>` picks the format that agent handles best: XML tags for Claude, which
Anthropic recommends for long structured context, and Markdown for the rest. It also shows only the handoffs
addressed to that agent. `--format json` gives the raw briefing to agent frameworks that call model APIs directly,
and `--budget <tokens>` drops low-priority sections (commits, file lists, history) to fit a small context
window. The task, the state and any handoff are never dropped.

**Accumulated memory.** Decisions, attempts and key files are merged across the last few sessions. A thin
auto-save from a git hook or `watch` no longer buries what an earlier agent learned.

**Transcript import from each provider.** `devctx save --auto` reads the most recent session *for this repo*
from whichever agent ran last:

| Source | Location | Matched to repo by |
|---|---|---|
| Claude Code | `~/.claude/projects/<encoded path>/*.jsonl` | encoded path (fixed on Windows) |
| Codex CLI | `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl` | `session_meta.cwd` |
| Gemini CLI | `~/.gemini/tmp/<sha256(root)>/chats/*.json` | project hash |
| Antigravity | `~/.gemini/antigravity/brain/*` | none (only used if nothing repo-scoped exists) |

Use `--from codex` to pick one source.

**Safe to share.** Each entry is its own file, so parallel agents never overwrite each other, and a shared `.devctx/`
merges in git without conflicts. Well-known credential shapes (API keys, tokens, private keys) are redacted before
anything is written.

**Portable.** `devctx export` writes a versioned bundle (`{"format":"devctx-bundle","schemaVersion":2,"entries":[...]}`)
and `devctx import` reads it, skipping duplicates. Use it for a cloud agent's sandbox, another machine, or anywhere
git does not reach.

## 4. MCP

```json
{ "mcpServers": { "devctx": { "command": "devctx-mcp" } } }
```

| Tool / prompt | Purpose |
|---|---|
| `devctx_resume` | Briefing for the calling agent (`format`, `budget`, `branch`) |
| `devctx_save` | Save with decisions, approaches, state, next steps, blockers, open questions, key files |
| `devctx_handoff` | `create` / `accept` / `done` |
| `devctx_log` | Who saved what, when, with handoff status |
| `devctx://context` | Resource: current branch briefing |
| `resume`, `save` prompts | Slash commands in clients that support MCP prompts |

## 5. Example: Claude Code → Codex → Gemini CLI

```bash
# In Claude Code (the agent runs this itself because CLAUDE.md tells it to)
devctx save "Payments: event sourcing" --agent claude-code --model claude-opus-5-5 \
  --decisions "Postgres for transactions;; in-process event bus for MVP" \
  --approaches "Tried Mongo - no multi-document transactions" \
  --state "Command handlers done" --next-steps "Projections;; idempotency keys" --files "src/payments/handlers.ts"
devctx handoff --to codex --agent claude-code "Write integration tests for refunds" --questions "testcontainers or sqlite?"

# In Codex (AGENTS.md tells it to resume first)
devctx resume --stdout --for codex      # sees the handoff, the decisions and the failed Mongo attempt
devctx handoff --accept --agent codex
# ...works...
devctx handoff --to gemini-cli --agent codex "CI for the new tests"

# In Gemini CLI
devctx resume --stdout --for gemini-cli
```

## Entry schema (v2)

Fields added in v2 are optional, so entries written by 0.6 still load.

```ts
{
  schemaVersion: 2, id, timestamp, branch, repo, author,
  task, goal?, approaches[], decisions[], currentState, nextSteps[], blockers?,
  openQuestions?, keyFiles?,                               // what the next agent should resolve / read first
  filesChanged[], filesStaged[], recentCommits[],
  agent?: { name, provider?, model?, sessionId? },         // who wrote it
  source?: "manual" | "mcp" | "handoff" | "auto:<source>" | "watch" | "import" | ...,
  handoff?: { from, to, status: "open" | "accepted" | "done", acceptedBy?, acceptedAt? },
  supersedes?: string[]                                    // set by compress; superseded entries are hidden
}
```
