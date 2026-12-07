"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const os_1 = __importDefault(require("os"));
const parser_1 = require("./parser");
jest.mock("os", () => ({ ...jest.requireActual("os"), homedir: jest.fn() }));
const TEST_DIR = path_1.default.join(__dirname, "../../test-temp-providers");
const HOME = path_1.default.join(TEST_DIR, "home");
const REPO = path_1.default.join(TEST_DIR, "repo");
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
beforeEach(() => {
    fs_1.default.rmSync(TEST_DIR, { recursive: true, force: true });
    fs_1.default.mkdirSync(HOME, { recursive: true });
    fs_1.default.mkdirSync(REPO, { recursive: true });
    os_1.default.homedir.mockReturnValue(HOME);
    delete process.env.CODEX_HOME;
});
afterAll(() => fs_1.default.rmSync(TEST_DIR, { recursive: true, force: true }));
function writeCodexSession(cwd, name = "rollout-2026-12-01T10-00-00-abc.jsonl") {
    const dir = path_1.default.join(HOME, ".codex", "sessions", "2026", "12", "01");
    fs_1.default.mkdirSync(dir, { recursive: true });
    fs_1.default.writeFileSync(path_1.default.join(dir, name), jsonl([
        { timestamp: "t", type: "session_meta", payload: { id: "codex-sess-1", cwd } },
        { timestamp: "t", type: "turn_context", payload: { cwd, model: "gpt-5-codex" } },
        { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context><cwd>x</cwd></environment_context>" }] } },
        { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Add rate limiting to the API gateway" }] } },
        { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "I decided to use a token bucket in Redis instead of in-memory counters. Next steps:\n- add tests\n- document limits" }] } },
    ]));
}
describe("Codex CLI extraction", () => {
    test("reads the session whose cwd is this repo", async () => {
        writeCodexSession(REPO);
        const r = await (0, parser_1.extractFromCodex)(REPO);
        expect(r?.task).toBe("Add rate limiting to the API gateway");
        expect(r?.sessionId).toBe("codex-sess-1");
        expect(r?.model).toBe("gpt-5-codex");
        expect(r?.decisions.join(" ")).toMatch(/token bucket/);
        expect(r?.nextSteps).toContain("add tests");
    });
    test("ignores sessions from other repos", async () => {
        writeCodexSession(path_1.default.join(TEST_DIR, "other"));
        expect(await (0, parser_1.extractFromCodex)(REPO)).toBeNull();
    });
});
describe("Gemini CLI extraction", () => {
    test("reads chats under sha256(projectRoot)", async () => {
        const dir = path_1.default.join(HOME, ".gemini", "tmp", (0, parser_1.geminiProjectHashes)(REPO)[0], "chats");
        fs_1.default.mkdirSync(dir, { recursive: true });
        fs_1.default.writeFileSync(path_1.default.join(dir, "session-1.json"), JSON.stringify({
            sessionId: "gem-1",
            messages: [
                { type: "user", content: "Migrate the CI from Travis to GitHub Actions" },
                { type: "gemini", model: "gemini-3-pro", content: "Going with a matrix build across Node 20 and 22 because both are supported." },
            ],
        }));
        const r = await (0, parser_1.extractFromGeminiCli)(REPO);
        expect(r?.task).toBe("Migrate the CI from Travis to GitHub Actions");
        expect(r?.sessionId).toBe("gem-1");
        expect(r?.model).toBe("gemini-3-pro");
    });
});
describe("source selection", () => {
    test("picks the most recent repo-scoped session across providers and tags the agent", async () => {
        writeCodexSession(REPO);
        // Older Claude Code session for the same repo.
        const claudeDir = path_1.default.join(HOME, ".claude", "projects", (0, parser_1.claudeProjectDirName)(REPO));
        fs_1.default.mkdirSync(claudeDir, { recursive: true });
        const claudeFile = path_1.default.join(claudeDir, "s.jsonl");
        fs_1.default.writeFileSync(claudeFile, jsonl([{ type: "user", sessionId: "c1", message: { content: "Old Claude task here" } }]));
        const past = new Date(Date.now() - 3600000);
        fs_1.default.utimesSync(claudeFile, past, past);
        const r = await (0, parser_1.extractFromEditorSessions)(REPO);
        expect(r?.agent).toBe("codex");
        const onlyClaude = await (0, parser_1.extractFromEditorSessions)(REPO, "claude-code");
        expect(onlyClaude?.agent).toBe("claude-code");
        expect(onlyClaude?.task).toBe("Old Claude task here");
    });
    test("Claude project dir encoding matches Claude Code (Windows and POSIX)", () => {
        expect((0, parser_1.claudeProjectDirName)(REPO)).toBe(path_1.default.resolve(REPO).replace(/[^a-zA-Z0-9]/g, "-"));
    });
});
