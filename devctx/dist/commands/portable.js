"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.exportCommand = exportCommand;
exports.parseBundle = parseBundle;
exports.importCommand = importCommand;
const fs_1 = __importDefault(require("fs"));
const chalk_1 = __importDefault(require("chalk"));
const uuid_1 = require("uuid");
const context_1 = require("../core/context");
const git_1 = require("../core/git");
const prompt_1 = require("../core/prompt");
const types_1 = require("../core/types");
async function exportCommand(options) {
    if (!(await (0, context_1.isInitialized)())) {
        console.log(chalk_1.default.red("✗ DevContext not initialized. Run `devctx init` first."));
        return;
    }
    try {
        const entries = options.all
            ? await (0, context_1.loadEntries)()
            : await (0, context_1.loadBranchContext)(options.branch || (await (0, git_1.getCurrentBranch)()));
        if (entries.length === 0) {
            console.error(chalk_1.default.yellow("⚠ Nothing to export."));
            return;
        }
        const format = options.format || "bundle";
        let out;
        if (format === "bundle") {
            const bundle = { format: "devctx-bundle", schemaVersion: types_1.SCHEMA_VERSION, exportedAt: new Date().toISOString(), entries };
            out = JSON.stringify(bundle, null, 2);
        }
        else if (["markdown", "xml", "json"].includes(format)) {
            out = (0, prompt_1.generatePrompt)(entries, { format: format, forAgent: options.for });
        }
        else {
            console.error(chalk_1.default.red(`✗ Unknown format "${format}". Use bundle, markdown, xml or json.`));
            return;
        }
        if (options.output) {
            fs_1.default.writeFileSync(options.output, out);
            console.error(chalk_1.default.green(`✓ Exported ${entries.length} entries to ${options.output}`));
        }
        else {
            process.stdout.write(out + "\n");
        }
    }
    catch (err) {
        console.error(chalk_1.default.red(`✗ Error: ${err.message}`));
    }
}
function parseBundle(raw) {
    const data = JSON.parse(raw);
    const list = Array.isArray(data) ? data : data?.format === "devctx-bundle" ? data.entries : [data];
    return list.filter((e) => !!e && typeof e === "object" && typeof e.task === "string" && typeof e.timestamp === "string");
}
async function importCommand(file, options) {
    if (!(await (0, context_1.isInitialized)())) {
        console.log(chalk_1.default.red("✗ DevContext not initialized. Run `devctx init` first."));
        return;
    }
    try {
        const raw = file === "-" ? fs_1.default.readFileSync(0, "utf-8") : fs_1.default.readFileSync(file, "utf-8");
        const incoming = parseBundle(raw);
        const existing = new Set((await (0, context_1.loadEntries)()).map((e) => e.id));
        let added = 0;
        for (const e of incoming) {
            if (e.id && existing.has(e.id))
                continue;
            await (0, context_1.saveContext)({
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
                id: e.id || (0, uuid_1.v4)(),
                branch: options.branch || e.branch || (await (0, git_1.getCurrentBranch)()),
                source: e.source || "import",
            });
            added++;
        }
        console.log(chalk_1.default.green(`✓ Imported ${added} entries`) + chalk_1.default.gray(` (${incoming.length - added} already present)`));
    }
    catch (err) {
        console.log(chalk_1.default.red(`✗ Error: ${err.message}`));
    }
}
