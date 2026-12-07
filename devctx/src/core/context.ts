import fs from "fs";
import path from "path";
import { v4 as uuid } from "uuid";
import { ContextEntry, SCHEMA_VERSION } from "./types";
import {
  getRepoRoot,
  getCurrentBranch,
  getRepoName,
  getChangedFiles,
  getStagedFiles,
  getRecentCommits,
  getAuthor,
} from "./git";
import { redactDeep } from "./redact";

/*
 * Storage layout
 *
 *   .devctx/sessions/<timestamp>-<id8>.json   one file per entry: the source of truth
 *   .devctx/branches/<branch>.json            legacy (<= 0.6) per-branch arrays: read, never written
 *
 * One file per entry means two agents saving at once never clobber each other,
 * and a shared .devctx/ merges in git without conflicts (no shared array to edit).
 */

export async function getDevCtxDir(): Promise<string> {
  const root = await getRepoRoot();
  return path.join(root, ".devctx");
}

export async function isInitialized(): Promise<boolean> {
  const dir = await getDevCtxDir();
  return fs.existsSync(dir);
}

function writeJsonAtomic(file: string, data: unknown) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
  } catch {
    return null; // half-written or hand-mangled file: skip rather than crash
  }
}

export function sessionFileName(entry: ContextEntry): string {
  const ts = entry.timestamp.replace(/[:.]/g, "-");
  return `${ts}-${entry.id.slice(0, 8)}.json`;
}

export async function saveContext(entry: ContextEntry): Promise<string> {
  const dir = await getDevCtxDir();
  const sessionsDir = path.join(dir, "sessions");
  fs.mkdirSync(sessionsDir, { recursive: true });

  const clean = redactDeep({ schemaVersion: SCHEMA_VERSION, ...entry });
  const sessionFile = path.join(sessionsDir, sessionFileName(clean));
  writeJsonAtomic(sessionFile, clean);
  return sessionFile;
}

/** Rewrite an existing entry in place (used to mark handoffs accepted/done). */
export async function updateContext(
  id: string,
  patch: (e: ContextEntry) => ContextEntry
): Promise<ContextEntry | null> {
  const dir = await getDevCtxDir();
  const sessionsDir = path.join(dir, "sessions");
  if (!fs.existsSync(sessionsDir)) return null;
  const match = fs.readdirSync(sessionsDir).find((f) => f.endsWith(`-${id.slice(0, 8)}.json`));
  const file = match && path.join(sessionsDir, match);
  const current = file ? readJson<ContextEntry>(file) : null;
  if (!file || !current || current.id !== id) return null;
  const next = patch(current);
  writeJsonAtomic(file, next);
  return next;
}

function readSessions(dir: string): ContextEntry[] {
  const sessionsDir = path.join(dir, "sessions");
  if (!fs.existsSync(sessionsDir)) return [];
  return fs
    .readdirSync(sessionsDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => readJson<ContextEntry>(path.join(sessionsDir, f)))
    .filter((e): e is ContextEntry => !!e && typeof e.id === "string");
}

function readLegacyBranches(dir: string): ContextEntry[] {
  const branchesDir = path.join(dir, "branches");
  if (!fs.existsSync(branchesDir)) return [];
  return fs
    .readdirSync(branchesDir)
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => readJson<ContextEntry[]>(path.join(branchesDir, f)) || []);
}

/** Every live entry across branches, oldest first, with superseded entries removed. */
export async function loadEntries(): Promise<ContextEntry[]> {
  const dir = await getDevCtxDir();
  const merged = mergeContexts(readLegacyBranches(dir), readSessions(dir));
  const superseded = new Set(merged.flatMap((e) => e.supersedes || []));
  return merged.filter((e) => !superseded.has(e.id));
}

export async function loadBranchContext(branch: string): Promise<ContextEntry[]> {
  return (await loadEntries()).filter((e) => e.branch === branch);
}

/** All entries, newest first (kept for `log --all`). */
export async function loadAllSessions(): Promise<ContextEntry[]> {
  return (await loadEntries()).reverse();
}

/** Open handoffs, optionally only those addressed to `to` (or to "any"). */
export async function loadOpenHandoffs(to?: string): Promise<ContextEntry[]> {
  return (await loadEntries()).filter(
    (e) =>
      e.handoff?.status === "open" &&
      (!to || e.handoff.to === to || e.handoff.to === "any")
  );
}

/**
 * Merge context entries from multiple sources (e.g., after git pull).
 * Deduplicates by ID (newest copy wins) and sorts by timestamp.
 */
export function mergeContexts(local: ContextEntry[], remote: ContextEntry[]): ContextEntry[] {
  const merged = new Map<string, ContextEntry>();
  for (const entry of [...local, ...remote]) {
    const existing = merged.get(entry.id);
    if (!existing || new Date(entry.timestamp) >= new Date(existing.timestamp)) {
      merged.set(entry.id, entry);
    }
  }
  return Array.from(merged.values()).sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
}

/** @deprecated Branch files are no longer written; kept for API compatibility. */
export async function syncBranchContext(branch: string): Promise<ContextEntry[]> {
  return loadBranchContext(branch);
}

type EntryFields = Omit<
  ContextEntry,
  "id" | "timestamp" | "branch" | "repo" | "author" | "filesChanged" | "filesStaged" | "recentCommits"
>;

/** Fill in id, timestamp and the git-derived fields around caller-supplied content. */
export async function buildEntry(fields: EntryFields): Promise<ContextEntry> {
  const [branch, repo, filesChanged, filesStaged, recentCommits, author] = await Promise.all([
    getCurrentBranch(),
    getRepoName(),
    getChangedFiles(),
    getStagedFiles(),
    getRecentCommits(),
    getAuthor(),
  ]);
  return {
    schemaVersion: SCHEMA_VERSION,
    id: uuid(),
    timestamp: new Date().toISOString(),
    branch,
    repo,
    author,
    filesChanged,
    filesStaged,
    recentCommits,
    ...fields,
  };
}

/** Split a `;;`-separated CLI value into a clean list. */
export function splitList(value?: string, sep: string = ";;"): string[] {
  return value ? value.split(sep).map((s) => s.trim()).filter(Boolean) : [];
}
