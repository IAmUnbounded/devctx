"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resumeCommand = resumeCommand;
const chalk_1 = __importDefault(require("chalk"));
const context_1 = require("../core/context");
const git_1 = require("../core/git");
const prompt_1 = require("../core/prompt");
const agents_1 = require("../core/agents");
const clipboard_1 = require("../utils/clipboard");
async function resumeCommand(options = {}) {
    if (!(await (0, context_1.isInitialized)())) {
        console.log(chalk_1.default.red("✗ DevContext not initialized. Run `devctx init` first."));
        return;
    }
    try {
        const branch = options.branch || (await (0, git_1.getCurrentBranch)());
        const entries = await (0, context_1.loadBranchContext)(branch);
        if (entries.length === 0) {
            console.log(chalk_1.default.yellow(`⚠ No context found for branch: ${branch}`));
            console.log(chalk_1.default.gray("  Run `devctx save` to capture context first."));
            return;
        }
        const format = options.format;
        if (format && !["markdown", "xml", "json"].includes(format)) {
            console.log(chalk_1.default.red(`✗ Unknown format "${format}". Use markdown, xml or json.`));
            return;
        }
        const prompt = (0, prompt_1.generatePrompt)(entries, {
            forAgent: options.for,
            format,
            budget: options.budget ? parseInt(options.budget, 10) : undefined,
            protocol: options.protocol,
        });
        if (options.stdout) {
            process.stdout.write(prompt);
            return;
        }
        if (await (0, clipboard_1.copyToClipboard)(prompt)) {
            const target = (0, agents_1.findAgent)(options.for)?.label ?? "any AI tool";
            console.log(chalk_1.default.green("📋 Context copied to clipboard!"));
            console.log(chalk_1.default.gray(`  Branch: ${branch} | ${entries.length} sessions | Paste into ${target}`));
        }
        else {
            process.stdout.write(prompt); // clipboard unavailable (headless, SSH)
        }
    }
    catch (err) {
        console.log(chalk_1.default.red(`✗ Error: ${err.message}`));
    }
}
