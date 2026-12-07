import fs from "fs";
import path from "path";
import os from "os";
import readline from "readline";
import crypto from "crypto";

export interface ExtractedContext {
    task: string;
    approaches: string[];
    decisions: string[];
    currentState: string;
    nextSteps: string[];
    blockers: string[];
    source: string;
    /** Canonical id of the agent whose session this came from. */
    agent?: string;
    sessionId?: string;
    model?: string;
    /** When the underlying session was last written (ms); used to pick the freshest source. */
    mtime?: number;
}

type Extractor = (repoPath: string) => Promise<ExtractedContext | null>;

/** Sources that can be tied to this repo, newest wins. */
const REPO_SCOPED: Record<string, Extractor> = {
    "claude-code": (p) => extractFromClaudeCode(p),
    codex: (p) => extractFromCodex(p),
    "gemini-cli": (p) => extractFromGeminiCli(p),
};

/** Sources with no reliable repo mapping: only used when nothing repo-scoped exists. */
const UNSCOPED: Record<string, Extractor> = {
    antigravity: (p) => extractFromAntigravity(p),
    cursor: (p) => extractFromCursor(p),
};

/**
 * Attempt to auto-extract context from AI editor session data.
 * Scans Claude Code, Antigravity, Cursor, and Windsurf storage.
 */
export async function extractFromEditorSessions(
    repoPath: string,
    only?: string
): Promise<ExtractedContext | null> {
    const run = async (table: Record<string, Extractor>) => {
        const found: ExtractedContext[] = [];
        for (const [name, extractor] of Object.entries(table)) {
            if (only && only !== name) continue;
            try {
                const result = await extractor(repoPath);
                if (result && result.task) found.push({ agent: name, ...result });
            } catch {
                // A broken or unfamiliar store should never block the others.
            }
        }
        return found.sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0))[0] ?? null;
    };
    return (await run(REPO_SCOPED)) ?? (await run(UNSCOPED));
}

/** Claude Code names project folders by replacing every non-alphanumeric char with "-". */
export function claudeProjectDirName(repoPath: string): string {
    return path.resolve(repoPath).replace(/[^a-zA-Z0-9]/g, "-");
}

// -------------------------------------------------------------------
// Claude Code: ~/.claude/projects/<encoded-path>/<sessionId>.jsonl
// -------------------------------------------------------------------
async function extractFromClaudeCode(
    repoPath: string
): Promise<ExtractedContext | null> {
    const home = os.homedir();
    const claudeDir = path.join(home, ".claude", "projects");

    if (!fs.existsSync(claudeDir)) return null;

    const encodedPath = claudeProjectDirName(repoPath);
    const projectDirs = fs.readdirSync(claudeDir);
    const matchingDir =
        projectDirs.find((d) => d === encodedPath) ||
        projectDirs.find((d) => d.toLowerCase() === encodedPath.toLowerCase());

    if (!matchingDir) return null;

    const projectPath = path.join(claudeDir, matchingDir);

    // 1. The most recent session transcript says what is happening *now*.
    const jsonlFiles = fs
        .readdirSync(projectPath)
        .filter((f) => f.endsWith(".jsonl"))
        .map((f) => ({
            name: f,
            mtime: fs.statSync(path.join(projectPath, f)).mtime.getTime(),
        }))
        .sort((a, b) => b.mtime - a.mtime);

    if (jsonlFiles.length > 0) {
        const parsed = await parseClaudeSession(path.join(projectPath, jsonlFiles[0].name));
        if (parsed) return { ...parsed, mtime: jsonlFiles[0].mtime };
    }

    // 2. Fall back to long-lived memory files.
    const memoryDir = path.join(projectPath, "memory");
    if (fs.existsSync(memoryDir)) {
        const memoryResult = parseClaudeMemory(memoryDir);
        if (memoryResult) return { ...memoryResult, mtime: fs.statSync(memoryDir).mtime.getTime() };
    }
    return null;
}

function parseClaudeMemory(memoryDir: string): ExtractedContext | null {
    const files = fs.readdirSync(memoryDir).filter((f) => f.endsWith(".md"));
    if (files.length === 0) return null;

    let task = "";
    const decisions: string[] = [];
    const approaches: string[] = [];
    let currentState = "";
    const nextSteps: string[] = [];

    for (const file of files) {
        const content = fs.readFileSync(path.join(memoryDir, file), "utf-8");

        // Extract project description from memory
        if (file === "MEMORY.md") {
            const projectMatch = content.match(/##\s*Project\s*(?:Location|Overview)?\s*\n([\s\S]*?)(?=\n##|$)/i);
            if (projectMatch) {
                const lines = projectMatch[1].trim().split("\n").filter(Boolean);
                task = lines[0]?.replace(/^[-*]\s*\*\*.*?\*\*:\s*/, "").trim() || "";
            }
        }

        // Extract conventions as decisions
        const conventionMatch = content.match(/##\s*Conventions?\s*\n([\s\S]*?)(?=\n##|$)/i);
        if (conventionMatch) {
            const lines = conventionMatch[1].trim().split("\n").filter(Boolean);
            for (const line of lines.slice(0, 5)) {
                const cleaned = line.replace(/^[-*]\s*/, "").trim();
                if (cleaned.length > 10) decisions.push(cleaned);
            }
        }

        // Extract patterns as approaches
        const patternMatch = content.match(/##\s*Patterns?\s*\n([\s\S]*?)(?=\n##|$)/i);
        if (patternMatch) {
            const lines = patternMatch[1].trim().split("\n").filter(Boolean);
            for (const line of lines.slice(0, 5)) {
                const cleaned = line.replace(/^[-*]\s*/, "").trim();
                if (cleaned.length > 10) approaches.push(cleaned);
            }
        }
    }

    if (!task && decisions.length === 0) return null;

    return {
        task: task || "Project session (from Claude Code memory)",
        approaches,
        decisions,
        currentState: currentState || "Loaded from Claude Code memory files",
        nextSteps,
        blockers: [],
        source: "claude-code-memory",
    };
}

async function parseClaudeSession(
    sessionPath: string
): Promise<ExtractedContext | null> {
    const lines = await readLastLines(sessionPath, 500);
    const user: string[] = [];
    const assistant: string[] = [];
    let sessionId: string | undefined;
    let model: string | undefined;

    for (const line of lines) {
        try {
            const entry = JSON.parse(line);
            sessionId = sessionId || entry.sessionId;
            if (entry.type === "assistant" && entry.message?.model) model = entry.message.model;
            const text = extractMessageText(entry);
            if (!text || text.length < 5) continue;
            if (entry.type === "user" && !entry.isMeta) user.push(text);
            else if (entry.type === "assistant") assistant.push(text);
        } catch {
            // Skip malformed lines
        }
    }
    const result = summarizeTranscript(user, assistant, "claude-code-session");
    return result && { ...result, sessionId, model };
}

/**
 * Turn a raw transcript (any provider) into structured context:
 * first user message = intent, later assistant messages = decisions/state.
 */
export function summarizeTranscript(
    userMessages: string[],
    assistantMessages: string[],
    source: string
): ExtractedContext | null {
    // Agents inject environment/instruction blocks as user turns; they are not intent.
    const user = userMessages.filter((m) => !/^\s*<(environment_context|user_instructions|system-reminder|command-)/.test(m));
    if (user.length === 0) return null;

    const intent = user[0];
    const intentFirstLine = intent.split("\n")[0].trim();
    const task = intentFirstLine.length < 300 ? intentFirstLine : intent.slice(0, 200);

    const additionalRequests = user.slice(1, 3).map((m) => m.split("\n")[0].trim().slice(0, 200));
    const recentAssistant = assistantMessages.filter((m) => m.length > 20).slice(-10);

    return {
        task,
        approaches: [...additionalRequests.map((r) => `User also asked: ${r}`), ...extractApproaches(recentAssistant)],
        decisions: extractDecisions(recentAssistant),
        currentState: extractState(recentAssistant) || `Session data parsed from ${source}`,
        nextSteps: extractNextSteps(recentAssistant),
        blockers: [],
        source,
    };
}

function extractMessageText(entry: any): string {
    const content = entry.message?.content;
    if (!content) return "";
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
        return content
            .filter((c: any) => c.type === "text")
            .map((c: any) => c.text)
            .join("\n");
    }
    return "";
}

// -------------------------------------------------------------------
// Antigravity: ~/.gemini/antigravity/brain/<id>/
// -------------------------------------------------------------------
async function extractFromAntigravity(
    repoPath: string
): Promise<ExtractedContext | null> {
    const home = os.homedir();
    const brainDir = path.join(home, ".gemini", "antigravity", "brain");

    if (!fs.existsSync(brainDir)) return null;

    // Find most recent conversation that has artifacts
    const conversations = fs
        .readdirSync(brainDir)
        .map((d) => {
            const dir = path.join(brainDir, d);
            const taskFile = path.join(dir, "task.md");
            try {
                const stat = fs.existsSync(taskFile)
                    ? fs.statSync(taskFile)
                    : fs.statSync(dir);
                return { name: d, dir, taskFile, mtime: stat.mtime.getTime(), valid: true };
            } catch {
                return { name: d, dir, taskFile, mtime: 0, valid: false };
            }
        })
        .filter((d) => d.valid && fs.existsSync(d.taskFile))
        .sort((a, b) => b.mtime - a.mtime);

    if (conversations.length === 0) return null;

    const latest = conversations[0];

    // 1. Try to get the USER'S INTENT from implementation_plan.md
    //    The plan title and overview section capture what the user wanted
    let task = "";
    const decisions: string[] = [];
    const approaches: string[] = [];
    const planFile = path.join(latest.dir, "implementation_plan.md");
    if (fs.existsSync(planFile)) {
        const plan = fs.readFileSync(planFile, "utf-8");

        // First heading is the goal/intent
        const titleMatch = plan.match(/^#\s+(.+)$/m);
        if (titleMatch) {
            task = titleMatch[1].trim();
        }
    }

    // 2. Parse task.md for MORE SPECIFIC active task
    //    If we have a specific checklist item that is In Progress or Recently Done, use that as the main task
    const taskContent = fs.existsSync(latest.taskFile) ? fs.readFileSync(latest.taskFile, "utf-8") : "";
    if (taskContent) {
        // Look for in-progress items first (user specific notations like [-] or [/])
        const inProgressMatch = taskContent.match(/-\s+\[[/-]\]\s+(.+)$/m);
        if (inProgressMatch) {
            task = inProgressMatch[1].trim();
        } else {
            // Look for last completed item (likely what was just finished)
            const completedMatches = [...taskContent.matchAll(/-\s+\[x\]\s+(.+)$/gm)];
            if (completedMatches.length > 0) {
                // Use the last TWO completed items if available, to capture context + verification
                const lastTwo = completedMatches.slice(-2).map(m => m[1].trim());
                const combinedTask = lastTwo.join(" + ");

                // Combine with plan title if available for context
                task = task ? `${combinedTask} (Structure: ${task})` : combinedTask;
            }
        }
    }

    if (fs.existsSync(planFile)) {
        const plan = fs.readFileSync(planFile, "utf-8");

        // Proposed changes sections often contain file lists - WE WANT TO IGNORE THESE
        // Instead, look for "Important" or "Note" alerts which contain architectural decisions
        const alertMatches = plan.matchAll(/>\s*\[!(?:IMPORTANT|NOTE|WARNING|CAUTION)\]\s*\n((?:>\s*.*?\n)+)/gi);
        for (const match of alertMatches) {
            const alertText = match[1].replace(/^>\s*/gm, "").replace(/\*\*/g, "").trim();
            if (alertText.length > 20) {
                // Split into sentences and keep robust ones
                const sentences = alertText.split(/(\. |\n)/).filter(s => s.length > 20);
                decisions.push(...sentences.map(s => s.trim()));
            }
        }

        // Also look for bullet points in text that explain "why" (filtering out file links)
        const bulletPoints = plan.matchAll(/^-\s+(.+?)$/gm);
        for (const match of bulletPoints) {
            const text = match[1].trim();
            // Ignore file links or simple task lists
            if (text.startsWith("[") || text.includes("](file://")) continue;

            const sentences = text.split(/(\. |\n)/).filter(s => s.length > 20);
            for (const sentence of sentences) {
                // Use more flexible matching for decision verbs (decided, choosing, etc.)
                if (sentence.match(/\b(decid|chos|opt|select|prefer|us(?:e|ing)|going with|approach|architect|pattern|instead of)/i)) {
                    const cleaned = sentence.trim();
                    if (cleaned.length > 20) decisions.push(cleaned);
                }
            }
        }
        // Overview/description section captures the WHY
        const overviewMatch = plan.match(/##\s*(?:Overview|Context|Background)\s*\n([\s\S]*?)(?=\n##|$)/i);
        if (overviewMatch) {
            const overviewText = overviewMatch[1].trim();
            if (overviewText.length > 10) {
                approaches.push(overviewText.split("\n")[0].trim());
            }
        }

        // Proposed changes sections capture decisions - OLD LOGIC DEPRECATED
        // We now rely on Alerts and specific text patterns above
        // const decisionPatterns = plan.match(/####\s*\[.*?\]\s*\[(.+?)\]/gm) || [];
        // for (const d of decisionPatterns.slice(0, 5)) {
        //    const fileName = d.match(/\[([^\]]+)\]\s*$/)?.[1]?.trim();
        //    if (fileName) decisions.push(`Modified: ${fileName}`);
        // }
    }

    // 2. Try metadata.json files for stored summaries
    const metaFiles = ["task.md.metadata.json", "implementation_plan.md.metadata.json"];
    for (const metaFile of metaFiles) {
        const metaPath = path.join(latest.dir, metaFile);
        if (fs.existsSync(metaPath)) {
            try {
                const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
                if (meta.Summary && !task) {
                    task = meta.Summary.split("\n")[0].trim();
                }
                if (meta.Summary && meta.Summary.length > 50) {
                    // The metadata summary often contains the full intent
                    approaches.push(meta.Summary.split("\n")[0].trim());
                }
            } catch { }
        }
    }

    // 3. Parse task.md for next steps (already read content above)
    if (!task && taskContent) {
        task = extractTaskFromMarkdown(taskContent);
    }
    const nextSteps = extractIncompleteItems(taskContent);
    const completed = extractCompletedItems(taskContent);

    // 4. Parse walkthrough.md for current state
    let currentState = "";
    const walkthroughFile = path.join(latest.dir, "walkthrough.md");
    if (fs.existsSync(walkthroughFile)) {
        const walkthrough = fs.readFileSync(walkthroughFile, "utf-8");

        // The walkthrough title is often a good summary of what was accomplished
        const walkTitle = walkthrough.match(/^#\s+(.+)$/m);
        if (walkTitle && !currentState) {
            currentState = walkTitle[1].trim();
        }

        // Parse "Changes" or "What Was Built" or "Implementation" sections for Approaches/Decisions
        // These are usually more current than the plan. Support Level 2-4 headers.
        // Priority: Changes > Implementation Details > What Was Built
        let changesMatch = walkthrough.match(/#{2,4}\s*(?:Changes)\s*\n([\s\S]*?)(?=\n#{2,4} |$)/i);
        if (!changesMatch) {
            changesMatch = walkthrough.match(/#{2,4}\s*(?:Implementation Details?|What Was Built)\s*\n([\s\S]*?)(?=\n#{2,4} |$)/i);
        }
        if (changesMatch) {
            const changesText = changesMatch[1].trim();
            const changeLines = changesText.split("\n");

            for (const line of changeLines) {
                const cleaned = line.replace(/^[-*]\s*/, "").trim();
                if (cleaned.length < 10) continue;

                // If line contains decision keywords, treat as decision
                if (cleaned.match(/\b(decid|chos|opt|select|prefer|us(?:e|ing)|going with|approach|architect|pattern|instead of)/i)) {
                    // Only add if not already present (avoid dupes from plan)
                    if (!decisions.includes(cleaned)) {
                        decisions.push(cleaned);
                    }
                } else if (line.trim().startsWith("-") || line.trim().startsWith("*")) {
                    // Treat other bullet points as approaches/actions taken
                    if (!approaches.includes(cleaned) && !cleaned.startsWith("[")) {
                        approaches.push(cleaned);
                    }
                }
            }
        }

        // First section gives more detail for current state
        const firstSection = walkthrough.match(/##\s*.*?\n([\s\S]*?)(?=\n##|$)/);
        if (firstSection && !changesMatch) { // Only use first section if we didn't find specific changes
            const detail = firstSection[1].trim().slice(0, 300);
            currentState = currentState ? `${currentState}. ${detail}` : detail;
        } else if (changesMatch) {
            currentState = currentState ? `${currentState}. See approaches for details.` : "See approaches for details.";
        }
    }

    return {
        task: task || "Antigravity session",
        approaches: [
            ...approaches,
            ...completed.slice(0, 5).map((c) => `Done: ${c}`),
        ],
        decisions,
        currentState: currentState || "Loaded from Antigravity brain artifacts",
        nextSteps,
        blockers: [],
        source: "antigravity",
    };
}

// -------------------------------------------------------------------
// OpenAI Codex CLI: $CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl
// -------------------------------------------------------------------
const samePath = (a: string, b: string) =>
    path.resolve(a).replace(/[\\/]+$/, "").toLowerCase() === path.resolve(b).replace(/[\\/]+$/, "").toLowerCase();

/** Newest files under a YYYY/MM/DD tree, without walking all of history. */
function newestDatedFiles(root: string, limit: number): string[] {
    const out: string[] = [];
    const desc = (dir: string) =>
        fs.existsSync(dir) ? fs.readdirSync(dir).sort().reverse().map((d) => path.join(dir, d)) : [];
    for (const y of desc(root)) {
        for (const m of desc(y)) {
            for (const d of desc(m)) {
                if (!fs.statSync(d).isDirectory()) continue;
                const files = desc(d).filter((f) => f.endsWith(".jsonl"));
                files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
                out.push(...files);
                if (out.length >= limit) return out.slice(0, limit);
            }
        }
    }
    return out;
}

function codexText(content: any): string {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content
        .filter((c: any) => typeof c?.text === "string" && /text$/.test(c.type || "text"))
        .map((c: any) => c.text)
        .join("\n");
}

export async function extractFromCodex(repoPath: string): Promise<ExtractedContext | null> {
    const home = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
    const candidates = newestDatedFiles(path.join(home, "sessions"), 40);

    for (const file of candidates) {
        const lines = await readLastLines(file, 2000);
        let cwd: string | undefined;
        let sessionId: string | undefined;
        let model: string | undefined;
        const user: string[] = [];
        const assistant: string[] = [];

        for (const line of lines) {
            let entry: any;
            try {
                entry = JSON.parse(line);
            } catch {
                continue;
            }
            // Newer rollouts wrap items as {type, payload}; older ones are bare items.
            const item = entry.payload && entry.type !== "message" ? entry.payload : entry;
            if (entry.type === "session_meta") {
                cwd = item.cwd ?? cwd;
                sessionId = item.id ?? sessionId;
                continue;
            }
            if (entry.type === "turn_context") {
                cwd = cwd ?? item.cwd;
                model = item.model ?? model;
                continue;
            }
            if (!sessionId && entry.id && entry.instructions !== undefined) sessionId = entry.id;
            if (item.type !== "message") continue;
            const text = codexText(item.content);
            if (!cwd) cwd = text.match(/<cwd>([^<]+)<\/cwd>/)?.[1]?.trim();
            if (!text || text.length < 5) continue;
            if (item.role === "user") user.push(text);
            else if (item.role === "assistant") assistant.push(text);
        }

        if (!cwd || !samePath(cwd, repoPath)) continue;
        const result = summarizeTranscript(user, assistant, "codex-session");
        if (result) return { ...result, sessionId, model, mtime: fs.statSync(file).mtimeMs };
    }
    return null;
}

// -------------------------------------------------------------------
// Gemini CLI: ~/.gemini/tmp/<sha256(projectRoot)>/chats/session-*.json
// -------------------------------------------------------------------
function geminiText(content: any): string {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) return content.map((p: any) => (typeof p === "string" ? p : p?.text || "")).join("\n");
    return "";
}

export function geminiProjectHashes(repoPath: string): string[] {
    const variants = new Set([repoPath, path.resolve(repoPath)]);
    return [...variants].map((v) => crypto.createHash("sha256").update(v).digest("hex"));
}

export async function extractFromGeminiCli(repoPath: string): Promise<ExtractedContext | null> {
    const tmp = path.join(os.homedir(), ".gemini", "tmp");
    if (!fs.existsSync(tmp)) return null;

    for (const hash of geminiProjectHashes(repoPath)) {
        const projectDir = path.join(tmp, hash);
        if (!fs.existsSync(projectDir)) continue;

        // Full chats (user + model turns), newest first.
        const chatsDir = path.join(projectDir, "chats");
        const chats = fs.existsSync(chatsDir)
            ? fs
                  .readdirSync(chatsDir)
                  .filter((f) => f.endsWith(".json"))
                  .map((f) => path.join(chatsDir, f))
                  .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
            : [];
        for (const file of chats) {
            try {
                const chat = JSON.parse(fs.readFileSync(file, "utf-8"));
                const messages: any[] = chat.messages || [];
                const user = messages.filter((m) => m.type === "user").map((m) => geminiText(m.content));
                const model = messages.filter((m) => m.type === "gemini" || m.type === "model");
                const result = summarizeTranscript(user, model.map((m) => geminiText(m.content)), "gemini-cli-session");
                if (result) {
                    return {
                        ...result,
                        sessionId: chat.sessionId,
                        model: model.map((m) => m.model).filter(Boolean).pop(),
                        mtime: fs.statSync(file).mtimeMs,
                    };
                }
            } catch {
                // try the next file
            }
        }

        // Older versions only log user prompts.
        const logs = path.join(projectDir, "logs.json");
        if (fs.existsSync(logs)) {
            try {
                const entries: any[] = JSON.parse(fs.readFileSync(logs, "utf-8"));
                const last = entries[entries.length - 1];
                const session = entries.filter((e) => e.sessionId === last?.sessionId && e.type === "user");
                const result = summarizeTranscript(session.map((e) => String(e.message ?? "")), [], "gemini-cli-log");
                if (result) return { ...result, sessionId: last?.sessionId, mtime: fs.statSync(logs).mtimeMs };
            } catch {
                // ignore
            }
        }
    }
    return null;
}

// -------------------------------------------------------------------
// Cursor: ~/.cursor/ (basic search)
// -------------------------------------------------------------------
async function extractFromCursor(
    _repoPath: string
): Promise<ExtractedContext | null> {
    const home = os.homedir();
    const cursorDir = path.join(home, ".cursor");

    if (!fs.existsSync(cursorDir)) return null;

    // Cursor stores workspace state in various places
    const workspaceStorage = path.join(cursorDir, "User", "workspaceStorage");
    if (!fs.existsSync(workspaceStorage)) return null;

    // Look for recent conversation state files
    const workspaces = fs
        .readdirSync(workspaceStorage)
        .map((d) => ({
            name: d,
            path: path.join(workspaceStorage, d),
            mtime: fs.statSync(path.join(workspaceStorage, d)).mtime.getTime(),
        }))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 3);

    for (const ws of workspaces) {
        // Look for AI chat state
        const chatDb = path.join(ws.path, "state.vscdb");
        if (fs.existsSync(chatDb)) {
            // SQLite — would need sqlite3 dependency, skip for now
            return null;
        }
    }

    return null;
}

// -------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------

async function readLastLines(
    filePath: string,
    maxLines: number
): Promise<string[]> {
    const lines: string[] = [];
    const fileStream = fs.createReadStream(filePath, { encoding: "utf-8" });
    const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

    const buffer: string[] = [];
    for await (const line of rl) {
        buffer.push(line);
        if (buffer.length > maxLines * 2) {
            buffer.splice(0, maxLines); // keep a sliding window
        }
    }

    return buffer.slice(-maxLines);
}

function extractTaskFromMessages(messages: string[]): string {
    // First user message is usually the task
    const first = messages[0] || "";

    // If it starts with "Implement", "Build", "Fix", etc., use first line
    const firstLine = first.split("\n")[0].trim();
    if (firstLine.length > 10 && firstLine.length < 300) {
        return firstLine;
    }

    // Try to find a task-like sentence
    for (const msg of messages) {
        const match = msg.match(
            /(?:implement|build|fix|create|add|refactor|debug|optimize|update|migrate)\s+(.+?)(?:\.|$)/i
        );
        if (match) return match[0].trim().slice(0, 200);
    }

    return first.slice(0, 200);
}

function extractDecisions(messages: string[]): string[] {
    const decisions: string[] = [];
    const patterns = [
        /(?:decided|choosing|using|going with|switched to|picked)\s+(.+?)(?:\.|$)/gi,
        /(?:decision|chose|selected|opted for)\s*:?\s*(.+?)(?:\.|$)/gi,
    ];

    for (const msg of messages.slice(-10)) {
        const sentences = msg.split(/[.!?]\s+/);
        for (const sentence of sentences) {
            // Use more flexible matching for decision verbs (decided, choosing, etc.)
            if (sentence.match(/\b(decid|chos|opt|select|prefer|us(?:e|ing)|going with|approach|architect|pattern|instead of)/i)) {
                const cleaned = sentence.trim();
                // Avoid very short fragments
                if (cleaned.length > 20 && cleaned.length < 300 && !decisions.includes(cleaned)) {
                    decisions.push(cleaned);
                }
            }
        }
    }

    return decisions.slice(0, 10);
}

function extractApproaches(messages: string[]): string[] {
    const approaches: string[] = [];
    const patterns = [
        /(?:tried|approach|attempted|tested|experimented with)\s+(.+?)(?:\.|$)/gi,
        /(?:first|then|alternatively|instead)\s*,?\s*(?:I|we|let's)\s+(.+?)(?:\.|$)/gi,
    ];

    for (const msg of messages.slice(-10)) {
        for (const pattern of patterns) {
            pattern.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = pattern.exec(msg)) !== null) {
                const a = match[0].trim();
                if (a.length > 10 && a.length < 200 && !approaches.includes(a)) {
                    approaches.push(a);
                }
            }
        }
    }

    return approaches.slice(0, 8);
}

function extractState(messages: string[]): string {
    // Look at last assistant message for state
    const last = messages[messages.length - 1] || "";

    // Look for state indicators
    const stateMatch = last.match(
        /(?:currently|now|at this point|so far|status:?)\s*(.+?)(?:\.|$)/i
    );
    if (stateMatch) return stateMatch[0].trim().slice(0, 300);

    // Use last meaningful line
    const lines = last.split("\n").filter((l) => l.trim().length > 20);
    return lines[lines.length - 1]?.trim()?.slice(0, 300) || "";
}

function extractNextSteps(messages: string[]): string[] {
    const steps: string[] = [];

    for (const msg of messages.slice(-5)) {
        const nextMatch = msg.match(
            /(?:next steps?|todo|remaining|still need to|should also)\s*:?\s*\n?((?:\s*[-*\d.]+\s*.+\n?)+)/i
        );
        if (nextMatch) {
            const items = nextMatch[1]
                .split("\n")
                .map((l) => l.replace(/^[\s\-*\d.]+/, "").trim())
                .filter((l) => l.length > 5);
            steps.push(...items);
        }
    }

    return [...new Set(steps)].slice(0, 8);
}

function extractTaskFromMarkdown(content: string): string {
    // Get title from first heading
    const titleMatch = content.match(/^#\s+(.+)$/m);
    return titleMatch?.[1]?.trim() || "";
}

function extractIncompleteItems(content: string): string[] {
    const items: string[] = [];
    const matches = content.matchAll(/-\s+\[\s\]\s+(.+)$/gm);
    for (const m of matches) {
        items.push(m[1].trim());
    }
    return items.slice(0, 8);
}

function extractCompletedItems(content: string): string[] {
    const items: string[] = [];
    const matches = content.matchAll(/-\s+\[x\]\s+(.+)$/gm);
    for (const m of matches) {
        items.push(m[1].trim());
    }
    return items.slice(0, 8);
}
