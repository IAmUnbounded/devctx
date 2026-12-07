"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveCommand = saveCommand;
const chalk_1 = __importDefault(require("chalk"));
const inquirer_1 = __importDefault(require("inquirer"));
const context_1 = require("../core/context");
const git_1 = require("../core/git");
const agents_1 = require("../core/agents");
const parser_1 = require("../core/parser");
async function saveCommand(message, options) {
    if (!(await (0, context_1.isInitialized)())) {
        console.log(chalk_1.default.red("✗ DevContext not initialized. Run `devctx init` first."));
        return;
    }
    try {
        let task = message || "";
        let approaches = [];
        let decisions = [];
        let currentState = "";
        let nextSteps = [];
        let blockers = [];
        let source = "manual";
        let extractedAgent = {};
        // Check if structured flags were provided (AI agent mode)
        const hasStructuredInput = options?.approaches || options?.decisions || options?.state || options?.nextSteps || options?.blockers;
        if (options?.auto) {
            // Auto-extract mode — read from editor session data
            console.log(chalk_1.default.gray("  Scanning editor sessions for context..."));
            const extracted = await (0, parser_1.extractFromEditorSessions)(await (0, git_1.getRepoRoot)(), options.from);
            if (extracted) {
                task = message || extracted.task;
                approaches = extracted.approaches;
                decisions = extracted.decisions;
                currentState = extracted.currentState;
                nextSteps = extracted.nextSteps;
                blockers = extracted.blockers;
                source = `auto:${extracted.source}`;
                extractedAgent = { name: extracted.agent, sessionId: extracted.sessionId, model: extracted.model };
                console.log(chalk_1.default.gray(`  Found context from: ${extracted.source}`));
            }
            else {
                console.log(chalk_1.default.yellow("⚠ No editor session data found. Using message only."));
                task = message || "Session (auto-extract found nothing)";
                currentState = message || "";
            }
        }
        else if (hasStructuredInput && message) {
            // Programmatic mode — AI agent is passing structured context
            task = message;
            approaches = (0, context_1.splitList)(options?.approaches);
            decisions = (0, context_1.splitList)(options?.decisions);
            currentState = options?.state || message;
            nextSteps = (0, context_1.splitList)(options?.nextSteps);
            blockers = (0, context_1.splitList)(options?.blockers);
        }
        else if (!message) {
            // Interactive mode
            const answers = await inquirer_1.default.prompt([
                {
                    type: "input",
                    name: "task",
                    message: "What were you working on?",
                    validate: (input) => input.length > 0 || "Task description is required",
                },
                {
                    type: "input",
                    name: "approaches",
                    message: "What approaches did you try? (comma-separated, or skip)",
                    default: "",
                },
                {
                    type: "input",
                    name: "decisions",
                    message: "Key decisions made? (comma-separated, or skip)",
                    default: "",
                },
                {
                    type: "input",
                    name: "currentState",
                    message: "Where did you leave off?",
                    validate: (input) => input.length > 0 || "Current state is required",
                },
                {
                    type: "input",
                    name: "nextSteps",
                    message: "What comes next? (comma-separated, or skip)",
                    default: "",
                },
                {
                    type: "input",
                    name: "blockers",
                    message: "Any blockers? (comma-separated, or skip)",
                    default: "",
                },
            ]);
            task = answers.task;
            approaches = (0, context_1.splitList)(answers.approaches, ",");
            decisions = (0, context_1.splitList)(answers.decisions, ",");
            currentState = answers.currentState;
            nextSteps = (0, context_1.splitList)(answers.nextSteps, ",");
            blockers = (0, context_1.splitList)(answers.blockers, ",");
        }
        else {
            // Simple message mode
            currentState = message;
        }
        const questions = (0, context_1.splitList)(options?.questions);
        const keyFiles = (0, context_1.splitList)(options?.files, ",");
        const entry = await (0, context_1.buildEntry)({
            task,
            goal: options?.goal,
            approaches,
            decisions,
            currentState,
            nextSteps,
            blockers: blockers.length > 0 ? blockers : undefined,
            openQuestions: questions.length > 0 ? questions : undefined,
            keyFiles: keyFiles.length > 0 ? keyFiles : undefined,
            // Explicit flags win; otherwise credit the agent whose transcript we parsed.
            agent: (0, agents_1.detectAgent)({
                name: options?.agent || extractedAgent.name,
                model: options?.model || extractedAgent.model,
                sessionId: options?.sessionId || extractedAgent.sessionId,
            }),
            source,
            assignee: options?.assignee,
            handoffNote: options?.handoffNote,
        });
        await (0, context_1.saveContext)(entry);
        console.log(chalk_1.default.green(`✓ Context saved for branch: ${chalk_1.default.bold(entry.branch)}`) + chalk_1.default.gray(` (by ${entry.agent?.name})`));
        console.log(chalk_1.default.gray(`  ${entry.filesChanged.length} files changed, ${entry.recentCommits.length} recent commits captured`));
        if (approaches.length > 0) {
            console.log(chalk_1.default.gray(`  ${approaches.length} approaches, ${decisions.length} decisions recorded`));
        }
    }
    catch (err) {
        console.log(chalk_1.default.red(`✗ Error: ${err.message}`));
    }
}
