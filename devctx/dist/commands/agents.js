"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BLOCK_END = exports.BLOCK_START = void 0;
exports.protocolBlock = protocolBlock;
exports.upsertBlock = upsertBlock;
exports.removeBlock = removeBlock;
exports.agentsCommand = agentsCommand;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const chalk_1 = __importDefault(require("chalk"));
const git_1 = require("../core/git");
const agents_1 = require("../core/agents");
const context_1 = require("../core/context");
const prompt_1 = require("../core/prompt");
/*
 * Each provider's agent reads a different instruction file (AGENTS.md for
 * Codex/Cursor/Copilot agent, CLAUDE.md for Claude Code, GEMINI.md for Gemini
 * CLI, ...). `devctx agents install` writes the same small protocol into each
 * so every agent knows to resume at the start and save/hand off at the end:
 * that shared protocol is what lets context move between providers.
 */
exports.BLOCK_START = "<!-- devctx:start (managed by `devctx agents`; edits inside are overwritten) -->";
exports.BLOCK_END = "<!-- devctx:end -->";
/** Files that belong entirely to devctx, so they are written and removed whole. */
const DEDICATED = /[\\/](devctx\.mdc?|devctx\.md)$/;
/** AGENTS.md is the cross-vendor convention; installed alongside every target. */
const SHARED_STANDARD = "AGENTS.md";
function protocolBlock(agentId, snapshot) {
    const lines = [
        exports.BLOCK_START,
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
        `- Run \`devctx handoff --to <agent> --agent ${agentId} "<what they need to know>"\` (agents: ${agents_1.AGENTS.map((a) => a.id).join(", ")}, or \`any\`).`,
    ];
    if (snapshot) {
        lines.push("", "### Latest context snapshot", "", snapshot.trim());
    }
    lines.push(exports.BLOCK_END);
    return lines.join("\n");
}
function upsertBlock(existing, block) {
    const start = existing.indexOf(exports.BLOCK_START);
    const end = existing.indexOf(exports.BLOCK_END);
    if (start !== -1 && end > start) {
        return existing.slice(0, start) + block + existing.slice(end + exports.BLOCK_END.length);
    }
    const sep = existing.trim() ? (existing.endsWith("\n") ? "\n" : "\n\n") : "";
    return existing + sep + block + "\n";
}
function removeBlock(existing) {
    const start = existing.indexOf(exports.BLOCK_START);
    const end = existing.indexOf(exports.BLOCK_END);
    if (start === -1 || end < start)
        return existing;
    return (existing.slice(0, start).trimEnd() + "\n" + existing.slice(end + exports.BLOCK_END.length).trimStart()).trim();
}
function fileBody(rel, block) {
    if (rel.endsWith(".mdc")) {
        // Cursor project rule: always attach it.
        return `---\ndescription: Shared AI context across agents (DevContext)\nalwaysApply: true\n---\n\n${block}\n`;
    }
    if (rel.includes(".windsurf")) {
        return `---\ntrigger: always_on\n---\n\n${block}\n`;
    }
    return `${block}\n`;
}
function selectTargets(only) {
    const wanted = only
        ? only.split(",").map((n) => {
            const p = (0, agents_1.findAgent)(n);
            if (!p)
                throw new Error(`Unknown agent "${n}". Known: ${agents_1.AGENTS.map((a) => a.id).join(", ")}`);
            return p;
        })
        : agents_1.AGENTS;
    const out = [];
    const seen = new Set();
    for (const profile of wanted) {
        for (const file of profile.instructionFiles) {
            if (!seen.has(file)) {
                seen.add(file);
                out.push({ profile, file });
            }
        }
    }
    if (!seen.has(SHARED_STANDARD)) {
        out.push({ profile: (0, agents_1.findAgent)("codex"), file: SHARED_STANDARD });
    }
    return out;
}
async function snapshotFor(agentId) {
    if (!(await (0, context_1.isInitialized)()))
        return undefined;
    const entries = await (0, context_1.loadBranchContext)(await (0, git_1.getCurrentBranch)());
    if (!entries.length)
        return undefined;
    return (0, prompt_1.generatePrompt)(entries, { forAgent: agentId, format: "markdown", protocol: false, budget: 1500 });
}
async function agentsCommand(action = "list", options = {}) {
    try {
        const root = await (0, git_1.getRepoRoot)();
        if (action === "list") {
            console.log(chalk_1.default.bold("\nAgents DevContext can hand context between:\n"));
            for (const a of agents_1.AGENTS) {
                const files = a.instructionFiles.length ? a.instructionFiles : ["(reads AGENTS.md via config)"];
                const installed = a.instructionFiles.some((f) => {
                    const p = path_1.default.join(root, f);
                    return fs_1.default.existsSync(p) && fs_1.default.readFileSync(p, "utf-8").includes(exports.BLOCK_START);
                });
                const mark = installed ? chalk_1.default.green("✓") : chalk_1.default.gray("·");
                console.log(`  ${mark} ${chalk_1.default.cyan(a.id.padEnd(12))} ${a.label.padEnd(16)} ${chalk_1.default.gray(a.provider.padEnd(10))} ${files.join(", ")}`);
            }
            console.log(chalk_1.default.gray("\n  Install the protocol into each agent's instruction file: devctx agents install\n"));
            return;
        }
        if (action === "install" || action === "sync") {
            const targets = selectTargets(options.only);
            for (const { profile, file } of targets) {
                const abs = path_1.default.join(root, file);
                const exists = fs_1.default.existsSync(abs);
                const current = exists ? fs_1.default.readFileSync(abs, "utf-8") : "";
                // `sync` only refreshes files that already carry the block.
                if (action === "sync" && !current.includes(exports.BLOCK_START))
                    continue;
                const embed = options.embed ?? (action === "sync" && current.includes("### Latest context snapshot"));
                const block = protocolBlock(file === SHARED_STANDARD ? "<your-agent-id>" : profile.id, embed ? await snapshotFor(profile.id) : undefined);
                fs_1.default.mkdirSync(path_1.default.dirname(abs), { recursive: true });
                const next = DEDICATED.test(abs) ? fileBody(file, block) : upsertBlock(current, block);
                if (next !== current) {
                    fs_1.default.writeFileSync(abs, next);
                    console.log(chalk_1.default.green(`  ✓ ${exists ? "updated" : "created"} ${file}`) + chalk_1.default.gray(`  (${profile.label})`));
                }
                else {
                    console.log(chalk_1.default.gray(`  · ${file} already up to date`));
                }
            }
            if (action === "install") {
                console.log(chalk_1.default.gray("\n  Every agent now resumes from and saves to .devctx/."));
                console.log(chalk_1.default.gray("  Commit these files so teammates' agents follow the same protocol."));
                if (!options.embed) {
                    console.log(chalk_1.default.gray("  For agents with no shell or MCP access, add --embed to inline the latest context."));
                }
            }
            return;
        }
        if (action === "remove") {
            for (const { file } of selectTargets(options.only)) {
                const abs = path_1.default.join(root, file);
                if (!fs_1.default.existsSync(abs))
                    continue;
                const current = fs_1.default.readFileSync(abs, "utf-8");
                if (!current.includes(exports.BLOCK_START))
                    continue;
                const rest = DEDICATED.test(abs) ? "" : removeBlock(current);
                if (!rest.trim())
                    fs_1.default.unlinkSync(abs);
                else
                    fs_1.default.writeFileSync(abs, rest + "\n");
                console.log(chalk_1.default.green(`  ✓ removed devctx block from ${file}`));
            }
            return;
        }
        console.log(chalk_1.default.red(`✗ Unknown action "${action}". Use: list, install, sync, remove`));
    }
    catch (err) {
        console.log(chalk_1.default.red(`✗ Error: ${err.message}`));
    }
}
