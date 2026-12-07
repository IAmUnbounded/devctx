import chalk from "chalk";
import { isInitialized, loadBranchContext } from "../core/context";
import { getCurrentBranch } from "../core/git";
import { generatePrompt, PromptFormat } from "../core/prompt";
import { findAgent } from "../core/agents";
import { copyToClipboard } from "../utils/clipboard";

export interface ResumeOptions {
  branch?: string;
  stdout?: boolean;
  for?: string;
  format?: string;
  budget?: string;
  protocol?: boolean;
}

export async function resumeCommand(options: ResumeOptions = {}) {
  if (!(await isInitialized())) {
    console.log(chalk.red("✗ DevContext not initialized. Run `devctx init` first."));
    return;
  }

  try {
    const branch = options.branch || (await getCurrentBranch());
    const entries = await loadBranchContext(branch);

    if (entries.length === 0) {
      console.log(chalk.yellow(`⚠ No context found for branch: ${branch}`));
      console.log(chalk.gray("  Run `devctx save` to capture context first."));
      return;
    }

    const format = options.format as PromptFormat | undefined;
    if (format && !["markdown", "xml", "json"].includes(format)) {
      console.log(chalk.red(`✗ Unknown format "${format}". Use markdown, xml or json.`));
      return;
    }

    const prompt = generatePrompt(entries, {
      forAgent: options.for,
      format,
      budget: options.budget ? parseInt(options.budget, 10) : undefined,
      protocol: options.protocol,
    });

    if (options.stdout) {
      process.stdout.write(prompt);
      return;
    }
    if (await copyToClipboard(prompt)) {
      const target = findAgent(options.for)?.label ?? "any AI tool";
      console.log(chalk.green("📋 Context copied to clipboard!"));
      console.log(chalk.gray(`  Branch: ${branch} | ${entries.length} sessions | Paste into ${target}`));
    } else {
      process.stdout.write(prompt); // clipboard unavailable (headless, SSH)
    }
  } catch (err: any) {
    console.log(chalk.red(`✗ Error: ${err.message}`));
  }
}
