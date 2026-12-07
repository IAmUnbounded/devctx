import chalk from "chalk";
import inquirer from "inquirer";
import { isInitialized, saveContext, buildEntry, splitList } from "../core/context";
import { getRepoRoot } from "../core/git";
import { detectAgent } from "../core/agents";
import { AgentInfo } from "../core/types";
import { extractFromEditorSessions } from "../core/parser";

interface SaveOptions {
  goal?: string;
  approaches?: string;
  decisions?: string;
  state?: string;
  nextSteps?: string;
  blockers?: string;
  assignee?: string;
  handoffNote?: string;
  auto?: boolean;
  from?: string;
  agent?: string;
  model?: string;
  sessionId?: string;
  questions?: string;
  files?: string;
}

export async function saveCommand(message?: string, options?: SaveOptions) {
  if (!(await isInitialized())) {
    console.log(chalk.red("✗ DevContext not initialized. Run `devctx init` first."));
    return;
  }

  try {
    let task = message || "";
    let approaches: string[] = [];
    let decisions: string[] = [];
    let currentState = "";
    let nextSteps: string[] = [];
    let blockers: string[] = [];
    let source = "manual";
    let extractedAgent: Partial<AgentInfo> = {};

    // Check if structured flags were provided (AI agent mode)
    const hasStructuredInput =
      options?.approaches || options?.decisions || options?.state || options?.nextSteps || options?.blockers;

    if (options?.auto) {
      // Auto-extract mode — read from editor session data
      console.log(chalk.gray("  Scanning editor sessions for context..."));
      const extracted = await extractFromEditorSessions(await getRepoRoot(), options.from);

      if (extracted) {
        task = message || extracted.task;
        approaches = extracted.approaches;
        decisions = extracted.decisions;
        currentState = extracted.currentState;
        nextSteps = extracted.nextSteps;
        blockers = extracted.blockers;
        source = `auto:${extracted.source}`;
        extractedAgent = { name: extracted.agent, sessionId: extracted.sessionId, model: extracted.model };
        console.log(chalk.gray(`  Found context from: ${extracted.source}`));
      } else {
        console.log(chalk.yellow("⚠ No editor session data found. Using message only."));
        task = message || "Session (auto-extract found nothing)";
        currentState = message || "";
      }
    } else if (hasStructuredInput && message) {
      // Programmatic mode — AI agent is passing structured context
      task = message;
      approaches = splitList(options?.approaches);
      decisions = splitList(options?.decisions);
      currentState = options?.state || message;
      nextSteps = splitList(options?.nextSteps);
      blockers = splitList(options?.blockers);
    } else if (!message) {
      // Interactive mode
      const answers = await inquirer.prompt([
        {
          type: "input",
          name: "task",
          message: "What were you working on?",
          validate: (input: string) => input.length > 0 || "Task description is required",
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
          validate: (input: string) => input.length > 0 || "Current state is required",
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
      approaches = splitList(answers.approaches, ",");
      decisions = splitList(answers.decisions, ",");
      currentState = answers.currentState;
      nextSteps = splitList(answers.nextSteps, ",");
      blockers = splitList(answers.blockers, ",");
    } else {
      // Simple message mode
      currentState = message;
    }

    const questions = splitList(options?.questions);
    const keyFiles = splitList(options?.files, ",");
    const entry = await buildEntry({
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
      agent: detectAgent({
        name: options?.agent || extractedAgent.name,
        model: options?.model || extractedAgent.model,
        sessionId: options?.sessionId || extractedAgent.sessionId,
      }),
      source,
      assignee: options?.assignee,
      handoffNote: options?.handoffNote,
    });

    await saveContext(entry);
    console.log(chalk.green(`✓ Context saved for branch: ${chalk.bold(entry.branch)}`) + chalk.gray(` (by ${entry.agent?.name})`));
    console.log(
      chalk.gray(
        `  ${entry.filesChanged.length} files changed, ${entry.recentCommits.length} recent commits captured`
      )
    );
    if (approaches.length > 0) {
      console.log(chalk.gray(`  ${approaches.length} approaches, ${decisions.length} decisions recorded`));
    }
  } catch (err: any) {
    console.log(chalk.red(`✗ Error: ${err.message}`));
  }
}
