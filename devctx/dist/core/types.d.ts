/** Bumped when the on-disk entry shape changes in a way readers must know about. */
export declare const SCHEMA_VERSION = 2;
/**
 * Who produced an entry. Lets a receiving agent know that, e.g., the previous
 * session was Codex on gpt-5 rather than a human or Claude Code.
 */
export interface AgentInfo {
    /** Canonical agent id, e.g. "claude-code", "codex", "gemini-cli", "cursor", "human". */
    name: string;
    /** Vendor behind the agent, e.g. "anthropic", "openai", "google". */
    provider?: string;
    /** Model id if known, e.g. "claude-opus-5-5", "gpt-5". */
    model?: string;
    /** The agent's own session/conversation id, so its transcript can be found again. */
    sessionId?: string;
}
export type HandoffStatus = "open" | "accepted" | "done";
/** An explicit transfer of work from one agent (or person) to another. */
export interface Handoff {
    from: string;
    /** Target agent id or teammate handle. "any" means whichever agent resumes next. */
    to: string;
    status: HandoffStatus;
    acceptedBy?: string;
    acceptedAt?: string;
}
export interface ContextEntry {
    /** Absent on entries written before v2. */
    schemaVersion?: number;
    id: string;
    timestamp: string;
    branch: string;
    repo: string;
    author: string;
    task: string;
    goal?: string;
    approaches: string[];
    decisions: string[];
    currentState: string;
    nextSteps: string[];
    blockers?: string[];
    /** Questions the next agent should resolve (or ask the human) before acting. */
    openQuestions?: string[];
    /** Files the next agent should read first: the "where to look" pointer. */
    keyFiles?: string[];
    filesChanged: string[];
    filesStaged: string[];
    recentCommits: string[];
    /** Which agent wrote this entry. */
    agent?: AgentInfo;
    /** Where the content came from: "manual", "mcp", "auto:codex", "import", ... */
    source?: string;
    assignee?: string;
    handoffNote?: string;
    handoff?: Handoff;
    /** Ids of entries this one replaces (set by `devctx compress`). */
    supersedes?: string[];
}
export interface DevCtxConfig {
    version: string;
    createdAt: string;
    repo: string;
}
