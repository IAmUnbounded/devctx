import { AgentInfo } from "./types";

/**
 * Known coding agents. `aliases` covers the names agents use for themselves
 * (MCP clientInfo.name, CLI binary names, what a user would type).
 */
export interface AgentProfile {
  id: string;
  label: string;
  provider: string;
  aliases: string[];
  /** Preferred prompt format when this agent is the *receiver* of context. */
  format: "markdown" | "xml";
  /** Instruction file(s) this agent reads automatically, relative to repo root. */
  instructionFiles: string[];
}

export const AGENTS: AgentProfile[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    provider: "anthropic",
    aliases: ["claude", "claude-code", "claude-ai", "claudecode"],
    format: "xml",
    instructionFiles: ["CLAUDE.md"],
  },
  {
    id: "codex",
    label: "OpenAI Codex",
    provider: "openai",
    aliases: ["codex", "codex-cli", "codex-mcp-client", "openai-codex"],
    format: "markdown",
    instructionFiles: ["AGENTS.md"],
  },
  {
    id: "gemini-cli",
    label: "Gemini CLI",
    provider: "google",
    aliases: ["gemini", "gemini-cli", "gemini-cli-mcp-client"],
    format: "markdown",
    instructionFiles: ["GEMINI.md"],
  },
  {
    id: "antigravity",
    label: "Antigravity",
    provider: "google",
    aliases: ["antigravity"],
    format: "markdown",
    instructionFiles: [".agent/rules/devctx.md"],
  },
  {
    id: "cursor",
    label: "Cursor",
    provider: "anysphere",
    aliases: ["cursor", "cursor-vscode", "cursor-agent"],
    format: "markdown",
    instructionFiles: [".cursor/rules/devctx.mdc"],
  },
  {
    id: "copilot",
    label: "GitHub Copilot",
    provider: "github",
    aliases: ["copilot", "github-copilot", "vscode", "visual studio code"],
    format: "markdown",
    instructionFiles: [".github/copilot-instructions.md"],
  },
  {
    id: "windsurf",
    label: "Windsurf",
    provider: "codeium",
    aliases: ["windsurf", "cascade", "codeium"],
    format: "markdown",
    instructionFiles: [".windsurf/rules/devctx.md"],
  },
  {
    id: "aider",
    label: "Aider",
    provider: "aider",
    aliases: ["aider"],
    format: "markdown",
    // Aider only reads files passed with --read; point it at AGENTS.md instead.
    instructionFiles: [],
  },
];

export function findAgent(nameOrAlias?: string): AgentProfile | undefined {
  if (!nameOrAlias) return undefined;
  const n = nameOrAlias.trim().toLowerCase();
  return (
    AGENTS.find((a) => a.id === n || a.aliases.includes(n)) ||
    // MCP client names are often decorated, e.g. "claude-code (vscode)".
    AGENTS.find((a) => a.aliases.some((al) => n.startsWith(al)))
  );
}

/** Normalise any agent name to its canonical id; unknown names pass through lower-cased. */
export function canonicalAgentId(nameOrAlias: string): string {
  return findAgent(nameOrAlias)?.id ?? nameOrAlias.trim().toLowerCase();
}

/**
 * Work out who is writing an entry. Explicit flags win, then DEVCTX_AGENT /
 * DEVCTX_MODEL env vars, then environment fingerprints that agents set in the
 * shells they spawn. Falls back to "human".
 */
export function detectAgent(
  explicit?: Partial<AgentInfo>,
  env: NodeJS.ProcessEnv = process.env
): AgentInfo {
  const rawName = explicit?.name || env.DEVCTX_AGENT || fingerprint(env) || "human";
  const profile = findAgent(rawName);
  const info: AgentInfo = {
    name: profile?.id ?? rawName.toLowerCase(),
  };
  const provider = explicit?.provider || profile?.provider;
  if (provider) info.provider = provider;
  const model = explicit?.model || env.DEVCTX_MODEL;
  if (model) info.model = model;
  const sessionId = explicit?.sessionId || env.DEVCTX_SESSION_ID;
  if (sessionId) info.sessionId = sessionId;
  return info;
}

/**
 * Only variables an agent sets for the commands *it* runs, never ones a human's
 * terminal would carry (e.g. CURSOR_TRACE_ID is set in every Cursor terminal).
 */
function fingerprint(env: NodeJS.ProcessEnv): string | undefined {
  if (env.CLAUDECODE === "1") return "claude-code";
  if (env.CODEX_SANDBOX || env.CODEX_SANDBOX_NETWORK_DISABLED) return "codex";
  if (env.GEMINI_CLI === "1") return "gemini-cli";
  if (env.CURSOR_AGENT) return "cursor";
  return undefined;
}

export function agentLabel(info?: AgentInfo): string {
  if (!info) return "unknown";
  const profile = findAgent(info.name);
  const base = profile?.label ?? info.name;
  return info.model ? `${base} (${info.model})` : base;
}
