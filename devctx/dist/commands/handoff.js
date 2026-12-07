"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.handoffCommand = handoffCommand;
const chalk_1 = __importDefault(require("chalk"));
const inquirer_1 = __importDefault(require("inquirer"));
const context_1 = require("../core/context");
const git_1 = require("../core/git");
const agents_1 = require("../core/agents");
const prompt_1 = require("../core/prompt");
/**
 * Hand work to a teammate or to another agent.
 *
 *   devctx handoff @alice "auth flow half done"                 human → human (interactive if args missing)
 *   devctx handoff --to codex --agent claude-code "write tests"  agent → agent, non-interactive
 *   devctx handoff --accept --agent codex                         receiver claims it
 *   devctx handoff --done --agent codex                           receiver closes it
 */
async function handoffCommand(assignee, message, options = {}) {
    if (!(await (0, context_1.isInitialized)())) {
        console.log(chalk_1.default.red("✗ DevContext not initialized. Run `devctx init` first."));
        return;
    }
    try {
        const me = (0, agents_1.detectAgent)({ name: options.agent, model: options.model });
        if (options.accept || options.done) {
            await closeHandoff(me.name, options.done ? "done" : "accepted");
            return;
        }
        // `devctx handoff --to codex "note"` passes the note as the first positional.
        if (options.to && assignee && !message) {
            message = assignee;
            assignee = undefined;
        }
        let target = options.to ? (0, agents_1.canonicalAgentId)(options.to) : assignee?.replace(/^@/, "") || "";
        let note = message || "";
        const agentMode = Boolean(options.to || options.agent || process.env.DEVCTX_AGENT || me.name !== "human");
        const branch = await (0, git_1.getCurrentBranch)();
        const previous = (await (0, context_1.loadBranchContext)(branch)).slice(-1)[0];
        let task = options.task || previous?.task || "";
        let currentState = options.state || "";
        let nextSteps = (0, context_1.splitList)(options.nextSteps);
        let blockers = (0, context_1.splitList)(options.blockers);
        if (!agentMode && (!target || !note)) {
            // Human flow: ask only for what is missing.
            const answers = await inquirer_1.default.prompt([
                ...(!target ? [{ type: "input", name: "assignee", message: "Who are you handing off to? (teammate or agent id)", validate: (i) => i.length > 0 || "Required" }] : []),
                ...(!note ? [{ type: "input", name: "note", message: "Handoff note (what they need to know):", validate: (i) => i.length > 0 || "Required" }] : []),
                { type: "input", name: "task", message: "What were you working on?", default: task || undefined, validate: (i) => i.length > 0 || "Required" },
                { type: "input", name: "currentState", message: "Where did you leave off?", validate: (i) => i.length > 0 || "Required" },
                { type: "input", name: "nextSteps", message: "What comes next? (comma-separated)", default: "" },
                { type: "input", name: "blockers", message: "Any blockers? (comma-separated)", default: "" },
            ]);
            target = target || answers.assignee.replace(/^@/, "");
            note = note || answers.note;
            task = answers.task;
            currentState = answers.currentState;
            nextSteps = (0, context_1.splitList)(answers.nextSteps, ",");
            blockers = (0, context_1.splitList)(answers.blockers, ",");
        }
        if (!target)
            target = "any";
        if (!note) {
            console.log(chalk_1.default.red("✗ A handoff note is required: devctx handoff --to <agent> \"<note>\""));
            return;
        }
        const entry = await (0, context_1.buildEntry)({
            task: task || `Handoff to ${target}`,
            goal: previous?.goal,
            approaches: (0, context_1.splitList)(options.approaches),
            decisions: (0, context_1.splitList)(options.decisions),
            currentState: currentState || note,
            nextSteps: nextSteps.length ? nextSteps : previous?.nextSteps || [],
            blockers: blockers.length ? blockers : undefined,
            openQuestions: (0, context_1.splitList)(options.questions).length ? (0, context_1.splitList)(options.questions) : undefined,
            keyFiles: (0, context_1.splitList)(options.files, ",").length ? (0, context_1.splitList)(options.files, ",") : undefined,
            agent: me,
            source: "handoff",
            assignee: target,
            handoffNote: note,
            handoff: { from: me.name, to: target, status: "open" },
        });
        await (0, context_1.saveContext)(entry);
        console.log(chalk_1.default.green(`\n✓ Handoff created: ${(0, agents_1.agentLabel)(me)} → ${chalk_1.default.bold(target)}`));
        console.log(chalk_1.default.gray(`  Branch: ${entry.branch}`));
        console.log(chalk_1.default.cyan(`\n  📝 ${note}\n`));
        console.log(chalk_1.default.gray(`  Receiver resumes with: ${chalk_1.default.white(`devctx resume --for ${target}`)}`));
        if (options.print) {
            console.log("\n" + (0, prompt_1.generatePrompt)(await (0, context_1.loadBranchContext)(entry.branch), { forAgent: target }));
        }
    }
    catch (err) {
        console.log(chalk_1.default.red(`✗ Error: ${err.message}`));
    }
}
async function closeHandoff(me, status) {
    const list = status === "accepted"
        ? await (0, context_1.loadOpenHandoffs)(me)
        : (await (0, context_1.loadEntries)()).filter((e) => e.handoff?.status === "accepted" && e.handoff.acceptedBy === me);
    if (list.length === 0) {
        console.log(chalk_1.default.yellow(`⚠ No ${status === "accepted" ? "open" : "accepted"} handoffs for ${me}.`));
        return;
    }
    for (const e of list) {
        await (0, context_1.updateContext)(e.id, (cur) => ({
            ...cur,
            handoff: {
                ...cur.handoff,
                status,
                acceptedBy: cur.handoff.acceptedBy || me,
                acceptedAt: cur.handoff.acceptedAt || new Date().toISOString(),
            },
        }));
        console.log(chalk_1.default.green(`✓ Handoff from ${e.handoff.from} ${status} by ${me}: ${e.handoffNote ?? e.task}`));
    }
}
