#!/usr/bin/env node
/**
 * DevContext MCP Server
 *
 * Lets any MCP-capable agent (Claude Code, Codex, Gemini CLI, Cursor,
 * Windsurf, Copilot, ...) read and write the same shared context, and hand
 * work to one another. The calling agent is identified from the MCP
 * handshake (clientInfo.name), so entries are attributed automatically.
 *
 * Usage:
 *   devctx-mcp                    # stdio transport, run from inside the repo
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  isInitialized,
  loadBranchContext,
  loadAllSessions,
  loadOpenHandoffs,
  loadEntries,
  saveContext,
  buildEntry,
  updateContext,
} from "./core/context";
import { getCurrentBranch } from "./core/git";
import { generatePrompt } from "./core/prompt";
import { detectAgent, canonicalAgentId, agentLabel, AGENTS } from "./core/agents";
import { AgentInfo } from "./core/types";

const server = new McpServer({ name: "devctx", version: "0.7.0" });

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const NOT_INIT = "DevContext not initialized in this repo. Run `devctx init` in the repo root first.";
const AGENT_IDS = AGENTS.map((a) => a.id).join(", ");

/**
 * registerTool's generic zod inference makes tsc exhaust its heap with this
 * SDK/zod pairing, so register through an erased signature. The SDK still
 * validates arguments at runtime against the schema.
 */
function tool<A>(
  name: string,
  config: { title: string; description: string; inputSchema: Record<string, z.ZodTypeAny>; annotations?: Record<string, boolean> },
  cb: (args: A) => Promise<ReturnType<typeof text>>
) {
  (server.registerTool as any)(name, config, cb);
}

/** The agent on the other end of this connection, unless the caller says otherwise. */
function caller(explicit?: { agent?: string; model?: string }): AgentInfo {
  const client = server.server.getClientVersion();
  return detectAgent({ name: explicit?.agent || client?.name, model: explicit?.model });
}

// --- Tools -----------------------------------------------------------------

interface SaveArgs {
  message: string;
  goal?: string;
  approaches?: string[];
  decisions?: string[];
  currentState?: string;
  nextSteps?: string[];
  blockers?: string[];
  openQuestions?: string[];
  keyFiles?: string[];
  agent?: string;
  model?: string;
}

interface HandoffArgs {
  action: "create" | "accept" | "done";
  to?: string;
  note?: string;
  task?: string;
  currentState?: string;
  nextSteps?: string[];
  decisions?: string[];
  openQuestions?: string[];
  keyFiles?: string[];
  agent?: string;
  model?: string;
}

tool<{ branch?: string; format?: "markdown" | "xml" | "json"; budget?: number }>(
  "devctx_resume",
  {
    title: "Resume shared context",
    description:
      "Load the shared context for this repo/branch: task, decisions, failed approaches, current state, next steps, and any handoff addressed to you. Call this at the start of a task, before planning.",
    inputSchema: {
      branch: z.string().optional().describe("Branch to resume. Defaults to the current branch."),
      format: z.enum(["markdown", "xml", "json"]).optional().describe("Output format. Defaults to what suits the calling agent."),
      budget: z.number().int().positive().optional().describe("Approximate token ceiling; low-priority sections are dropped to fit."),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ branch, format, budget }) => {
    if (!(await isInitialized())) return text(NOT_INIT);
    const target = branch || (await getCurrentBranch());
    const entries = await loadBranchContext(target);
    if (entries.length === 0) return text(`No context found for branch: ${target}. Save some with devctx_save.`);
    return text(generatePrompt(entries, { forAgent: caller().name, format, budget }));
  }
);

tool<SaveArgs>(
  "devctx_save",
  {
    title: "Save shared context",
    description:
      "Save what you learned so the next session, possibly a different agent from a different provider, can continue. Call before stopping. Include failed approaches and why.",
    inputSchema: {
      message: z.string().describe("One-line summary of the task"),
      goal: z.string().optional().describe("Goal or ticket reference"),
      approaches: z.array(z.string()).optional().describe("Approaches tried, including failures and why they failed"),
      decisions: z.array(z.string()).optional().describe("Key decisions and their reasons"),
      currentState: z.string().optional().describe("Where the work stands now"),
      nextSteps: z.array(z.string()).optional().describe("Ordered next steps"),
      blockers: z.array(z.string()).optional().describe("What is blocking progress"),
      openQuestions: z.array(z.string()).optional().describe("Questions the next agent should resolve or ask the user"),
      keyFiles: z.array(z.string()).optional().describe("Files the next agent should read first"),
      agent: z.string().optional().describe(`Your agent id (${AGENT_IDS}). Detected from the MCP client if omitted.`),
      model: z.string().optional().describe("Your model id, e.g. claude-opus-5-5, gpt-5"),
    },
  },
  async (args) => {
    if (!(await isInitialized())) return text(NOT_INIT);
    const entry = await buildEntry({
      task: args.message,
      goal: args.goal,
      approaches: args.approaches || [],
      decisions: args.decisions || [],
      currentState: args.currentState || args.message,
      nextSteps: args.nextSteps || [],
      blockers: args.blockers?.length ? args.blockers : undefined,
      openQuestions: args.openQuestions?.length ? args.openQuestions : undefined,
      keyFiles: args.keyFiles?.length ? args.keyFiles : undefined,
      agent: caller(args),
      source: "mcp",
    });
    await saveContext(entry);
    return text(
      `Context saved for branch ${entry.branch} by ${agentLabel(entry.agent)}.\n${entry.filesChanged.length} files changed, ${entry.recentCommits.length} recent commits captured.`
    );
  }
);

tool<HandoffArgs>(
  "devctx_handoff",
  {
    title: "Hand off work to another agent",
    description:
      `Create a handoff to another agent or teammate (action "create"), claim one addressed to you ("accept"), or close one you finished ("done"). Agent ids: ${AGENT_IDS}, or "any".`,
    inputSchema: {
      action: z.enum(["create", "accept", "done"]).default("create"),
      to: z.string().optional().describe('Receiving agent id or teammate handle (create). Defaults to "any".'),
      note: z.string().optional().describe("What the receiver needs to know (create)"),
      task: z.string().optional().describe("Task summary; defaults to the latest saved task"),
      currentState: z.string().optional(),
      nextSteps: z.array(z.string()).optional(),
      decisions: z.array(z.string()).optional(),
      openQuestions: z.array(z.string()).optional(),
      keyFiles: z.array(z.string()).optional(),
      agent: z.string().optional().describe("Your agent id. Detected from the MCP client if omitted."),
      model: z.string().optional(),
    },
  },
  async (args) => {
    if (!(await isInitialized())) return text(NOT_INIT);
    const me = caller(args);

    if (args.action === "accept" || args.action === "done") {
      const status = args.action === "accept" ? "accepted" : "done";
      const list =
        status === "accepted"
          ? await loadOpenHandoffs(me.name)
          : (await loadEntries()).filter((e) => e.handoff?.status === "accepted" && e.handoff.acceptedBy === me.name);
      if (!list.length) return text(`No ${status === "accepted" ? "open" : "accepted"} handoffs for ${me.name}.`);
      for (const e of list) {
        await updateContext(e.id, (cur) => ({
          ...cur,
          handoff: { ...cur.handoff!, status, acceptedBy: cur.handoff!.acceptedBy || me.name, acceptedAt: cur.handoff!.acceptedAt || new Date().toISOString() },
        }));
      }
      return text(list.map((e) => `${status}: ${e.handoff!.from} → ${me.name}: ${e.handoffNote ?? e.task}`).join("\n"));
    }

    if (!args.note) return text("A note is required to create a handoff.");
    const to = args.to ? canonicalAgentId(args.to) : "any";
    const previous = (await loadBranchContext(await getCurrentBranch())).slice(-1)[0];
    const entry = await buildEntry({
      task: args.task || previous?.task || `Handoff to ${to}`,
      goal: previous?.goal,
      approaches: [],
      decisions: args.decisions || [],
      currentState: args.currentState || args.note,
      nextSteps: args.nextSteps || previous?.nextSteps || [],
      openQuestions: args.openQuestions?.length ? args.openQuestions : undefined,
      keyFiles: args.keyFiles?.length ? args.keyFiles : undefined,
      agent: me,
      source: "mcp",
      assignee: to,
      handoffNote: args.note,
      handoff: { from: me.name, to, status: "open" },
    });
    await saveContext(entry);
    return text(`Handoff created: ${agentLabel(me)} → ${to} on branch ${entry.branch}. The receiver resumes with devctx_resume or \`devctx resume --for ${to}\`.`);
  }
);

tool<{ all?: boolean; count?: number }>(
  "devctx_log",
  {
    title: "Context history",
    description: "List saved context entries (who saved what, when) for the current branch or all branches.",
    inputSchema: {
      all: z.boolean().optional().describe("Show all branches"),
      count: z.number().int().positive().optional().describe("Number of entries to show (default 10)"),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ all, count }) => {
    if (!(await isInitialized())) return text(NOT_INIT);
    const limit = count || 10;
    if (all) {
      const sessions = await loadAllSessions();
      if (!sessions.length) return text("No context entries found.");
      const lines = sessions
        .slice(0, limit)
        .map((s) => `[${new Date(s.timestamp).toLocaleString()}] ${s.branch} · ${agentLabel(s.agent)} · ${s.task}`);
      return text(`All branches:\n\n${lines.join("\n")}`);
    }
    const branch = await getCurrentBranch();
    const entries = await loadBranchContext(branch);
    if (!entries.length) return text(`No context for branch: ${branch}`);
    const lines = entries
      .slice(-limit)
      .reverse()
      .map((e) => {
        const ho = e.handoff ? ` [handoff → ${e.handoff.to}: ${e.handoff.status}]` : "";
        return `[${new Date(e.timestamp).toLocaleString()}] ${agentLabel(e.agent)} · ${e.task}${ho}${e.currentState ? `\n  └─ ${e.currentState}` : ""}`;
      });
    return text(`Branch: ${branch}\n\n${lines.join("\n")}`);
  }
);

// --- Resources -------------------------------------------------------------

(server.registerResource as any)(
  "context",
  "devctx://context",
  { title: "Shared context for the current branch", mimeType: "text/markdown" },
  async (uri: URL) => {
    if (!(await isInitialized())) return { contents: [{ uri: uri.href, text: NOT_INIT, mimeType: "text/plain" }] };
    const entries = await loadBranchContext(await getCurrentBranch());
    const body = entries.length ? generatePrompt(entries, { forAgent: caller().name, format: "markdown" }) : "No context found.";
    return { contents: [{ uri: uri.href, text: body, mimeType: "text/markdown" }] };
  }
);

// --- Prompts (surface as slash commands in clients that support them) -------

(server.registerPrompt as any)(
  "resume",
  { title: "Resume shared context", description: "Load the repo's shared context and continue from where the last agent stopped." },
  async () => {
    const entries = (await isInitialized()) ? await loadBranchContext(await getCurrentBranch()) : [];
    const body = entries.length ? generatePrompt(entries, { forAgent: caller().name }) : "No saved context yet for this branch.";
    return {
      messages: [
        {
          role: "user" as const,
          content: { type: "text" as const, text: `${body}\n\nConfirm in two sentences what you are picking up and the first step you will take.` },
        },
      ],
    };
  }
);

(server.registerPrompt as any)(
  "save",
  { title: "Save shared context", description: "Summarise this conversation into the shared context for the next agent." },
  async () => ({
    messages: [
      {
        role: "user" as const,
        content: {
          type: "text" as const,
          text:
            "Review this whole conversation and call the devctx_save tool with: a one-line task, approaches tried (including failures and why), decisions with reasons, the current state, ordered next steps, blockers, open questions, and the key files a newcomer should read first. Be specific; do not ask me to summarise.",
        },
      },
    ],
  })
);

// --- Start -----------------------------------------------------------------

async function main() {
  await server.connect(new StdioServerTransport());
}

main().catch((err) => {
  console.error("MCP server error:", err);
  process.exit(1);
});
