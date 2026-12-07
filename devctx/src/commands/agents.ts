import fs from "fs";
import path from "path";
import chalk from "chalk";
import { getRepoRoot, getCurrentBranch } from "../core/git";
import { AGENTS, AgentProfile, findAgent } from "../core/agents";
import { isInitialized, loadBranchContext } from "../core/context";
import { generatePrompt } from "../core/prompt";

/*
 * Each provider's agent reads a different instruction file (AGENTS.md for
 * Codex/Cursor/Copilot agent, CLAUDE.md for Claude Code, GEMINI.md for Gemini
 * CLI, ...). `devctx agents install` writes the same small protocol into each
 * so every agent knows to resume at the start and save/hand off at the end:
 * that shared protocol is what lets context move between providers.
 */

export const BLOCK_START = "<!-- devctx:start (managed by `devctx agents`; edits inside are overwritten) -->";
export const BLOCK_END = "<!-- devctx:end -->";

/** Files that belong entirely to devctx, so they are written and removed whole. */
const DEDICATED = /[\\/](devctx\.mdc?|devctx\.md)$/;

/** AGENTS.md is the cross-vendor convention; installed alongside every target. */
const SHARED_STANDARD = "AGENTS.md";

export function protocolBlock(agentId: string, snapshot?: string): string {
  const lines = [
    BLOCK_START,
    "## Shared AI context (DevContext)",
    "",
    "Several AI agents, from different providers, work in this repo. They share memory through `devctx`.",
    "",
    "**At the start of a task**",
    `- Run \`devctx resume --stdout --for ${agentId}\` (or call the \`devctx_resume\` MCP tool) and read it before planning.`,
    `- If it shows an open handoff addressed to you, run \`devctx handoff --accept --agent ${agentId}\`.`,
    "- Respect the recorded decisions; do not re-try approaches marked as failed unless the user asks.",
    "",
    "**Before you stop, or when the user changes topic**",
    `- Run \`devctx save "<one-line task>" --agent ${agentId} --decisions "..;; .." --approaches "..;; .." --state "<where you left off>" --next-steps "..;; .."\``,
    "  (or the `devctx_save` MCP tool). Include failed approaches and why they failed.",
    "",
    "**To pass the work to another agent**",
    `- Run \`devctx handoff --to <agent> --agent ${agentId} "<what they need to know>"\` (agents: ${AGENTS.map((a) => a.id).join(", ")}, or \`any\`).`,
  ];
  if (snapshot) {
    lines.push("", "### Latest context snapshot", "", snapshot.trim());
  }
  lines.push(BLOCK_END);
  return lines.join("\n");
}

export function upsertBlock(existing: string, block: string): string {
  const start = existing.indexOf(BLOCK_START);
  const end = existing.indexOf(BLOCK_END);
  if (start !== -1 && end > start) {
    return existing.slice(0, start) + block + existing.slice(end + BLOCK_END.length);
  }
  const sep = existing.trim() ? (existing.endsWith("\n") ? "\n" : "\n\n") : "";
  return existing + sep + block + "\n";
}

export function removeBlock(existing: string): string {
  const start = existing.indexOf(BLOCK_START);
  const end = existing.indexOf(BLOCK_END);
  if (start === -1 || end < start) return existing;
  return (existing.slice(0, start).trimEnd() + "\n" + existing.slice(end + BLOCK_END.length).trimStart()).trim();
}

function fileBody(rel: string, block: string): string {
  if (rel.endsWith(".mdc")) {
    // Cursor project rule: always attach it.
    return `---\ndescription: Shared AI context across agents (DevContext)\nalwaysApply: true\n---\n\n${block}\n`;
  }
  if (rel.includes(".windsurf")) {
    return `---\ntrigger: always_on\n---\n\n${block}\n`;
  }
  return `${block}\n`;
}

function selectTargets(only?: string): { profile: AgentProfile; file: string }[] {
  const wanted = only
    ? only.split(",").map((n) => {
        const p = findAgent(n);
        if (!p) throw new Error(`Unknown agent "${n}". Known: ${AGENTS.map((a) => a.id).join(", ")}`);
        return p;
      })
    : AGENTS;
  const out: { profile: AgentProfile; file: string }[] = [];
  const seen = new Set<string>();
  for (const profile of wanted) {
    for (const file of profile.instructionFiles) {
      if (!seen.has(file)) {
        seen.add(file);
        out.push({ profile, file });
      }
    }
  }
  if (!seen.has(SHARED_STANDARD)) {
    out.push({ profile: findAgent("codex")!, file: SHARED_STANDARD });
  }
  return out;
}

async function snapshotFor(agentId: string): Promise<string | undefined> {
  if (!(await isInitialized())) return undefined;
  const entries = await loadBranchContext(await getCurrentBranch());
  if (!entries.length) return undefined;
  return generatePrompt(entries, { forAgent: agentId, format: "markdown", protocol: false, budget: 1500 });
}

interface AgentsOptions {
  only?: string;
  embed?: boolean;
}

export async function agentsCommand(action: string = "list", options: AgentsOptions = {}) {
  try {
    const root = await getRepoRoot();

    if (action === "list") {
      console.log(chalk.bold("\nAgents DevContext can hand context between:\n"));
      for (const a of AGENTS) {
        const files = a.instructionFiles.length ? a.instructionFiles : ["(reads AGENTS.md via config)"];
        const installed = a.instructionFiles.some((f) => {
          const p = path.join(root, f);
          return fs.existsSync(p) && fs.readFileSync(p, "utf-8").includes(BLOCK_START);
        });
        const mark = installed ? chalk.green("✓") : chalk.gray("·");
        console.log(`  ${mark} ${chalk.cyan(a.id.padEnd(12))} ${a.label.padEnd(16)} ${chalk.gray(a.provider.padEnd(10))} ${files.join(", ")}`);
      }
      console.log(chalk.gray("\n  Install the protocol into each agent's instruction file: devctx agents install\n"));
      return;
    }

    if (action === "install" || action === "sync") {
      const targets = selectTargets(options.only);
      for (const { profile, file } of targets) {
        const abs = path.join(root, file);
        const exists = fs.existsSync(abs);
        const current = exists ? fs.readFileSync(abs, "utf-8") : "";
        // `sync` only refreshes files that already carry the block.
        if (action === "sync" && !current.includes(BLOCK_START)) continue;
        const embed = options.embed ?? (action === "sync" && current.includes("### Latest context snapshot"));
        const block = protocolBlock(file === SHARED_STANDARD ? "<your-agent-id>" : profile.id, embed ? await snapshotFor(profile.id) : undefined);

        fs.mkdirSync(path.dirname(abs), { recursive: true });
        const next = DEDICATED.test(abs) ? fileBody(file, block) : upsertBlock(current, block);
        if (next !== current) {
          fs.writeFileSync(abs, next);
          console.log(chalk.green(`  ✓ ${exists ? "updated" : "created"} ${file}`) + chalk.gray(`  (${profile.label})`));
        } else {
          console.log(chalk.gray(`  · ${file} already up to date`));
        }
      }
      if (action === "install") {
        console.log(chalk.gray("\n  Every agent now resumes from and saves to .devctx/."));
        console.log(chalk.gray("  Commit these files so teammates' agents follow the same protocol."));
        if (!options.embed) {
          console.log(chalk.gray("  For agents with no shell or MCP access, add --embed to inline the latest context."));
        }
      }
      return;
    }

    if (action === "remove") {
      for (const { file } of selectTargets(options.only)) {
        const abs = path.join(root, file);
        if (!fs.existsSync(abs)) continue;
        const current = fs.readFileSync(abs, "utf-8");
        if (!current.includes(BLOCK_START)) continue;
        const rest = DEDICATED.test(abs) ? "" : removeBlock(current);
        if (!rest.trim()) fs.unlinkSync(abs);
        else fs.writeFileSync(abs, rest + "\n");
        console.log(chalk.green(`  ✓ removed devctx block from ${file}`));
      }
      return;
    }

    console.log(chalk.red(`✗ Unknown action "${action}". Use: list, install, sync, remove`));
  } catch (err: any) {
    console.log(chalk.red(`✗ Error: ${err.message}`));
  }
}
