"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDevCtxDir = getDevCtxDir;
exports.isInitialized = isInitialized;
exports.sessionFileName = sessionFileName;
exports.saveContext = saveContext;
exports.updateContext = updateContext;
exports.loadEntries = loadEntries;
exports.loadBranchContext = loadBranchContext;
exports.loadAllSessions = loadAllSessions;
exports.loadOpenHandoffs = loadOpenHandoffs;
exports.mergeContexts = mergeContexts;
exports.syncBranchContext = syncBranchContext;
exports.buildEntry = buildEntry;
exports.splitList = splitList;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const uuid_1 = require("uuid");
const types_1 = require("./types");
const git_1 = require("./git");
const redact_1 = require("./redact");
/*
 * Storage layout
 *
 *   .devctx/sessions/<timestamp>-<id8>.json   one file per entry: the source of truth
 *   .devctx/branches/<branch>.json            legacy (<= 0.6) per-branch arrays: read, never written
 *
 * One file per entry means two agents saving at once never clobber each other,
 * and a shared .devctx/ merges in git without conflicts (no shared array to edit).
 */
async function getDevCtxDir() {
    const root = await (0, git_1.getRepoRoot)();
    return path_1.default.join(root, ".devctx");
}
async function isInitialized() {
    const dir = await getDevCtxDir();
    return fs_1.default.existsSync(dir);
}
function writeJsonAtomic(file, data) {
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs_1.default.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs_1.default.renameSync(tmp, file);
}
function readJson(file) {
    try {
        return JSON.parse(fs_1.default.readFileSync(file, "utf-8"));
    }
    catch {
        return null; // half-written or hand-mangled file: skip rather than crash
    }
}
function sessionFileName(entry) {
    const ts = entry.timestamp.replace(/[:.]/g, "-");
    return `${ts}-${entry.id.slice(0, 8)}.json`;
}
async function saveContext(entry) {
    const dir = await getDevCtxDir();
    const sessionsDir = path_1.default.join(dir, "sessions");
    fs_1.default.mkdirSync(sessionsDir, { recursive: true });
    const clean = (0, redact_1.redactDeep)({ schemaVersion: types_1.SCHEMA_VERSION, ...entry });
    const sessionFile = path_1.default.join(sessionsDir, sessionFileName(clean));
    writeJsonAtomic(sessionFile, clean);
    return sessionFile;
}
/** Rewrite an existing entry in place (used to mark handoffs accepted/done). */
async function updateContext(id, patch) {
    const dir = await getDevCtxDir();
    const sessionsDir = path_1.default.join(dir, "sessions");
    if (!fs_1.default.existsSync(sessionsDir))
        return null;
    const match = fs_1.default.readdirSync(sessionsDir).find((f) => f.endsWith(`-${id.slice(0, 8)}.json`));
    const file = match && path_1.default.join(sessionsDir, match);
    const current = file ? readJson(file) : null;
    if (!file || !current || current.id !== id)
        return null;
    const next = patch(current);
    writeJsonAtomic(file, next);
    return next;
}
function readSessions(dir) {
    const sessionsDir = path_1.default.join(dir, "sessions");
    if (!fs_1.default.existsSync(sessionsDir))
        return [];
    return fs_1.default
        .readdirSync(sessionsDir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => readJson(path_1.default.join(sessionsDir, f)))
        .filter((e) => !!e && typeof e.id === "string");
}
function readLegacyBranches(dir) {
    const branchesDir = path_1.default.join(dir, "branches");
    if (!fs_1.default.existsSync(branchesDir))
        return [];
    return fs_1.default
        .readdirSync(branchesDir)
        .filter((f) => f.endsWith(".json"))
        .flatMap((f) => readJson(path_1.default.join(branchesDir, f)) || []);
}
/** Every live entry across branches, oldest first, with superseded entries removed. */
async function loadEntries() {
    const dir = await getDevCtxDir();
    const merged = mergeContexts(readLegacyBranches(dir), readSessions(dir));
    const superseded = new Set(merged.flatMap((e) => e.supersedes || []));
    return merged.filter((e) => !superseded.has(e.id));
}
async function loadBranchContext(branch) {
    return (await loadEntries()).filter((e) => e.branch === branch);
}
/** All entries, newest first (kept for `log --all`). */
async function loadAllSessions() {
    return (await loadEntries()).reverse();
}
/** Open handoffs, optionally only those addressed to `to` (or to "any"). */
async function loadOpenHandoffs(to) {
    return (await loadEntries()).filter((e) => e.handoff?.status === "open" &&
        (!to || e.handoff.to === to || e.handoff.to === "any"));
}
/**
 * Merge context entries from multiple sources (e.g., after git pull).
 * Deduplicates by ID (newest copy wins) and sorts by timestamp.
 */
function mergeContexts(local, remote) {
    const merged = new Map();
    for (const entry of [...local, ...remote]) {
        const existing = merged.get(entry.id);
        if (!existing || new Date(entry.timestamp) >= new Date(existing.timestamp)) {
            merged.set(entry.id, entry);
        }
    }
    return Array.from(merged.values()).sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}
/** @deprecated Branch files are no longer written; kept for API compatibility. */
async function syncBranchContext(branch) {
    return loadBranchContext(branch);
}
/** Fill in id, timestamp and the git-derived fields around caller-supplied content. */
async function buildEntry(fields) {
    const [branch, repo, filesChanged, filesStaged, recentCommits, author] = await Promise.all([
        (0, git_1.getCurrentBranch)(),
        (0, git_1.getRepoName)(),
        (0, git_1.getChangedFiles)(),
        (0, git_1.getStagedFiles)(),
        (0, git_1.getRecentCommits)(),
        (0, git_1.getAuthor)(),
    ]);
    return {
        schemaVersion: types_1.SCHEMA_VERSION,
        id: (0, uuid_1.v4)(),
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
function splitList(value, sep = ";;") {
    return value ? value.split(sep).map((s) => s.trim()).filter(Boolean) : [];
}
