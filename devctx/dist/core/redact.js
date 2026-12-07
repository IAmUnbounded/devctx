"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.redact = redact;
exports.redactDeep = redactDeep;
/**
 * Context gets pasted into third-party AI tools and can be committed with
 * `devctx share`, so strip obvious credentials before anything hits disk.
 * Deliberately conservative: only well-known token shapes.
 */
const PATTERNS = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED:private-key]"],
    [/\bsk-ant-[A-Za-z0-9_-]{20,}/g, "[REDACTED:anthropic-key]"],
    [/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g, "[REDACTED:openai-key]"],
    [/\bAIza[0-9A-Za-z_-]{35}\b/g, "[REDACTED:google-key]"],
    [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/g, "[REDACTED:github-token]"],
    [/\bgithub_pat_[A-Za-z0-9_]{50,}\b/g, "[REDACTED:github-token]"],
    [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, "[REDACTED:aws-key]"],
    [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED:slack-token]"],
    [/\b(Bearer)\s+[A-Za-z0-9._~+/-]{20,}=*/g, "$1 [REDACTED]"],
    [
        /\b((?:api[_-]?key|secret|password|passwd|token|access[_-]?key)\s*[:=]\s*["']?)[^\s"']{8,}/gi,
        "$1[REDACTED]",
    ],
];
function redact(text) {
    let out = text;
    for (const [re, replacement] of PATTERNS)
        out = out.replace(re, replacement);
    return out;
}
/** Deep-redact every string in a JSON-like value. */
function redactDeep(value) {
    if (typeof value === "string")
        return redact(value);
    if (Array.isArray(value))
        return value.map((v) => redactDeep(v));
    if (value && typeof value === "object") {
        const out = {};
        for (const [k, v] of Object.entries(value))
            out[k] = redactDeep(v);
        return out;
    }
    return value;
}
