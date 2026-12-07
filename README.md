# DevContext 🧠

> *"Git tracks your code history. DevContext tracks your intent history."*

**Persistent AI coding context for teams.** Never re-explain your codebase to an AI assistant again.

## The Problem

You're deep in a Cursor session refactoring a payment service. You've explained the architecture, tried 3 approaches, finally found the right one. Session dies. Next morning — or worse, your teammate picks it up — and the AI has **zero memory**. You spend 15 min re-explaining everything. Every. Single. Time.

This is broken across **every** AI coding tool: Cursor, Claude Code, Codex, Gemini CLI, Copilot, Windsurf. None of them persist context across sessions, editors, or team members, and none can read another provider's memory. Start a task in Claude Code, continue it in Codex, review it in Gemini CLI, and each one starts from zero.

## The Solution

**DevContext** is a CLI tool that automatically captures and restores AI coding context, scoped to your repo and branch.

```bash
# Save context after a session
devctx save "Refactoring payment service to use event sourcing"

# Restore context in any editor, any machine
devctx resume
```

## Install

```bash
npm install -g https://github.com/IAmUnbounded/devctx/releases/download/v0.6.0/devctx-0.6.0.tgz
```

> **Note:** the `devctx` package on the npm registry is not published by this project. Install from the GitHub release above.

## Quick Start

```bash
# 1. Initialize in your repo
devctx init

# 2. Work on your code... then save context
devctx save
# → Interactive prompts capture: Task, Approaches, Decisions, Next Steps

# 3. Resume in ANY editor
devctx resume
# → Copies a perfectly formatted prompt to your clipboard
# → Paste into Cursor, Claude, or ChatGPT to restore full context
```

## Cross-agent handoff (Claude ↔ Codex ↔ Gemini ↔ Cursor ↔ …)

```bash
devctx agents install                          # every agent's instruction file learns the protocol
devctx handoff --to codex "write refund tests" # from Claude Code
devctx resume --for codex                      # in Codex: handoff, decisions, failed approaches
devctx handoff --accept --agent codex
```

- **Agent identity:** each entry records which agent, provider and model wrote it (auto-detected, including from the MCP handshake).
- **Receiver-shaped prompts:** `--for <agent>` gives XML for Claude and Markdown for others; `--format json` suits API-driven agents; `--budget <tokens>` fits small context windows.
- **Reads every provider's transcripts:** `save --auto` imports from Claude Code, Codex CLI, Gemini CLI and Antigravity, picking the latest session *for this repo*.
- **Safe for parallel agents and shared repos:** one file per entry (no lost writes, no git merge conflicts) and secrets redacted before writing.

See **[docs/CROSS_AGENT.md](docs/CROSS_AGENT.md)** for the full protocol and schema.

## Features & Commands

### Core (No AI Key Required)
**These commands work locally with zero dependencies.**
| Command | Description |
|---------|-------------|
| `devctx init` | Initialize DevContext in current repo |
| `devctx save [msg]` | Save context (interactive or quick mode) |
| `devctx save --auto` | Auto-save context from agent/editor logs (non-interactive) |
| `devctx resume` | Generate AI prompt & copy to clipboard (`--for <agent>`, `--format`, `--budget`) |
| `devctx log` | View context history for current branch |
| `devctx diff` | Show changes since last context save |
| `devctx export` / `import <file>` | Portable bundle for other machines, sandboxes, or agent frameworks |

### Team & Automation (No AI Key Required)
| Command | Description |
|---------|-------------|
| `devctx handoff @user` | Handoff note to a teammate |
| `devctx handoff --to <agent>` | Agent-to-agent handoff (`--accept` / `--done` on the receiving side) |
| `devctx agents install` | Write the shared protocol into AGENTS.md, CLAUDE.md, GEMINI.md and Cursor/Copilot/Windsurf rules |
| `devctx share` | Commit `.devctx/` folder to git for team sync |
| `devctx watch` | Auto-save context on file changes (using `chokidar`) |
| `devctx hook install` | Install git post-commit hook for auto-capture |

### AI-Powered (Experimental)
**Requires an LLM Provider.** Set via `DEVCTX_AI_KEY` env var or `devctx config set aiApiKey <key>`. Defaults to OpenAI-compatible API.
| Command | Description |
|---------|-------------|
| `devctx summarize` | AI-generates context from git diff + recent commits |
| `devctx suggest` | AI suggests next steps based on current context |
| `devctx compress` | detailed history into a concise summary |

### Configuration
| Command | Description |
|---------|-------------|
| `devctx config set <key> <val>` | Set preferences (e.g. `aiProvider`, `watchInterval`) |
| `devctx config list` | View all configuration |

## Integrations

### 🤖 MCP Server (Claude Code, Windsurf)
DevContext provides a Model Context Protocol (MCP) server to allow AI agents to natively read/write context.

**Add to your MCP config:**
```json
{
  "mcpServers": {
    "devctx": {
      "command": "npx",
      "args": ["-y", "-p", "https://github.com/IAmUnbounded/devctx/releases/download/v0.6.0/devctx-0.6.0.tgz", "devctx-mcp"]
    }
  }
}
```
*Exposes tools `devctx_resume`, `devctx_save`, `devctx_handoff`, `devctx_log`, resource `devctx://context`, and prompts `resume` / `save`. The calling agent is identified from the MCP handshake, so saves are attributed automatically. Works with any MCP client: Claude Code, Codex, Gemini CLI, Cursor, Windsurf, VS Code.*

### 🆚 VS Code Extension
Auto-resumes context when you open the project.
### 💻 Direct CLI Usage
Any AI agent with terminal access (e.g. via `run_command` or similar tools) can directly run `devctx save`, `resume`, and `log`. This is a universal fallback if MCP is not available.

## How It Works

DevContext stores a `.devctx/` folder in your repo. Each entry captures:
- **Task**: What you are doing
- **Goal**: Why you are doing it
- **Approaches**: What you tried (and what failed)
- **Decisions**: Key architectural choices
- **State**: Where you left off
- **Agent**: Which agent, provider and model wrote it
- **Handoff**: Who it is passed to, and whether they accepted it

It works with **every** AI coding tool because it simply manages the *prompt* — the universal interface for LLMs.

## License
MIT
