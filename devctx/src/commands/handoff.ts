import chalk from "chalk";
import inquirer from "inquirer";
import {
  isInitialized,
  saveContext,
  buildEntry,
  splitList,
  loadBranchContext,
  loadOpenHandoffs,
  loadEntries,
  updateContext,
} from "../core/context";
import { getCurrentBranch } from "../core/git";
import { canonicalAgentId, detectAgent, agentLabel } from "../core/agents";
import { generatePrompt } from "../core/prompt";
import { ContextEntry } from "../core/types";

export interface HandoffOptions {
  to?: string;
  agent?: string;
  model?: string;
  task?: string;
  state?: string;
  decisions?: string;
  approaches?: string;
  nextSteps?: string;
  blockers?: string;
  questions?: string;
  files?: string;
  accept?: boolean;
  done?: boolean;
  print?: boolean;
}

/**
 * Hand work to a teammate or to another agent.
 *
 *   devctx handoff @alice "auth flow half done"                 human → human (interactive if args missing)
 *   devctx handoff --to codex --agent claude-code "write tests"  agent → agent, non-interactive
 *   devctx handoff --accept --agent codex                         receiver claims it
 *   devctx handoff --done --agent codex                           receiver closes it
 */
export async function handoffCommand(assignee?: string, message?: string, options: HandoffOptions = {}) {
  if (!(await isInitialized())) {
    console.log(chalk.red("✗ DevContext not initialized. Run `devctx init` first."));
    return;
  }

  try {
    const me = detectAgent({ name: options.agent, model: options.model });

    if (options.accept || options.done) {
      await closeHandoff(me.name, options.done ? "done" : "accepted");
      return;
    }

    // `devctx handoff --to codex "note"` passes the note as the first positional.
    if (options.to && assignee && !message) {
      message = assignee;
      assignee = undefined;
    }
    let target = options.to ? canonicalAgentId(options.to) : assignee?.replace(/^@/, "") || "";
    let note = message || "";
    const agentMode = Boolean(options.to || options.agent || process.env.DEVCTX_AGENT || me.name !== "human");

    const branch = await getCurrentBranch();
    const previous = (await loadBranchContext(branch)).slice(-1)[0];

    let task = options.task || previous?.task || "";
    let currentState = options.state || "";
    let nextSteps = splitList(options.nextSteps);
    let blockers = splitList(options.blockers);

    if (!agentMode && (!target || !note)) {
      // Human flow: ask only for what is missing.
      const answers = await inquirer.prompt([
        ...(!target ? [{ type: "input" as const, name: "assignee", message: "Who are you handing off to? (teammate or agent id)", validate: (i: string) => i.length > 0 || "Required" }] : []),
        ...(!note ? [{ type: "input" as const, name: "note", message: "Handoff note (what they need to know):", validate: (i: string) => i.length > 0 || "Required" }] : []),
        { type: "input", name: "task", message: "What were you working on?", default: task || undefined, validate: (i: string) => i.length > 0 || "Required" },
        { type: "input", name: "currentState", message: "Where did you leave off?", validate: (i: string) => i.length > 0 || "Required" },
        { type: "input", name: "nextSteps", message: "What comes next? (comma-separated)", default: "" },
        { type: "input", name: "blockers", message: "Any blockers? (comma-separated)", default: "" },
      ]);
      target = target || answers.assignee.replace(/^@/, "");
      note = note || answers.note;
      task = answers.task;
      currentState = answers.currentState;
      nextSteps = splitList(answers.nextSteps, ",");
      blockers = splitList(answers.blockers, ",");
    }

    if (!target) target = "any";
    if (!note) {
      console.log(chalk.red("✗ A handoff note is required: devctx handoff --to <agent> \"<note>\""));
      return;
    }

    const entry: ContextEntry = await buildEntry({
      task: task || `Handoff to ${target}`,
      goal: previous?.goal,
      approaches: splitList(options.approaches),
      decisions: splitList(options.decisions),
      currentState: currentState || note,
      nextSteps: nextSteps.length ? nextSteps : previous?.nextSteps || [],
      blockers: blockers.length ? blockers : undefined,
      openQuestions: splitList(options.questions).length ? splitList(options.questions) : undefined,
      keyFiles: splitList(options.files, ",").length ? splitList(options.files, ",") : undefined,
      agent: me,
      source: "handoff",
      assignee: target,
      handoffNote: note,
      handoff: { from: me.name, to: target, status: "open" },
    });

    await saveContext(entry);

    console.log(chalk.green(`\n✓ Handoff created: ${agentLabel(me)} → ${chalk.bold(target)}`));
    console.log(chalk.gray(`  Branch: ${entry.branch}`));
    console.log(chalk.cyan(`\n  📝 ${note}\n`));
    console.log(chalk.gray(`  Receiver resumes with: ${chalk.white(`devctx resume --for ${target}`)}`));

    if (options.print) {
      console.log("\n" + generatePrompt(await loadBranchContext(entry.branch), { forAgent: target }));
    }
  } catch (err: any) {
    console.log(chalk.red(`✗ Error: ${err.message}`));
  }
}

async function closeHandoff(me: string, status: "accepted" | "done") {
  const list =
    status === "accepted"
      ? await loadOpenHandoffs(me)
      : (await loadEntries()).filter(
          (e) => e.handoff?.status === "accepted" && e.handoff.acceptedBy === me
        );
  if (list.length === 0) {
    console.log(chalk.yellow(`⚠ No ${status === "accepted" ? "open" : "accepted"} handoffs for ${me}.`));
    return;
  }
  for (const e of list) {
    await updateContext(e.id, (cur) => ({
      ...cur,
      handoff: {
        ...cur.handoff!,
        status,
        acceptedBy: cur.handoff!.acceptedBy || me,
        acceptedAt: cur.handoff!.acceptedAt || new Date().toISOString(),
      },
    }));
    console.log(chalk.green(`✓ Handoff from ${e.handoff!.from} ${status} by ${me}: ${e.handoffNote ?? e.task}`));
  }
}
