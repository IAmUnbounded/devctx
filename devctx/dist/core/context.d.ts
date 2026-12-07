import { ContextEntry } from "./types";
export declare function getDevCtxDir(): Promise<string>;
export declare function isInitialized(): Promise<boolean>;
export declare function sessionFileName(entry: ContextEntry): string;
export declare function saveContext(entry: ContextEntry): Promise<string>;
/** Rewrite an existing entry in place (used to mark handoffs accepted/done). */
export declare function updateContext(id: string, patch: (e: ContextEntry) => ContextEntry): Promise<ContextEntry | null>;
/** Every live entry across branches, oldest first, with superseded entries removed. */
export declare function loadEntries(): Promise<ContextEntry[]>;
export declare function loadBranchContext(branch: string): Promise<ContextEntry[]>;
/** All entries, newest first (kept for `log --all`). */
export declare function loadAllSessions(): Promise<ContextEntry[]>;
/** Open handoffs, optionally only those addressed to `to` (or to "any"). */
export declare function loadOpenHandoffs(to?: string): Promise<ContextEntry[]>;
/**
 * Merge context entries from multiple sources (e.g., after git pull).
 * Deduplicates by ID (newest copy wins) and sorts by timestamp.
 */
export declare function mergeContexts(local: ContextEntry[], remote: ContextEntry[]): ContextEntry[];
/** @deprecated Branch files are no longer written; kept for API compatibility. */
export declare function syncBranchContext(branch: string): Promise<ContextEntry[]>;
type EntryFields = Omit<ContextEntry, "id" | "timestamp" | "branch" | "repo" | "author" | "filesChanged" | "filesStaged" | "recentCommits">;
/** Fill in id, timestamp and the git-derived fields around caller-supplied content. */
export declare function buildEntry(fields: EntryFields): Promise<ContextEntry>;
/** Split a `;;`-separated CLI value into a clean list. */
export declare function splitList(value?: string, sep?: string): string[];
export {};
