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
/**
 * Attempt to auto-extract context from AI editor session data.
 * Scans Claude Code, Antigravity, Cursor, and Windsurf storage.
 */
export declare function extractFromEditorSessions(repoPath: string, only?: string): Promise<ExtractedContext | null>;
/** Claude Code names project folders by replacing every non-alphanumeric char with "-". */
export declare function claudeProjectDirName(repoPath: string): string;
/**
 * Turn a raw transcript (any provider) into structured context:
 * first user message = intent, later assistant messages = decisions/state.
 */
export declare function summarizeTranscript(userMessages: string[], assistantMessages: string[], source: string): ExtractedContext | null;
export declare function extractFromCodex(repoPath: string): Promise<ExtractedContext | null>;
export declare function geminiProjectHashes(repoPath: string): string[];
export declare function extractFromGeminiCli(repoPath: string): Promise<ExtractedContext | null>;
