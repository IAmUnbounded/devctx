import fs from "fs";
import chalk from "chalk";
import { v4 as uuid } from "uuid";
import { isInitialized, loadBranchContext, loadEntries, saveContext } from "../core/context";
import { getCurrentBranch } from "../core/git";
import { generatePrompt, PromptFormat } from "../core/prompt";
import { ContextEntry, SCHEMA_VERSION } from "../core/types";

/*
 * Export/import a portable bundle. Use it to move context where git does not
 * reach: another machine, a cloud agent's sandbox, or an agent framework that
 * talks to a model API directly (feed the JSON into its system prompt).
 */

export interface Bundle {
  format: "devctx-bundle";
  schemaVersion: number;
  exportedAt: string;
  entries: ContextEntry[];
}

export async function exportCommand(options: { branch?: string; all?: boolean; format?: string; output?: string; for?: string }) {
  if (!(await isInitialized())) {
    console.log(chalk.red("✗ DevContext not initialized. Run `devctx init` first."));
    return;
  }
  try {
    const entries = options.all
      ? await loadEntries()
      : await loadBranchContext(options.branch || (await getCurrentBranch()));
    if (entries.length === 0) {
      console.error(chalk.yellow("⚠ Nothing to export."));
      return;
    }

    const format = options.format || "bundle";
    let out: string;
    if (format === "bundle") {
      const bundle: Bundle = { format: "devctx-bundle", schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), entries };
      out = JSON.stringify(bundle, null, 2);
    } else if (["markdown", "xml", "json"].includes(format)) {
      out = generatePrompt(entries, { format: format as PromptFormat, forAgent: options.for });
    } else {
      console.error(chalk.red(`✗ Unknown format "${format}". Use bundle, markdown, xml or json.`));
      return;
    }

    if (options.output) {
      fs.writeFileSync(options.output, out);
      console.error(chalk.green(`✓ Exported ${entries.length} entries to ${options.output}`));
    } else {
      process.stdout.write(out + "\n");
    }
  } catch (err: any) {
    console.error(chalk.red(`✗ Error: ${err.message}`));
  }
}

/** Entries from a file may predate fields that are required today. */
type LooseEntry = Partial<ContextEntry> & Pick<ContextEntry, "task" | "timestamp">;

export function parseBundle(raw: string): LooseEntry[] {
  const data = JSON.parse(raw);
  const list: unknown[] = Array.isArray(data) ? data : data?.format === "devctx-bundle" ? data.entries : [data];
  return list.filter(
    (e): e is LooseEntry =>
      !!e && typeof e === "object" && typeof (e as LooseEntry).task === "string" && typeof (e as LooseEntry).timestamp === "string"
  );
}

export async function importCommand(file: string, options: { branch?: string }) {
  if (!(await isInitialized())) {
    console.log(chalk.red("✗ DevContext not initialized. Run `devctx init` first."));
    return;
  }
  try {
    const raw = file === "-" ? fs.readFileSync(0, "utf-8") : fs.readFileSync(file, "utf-8");
    const incoming = parseBundle(raw);
    const existing = new Set((await loadEntries()).map((e) => e.id));
    let added = 0;
    for (const e of incoming) {
      if (e.id && existing.has(e.id)) continue;
      await saveContext({
        approaches: [],
        decisions: [],
        nextSteps: [],
        filesChanged: [],
        filesStaged: [],
        recentCommits: [],
        currentState: "",
        author: "unknown",
        repo: "unknown",
        ...e,
        id: e.id || uuid(),
        branch: options.branch || e.branch || (await getCurrentBranch()),
        source: e.source || "import",
      });
      added++;
    }
    console.log(chalk.green(`✓ Imported ${added} entries`) + chalk.gray(` (${incoming.length - added} already present)`));
  } catch (err: any) {
    console.log(chalk.red(`✗ Error: ${err.message}`));
  }
}
