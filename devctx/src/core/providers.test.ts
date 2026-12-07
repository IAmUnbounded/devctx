import fs from "fs";
import path from "path";
import os from "os";
import {
  extractFromCodex,
  extractFromGeminiCli,
  extractFromEditorSessions,
  geminiProjectHashes,
  claudeProjectDirName,
} from "./parser";

jest.mock("os", () => ({ ...jest.requireActual("os"), homedir: jest.fn() }));

const TEST_DIR = path.join(__dirname, "../../test-temp-providers");
const HOME = path.join(TEST_DIR, "home");
const REPO = path.join(TEST_DIR, "repo");

const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

beforeEach(() => {
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
  fs.mkdirSync(HOME, { recursive: true });
  fs.mkdirSync(REPO, { recursive: true });
  (os.homedir as jest.Mock).mockReturnValue(HOME);
  delete process.env.CODEX_HOME;
});
afterAll(() => fs.rmSync(TEST_DIR, { recursive: true, force: true }));

function writeCodexSession(cwd: string, name = "rollout-2026-12-01T10-00-00-abc.jsonl") {
  const dir = path.join(HOME, ".codex", "sessions", "2026", "12", "01");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, name),
    jsonl([
      { timestamp: "t", type: "session_meta", payload: { id: "codex-sess-1", cwd } },
      { timestamp: "t", type: "turn_context", payload: { cwd, model: "gpt-5-codex" } },
      { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context><cwd>x</cwd></environment_context>" }] } },
      { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Add rate limiting to the API gateway" }] } },
      { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "I decided to use a token bucket in Redis instead of in-memory counters. Next steps:\n- add tests\n- document limits" }] } },
    ])
  );
}

describe("Codex CLI extraction", () => {
  test("reads the session whose cwd is this repo", async () => {
    writeCodexSession(REPO);
    const r = await extractFromCodex(REPO);
    expect(r?.task).toBe("Add rate limiting to the API gateway");
    expect(r?.sessionId).toBe("codex-sess-1");
    expect(r?.model).toBe("gpt-5-codex");
    expect(r?.decisions.join(" ")).toMatch(/token bucket/);
    expect(r?.nextSteps).toContain("add tests");
  });

  test("ignores sessions from other repos", async () => {
    writeCodexSession(path.join(TEST_DIR, "other"));
    expect(await extractFromCodex(REPO)).toBeNull();
  });
});

describe("Gemini CLI extraction", () => {
  test("reads chats under sha256(projectRoot)", async () => {
    const dir = path.join(HOME, ".gemini", "tmp", geminiProjectHashes(REPO)[0], "chats");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "session-1.json"),
      JSON.stringify({
        sessionId: "gem-1",
        messages: [
          { type: "user", content: "Migrate the CI from Travis to GitHub Actions" },
          { type: "gemini", model: "gemini-3-pro", content: "Going with a matrix build across Node 20 and 22 because both are supported." },
        ],
      })
    );
    const r = await extractFromGeminiCli(REPO);
    expect(r?.task).toBe("Migrate the CI from Travis to GitHub Actions");
    expect(r?.sessionId).toBe("gem-1");
    expect(r?.model).toBe("gemini-3-pro");
  });
});

describe("source selection", () => {
  test("picks the most recent repo-scoped session across providers and tags the agent", async () => {
    writeCodexSession(REPO);
    // Older Claude Code session for the same repo.
    const claudeDir = path.join(HOME, ".claude", "projects", claudeProjectDirName(REPO));
    fs.mkdirSync(claudeDir, { recursive: true });
    const claudeFile = path.join(claudeDir, "s.jsonl");
    fs.writeFileSync(claudeFile, jsonl([{ type: "user", sessionId: "c1", message: { content: "Old Claude task here" } }]));
    const past = new Date(Date.now() - 3600_000);
    fs.utimesSync(claudeFile, past, past);

    const r = await extractFromEditorSessions(REPO);
    expect(r?.agent).toBe("codex");

    const onlyClaude = await extractFromEditorSessions(REPO, "claude-code");
    expect(onlyClaude?.agent).toBe("claude-code");
    expect(onlyClaude?.task).toBe("Old Claude task here");
  });

  test("Claude project dir encoding matches Claude Code (Windows and POSIX)", () => {
    expect(claudeProjectDirName(REPO)).toBe(path.resolve(REPO).replace(/[^a-zA-Z0-9]/g, "-"));
  });
});
