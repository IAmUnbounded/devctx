#!/usr/bin/env node
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const commander_1 = require("commander");
const init_1 = require("./commands/init");
const save_1 = require("./commands/save");
const resume_1 = require("./commands/resume");
const log_1 = require("./commands/log");
const diff_1 = require("./commands/diff");
const handoff_1 = require("./commands/handoff");
const share_1 = require("./commands/share");
const watch_1 = require("./commands/watch");
const hook_1 = require("./commands/hook");
const summarize_1 = require("./commands/summarize");
const suggest_1 = require("./commands/suggest");
const compress_1 = require("./commands/compress");
const config_cmd_1 = require("./commands/config-cmd");
const agents_1 = require("./commands/agents");
const portable_1 = require("./commands/portable");
const program = new commander_1.Command();
program
    .name("devctx")
    .description("Persistent AI coding context for teams")
    .version("0.7.0");
const AGENT_HELP = "Your agent id (claude-code, codex, gemini-cli, cursor, copilot, windsurf, ...). Auto-detected when possible.";
program
    .command("init")
    .description("Initialize DevContext in the current repo")
    .action(init_1.initCommand);
program
    .command("save [message]")
    .description("Save current coding context")
    .option("-g, --goal <goal>", "Goal or ticket reference")
    .option("-a, --auto", "Auto-extract context from agent transcripts (Claude Code, Codex, Gemini CLI, Antigravity)")
    .option("--from <source>", "With --auto: only read this source (claude-code, codex, gemini-cli, antigravity)")
    .option("--approaches <approaches>", "Approaches tried (;; separated)")
    .option("--decisions <decisions>", "Key decisions made (;; separated)")
    .option("--state <state>", "Current state / where you left off")
    .option("--next-steps <nextSteps>", "Next steps (;; separated)")
    .option("--blockers <blockers>", "Blockers (;; separated)")
    .option("--questions <questions>", "Open questions for the next agent (;; separated)")
    .option("--files <files>", "Key files the next agent should read first (comma separated)")
    .option("--agent <id>", AGENT_HELP)
    .option("--model <model>", "Model that did the work, e.g. claude-opus-5-5, gpt-5")
    .option("--session-id <id>", "The agent's own session id, for traceability")
    .action(save_1.saveCommand);
program
    .command("resume")
    .description("Generate context prompt for AI tools")
    .option("-b, --branch <branch>", "Resume context from a specific branch")
    .option("--stdout", "Output to stdout instead of clipboard")
    .option("--for <agent>", "Tailor for the receiving agent (format + handoffs addressed to it)")
    .option("-f, --format <format>", "markdown | xml | json")
    .option("--budget <tokens>", "Approximate token ceiling; drops low-priority sections to fit")
    .option("--no-protocol", "Omit the instructions telling the receiver how to save/hand back")
    .action(resume_1.resumeCommand);
program
    .command("log")
    .description("View context history")
    .option("-a, --all", "Show all branches")
    .option("-n, --count <n>", "Number of entries to show", "10")
    .action(log_1.logCommand);
program
    .command("diff")
    .description("Show what changed since the last context save")
    .action(diff_1.diffCommand);
// v0.2 — Team Features
program
    .command("handoff [assignee] [message]")
    .description("Hand off work to a teammate or another agent (any provider)")
    .option("--to <agent>", "Receiving agent id or teammate (non-interactive)")
    .option("--agent <id>", AGENT_HELP)
    .option("--model <model>", "Model that did the work")
    .option("--task <task>", "Task summary (defaults to the latest saved task)")
    .option("--state <state>", "Where the work stands")
    .option("--decisions <decisions>", "Key decisions (;; separated)")
    .option("--approaches <approaches>", "Approaches tried (;; separated)")
    .option("--next-steps <nextSteps>", "Next steps (;; separated)")
    .option("--blockers <blockers>", "Blockers (;; separated)")
    .option("--questions <questions>", "Open questions (;; separated)")
    .option("--files <files>", "Key files to read first (comma separated)")
    .option("--accept", "Accept open handoffs addressed to --agent")
    .option("--done", "Mark handoffs you accepted as done")
    .option("--print", "Also print the receiver's briefing")
    .action((assignee, message, opts) => (0, handoff_1.handoffCommand)(assignee, message, opts));
program
    .command("agents [action]")
    .description("Wire the shared-context protocol into every agent's instruction file (list | install | sync | remove)")
    .option("--only <agents>", "Comma-separated agent ids (default: all)")
    .option("--embed", "Inline the latest context snapshot (for agents without shell/MCP)")
    .action((action, opts) => (0, agents_1.agentsCommand)(action, opts));
program
    .command("export")
    .description("Export context as a portable bundle or a prompt")
    .option("-b, --branch <branch>", "Branch to export (default: current)")
    .option("-a, --all", "Export all branches")
    .option("-f, --format <format>", "bundle | markdown | xml | json", "bundle")
    .option("--for <agent>", "Tailor prompt formats for the receiving agent")
    .option("-o, --output <file>", "Write to file instead of stdout")
    .action(portable_1.exportCommand);
program
    .command("import <file>")
    .description("Import a bundle produced by `devctx export` (use - for stdin)")
    .option("-b, --branch <branch>", "Force entries onto this branch")
    .action(portable_1.importCommand);
program
    .command("share")
    .description("Share .devctx/ via git for team collaboration")
    .option("--stop", "Stop sharing (add .devctx/ back to .gitignore)")
    .action(share_1.shareCommand);
// v0.3 — Auto-Capture
program
    .command("watch")
    .description("Watch for file changes and auto-save context")
    .option("-i, --interval <minutes>", "Auto-save interval in minutes", "5")
    .action(watch_1.watchCommand);
program
    .command("hook <action>")
    .description("Manage git hooks (install/remove)")
    .action(hook_1.hookCommand);
// v0.4 — AI-Powered
program
    .command("summarize")
    .description("Auto-generate context from git diff + commits using AI")
    .action(summarize_1.summarizeCommand);
program
    .command("suggest")
    .description("AI-powered next step suggestions")
    .action(suggest_1.suggestCommand);
program
    .command("compress")
    .description("Compress old context entries using AI")
    .action(compress_1.compressCommand);
program
    .command("config [action] [key] [value]")
    .description("Manage DevContext configuration (list/get/set)")
    .action(config_cmd_1.configCommand);
program.parse();
