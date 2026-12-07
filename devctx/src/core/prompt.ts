import { ContextEntry, Handoff } from "./types";
import { agentLabel, findAgent } from "./agents";

export type PromptFormat = "markdown" | "xml" | "json";

export interface PromptOptions {
  /** Output format. Defaults to the receiving agent's preference, else markdown. */
  format?: PromptFormat;
  /** The agent that will read this, e.g. "codex". Tailors format and handoff lookup. */
  forAgent?: string;
  /** Rough token ceiling; lower-priority sections are dropped to fit. */
  budget?: number;
  /** Append instructions telling the receiving agent how to save/hand back. Default true. */
  protocol?: boolean;
}

/**
 * Everything a receiving agent needs, independent of output format.
 * Decisions and attempts accumulate across sessions so that a thin auto-save
 * (git hook, watch mode) does not bury what earlier sessions learned.
 */
export interface Briefing {
  repo: string;
  branch: string;
  lastUpdated: string;
  lastAgent: string;
  author: string;
  task: string;
  goal?: string;
  currentState: string;
  handoff?: Handoff & { note?: string; fromLabel: string };
  nextSteps: string[];
  openQuestions: string[];
  blockers: string[];
  decisions: string[];
  approaches: string[];
  keyFiles: string[];
  filesChanged: string[];
  recentCommits: string[];
  timeline: { when: string; agent: string; task: string }[];
}

const HISTORY_WINDOW = 5;
const MAX_CARRIED = 12;

/** The latest entry that has real content (auto-saves often carry only a commit message). */
function latestSubstantive(entries: ContextEntry[]): ContextEntry {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.decisions.length || e.nextSteps.length || e.approaches.length || e.handoff) return e;
  }
  return entries[entries.length - 1];
}

function unionRecent(entries: ContextEntry[], pick: (e: ContextEntry) => string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const e of entries.slice(-HISTORY_WINDOW).reverse()) {
    for (const item of pick(e) || []) {
      const key = item.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(item);
      }
    }
  }
  return out.slice(0, MAX_CARRIED);
}

export function buildBriefing(entries: ContextEntry[], forAgent?: string): Briefing {
  const latest = entries[entries.length - 1];
  const rich = latestSubstantive(entries);
  const target = forAgent ? findAgent(forAgent)?.id ?? forAgent : undefined;

  const handoffEntry = [...entries]
    .reverse()
    .find(
      (e) =>
        e.handoff?.status === "open" &&
        (!target || e.handoff.to === target || e.handoff.to === "any")
    );

  return {
    repo: latest.repo,
    branch: latest.branch,
    lastUpdated: latest.timestamp,
    lastAgent: agentLabel(latest.agent),
    author: latest.author,
    task: rich.task,
    goal: rich.goal ?? latest.goal,
    currentState: latest.currentState || rich.currentState,
    handoff: handoffEntry?.handoff && {
      ...handoffEntry.handoff,
      note: handoffEntry.handoffNote,
      fromLabel: handoffEntry.agent ? agentLabel(handoffEntry.agent) : handoffEntry.handoff.from,
    },
    // Next steps / questions / blockers describe *now*, so take them from the
    // latest entry that has any rather than accumulating stale ones.
    nextSteps: rich.nextSteps,
    openQuestions: rich.openQuestions || [],
    blockers: rich.blockers || [],
    decisions: unionRecent(entries, (e) => e.decisions),
    approaches: unionRecent(entries, (e) => e.approaches),
    keyFiles: unionRecent(entries, (e) => e.keyFiles),
    filesChanged: latest.filesChanged,
    recentCommits: latest.recentCommits,
    timeline: entries
      .slice(-HISTORY_WINDOW)
      .reverse()
      .map((e) => ({ when: e.timestamp, agent: agentLabel(e.agent), task: e.task })),
  };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

interface Section {
  key: string;
  title: string;
  /** Lower = dropped first when over budget. */
  priority: number;
  items?: string[];
  text?: string;
  ordered?: boolean;
}

function sections(b: Briefing): Section[] {
  const s: Section[] = [];
  if (b.handoff) {
    const to = b.handoff.to === "any" ? "the next agent" : b.handoff.to;
    s.push({
      key: "handoff",
      title: `Handoff from ${b.handoff.fromLabel} to ${to}`,
      priority: 100,
      text: b.handoff.note || "(no note)",
    });
  }
  s.push({ key: "task", title: "Current Task", priority: 100, text: b.task });
  if (b.goal) s.push({ key: "goal", title: "Goal", priority: 90, text: b.goal });
  s.push({ key: "state", title: "Current State", priority: 95, text: b.currentState });
  if (b.nextSteps.length) s.push({ key: "next", title: "Next Steps", priority: 95, items: b.nextSteps, ordered: true });
  if (b.blockers.length) s.push({ key: "blockers", title: "Blockers", priority: 90, items: b.blockers });
  if (b.openQuestions.length) s.push({ key: "questions", title: "Open Questions", priority: 85, items: b.openQuestions });
  if (b.decisions.length)
    s.push({ key: "decisions", title: "Key Decisions (do not re-litigate)", priority: 80, items: b.decisions });
  if (b.approaches.length)
    s.push({ key: "approaches", title: "What's Been Tried", priority: 70, items: b.approaches });
  if (b.keyFiles.length) s.push({ key: "keyFiles", title: "Read These Files First", priority: 60, items: b.keyFiles });
  if (b.timeline.length > 1)
    s.push({
      key: "timeline",
      title: "Session History",
      priority: 40,
      items: b.timeline.map((t) => `[${t.when.slice(0, 16).replace("T", " ")}] ${t.agent}: ${t.task}`),
    });
  if (b.filesChanged.length)
    s.push({ key: "filesChanged", title: "Uncommitted Changes", priority: 30, items: b.filesChanged });
  if (b.recentCommits.length) s.push({ key: "commits", title: "Recent Commits", priority: 20, items: b.recentCommits });
  return s;
}

export function protocolText(forAgent?: string): string {
  const me = forAgent ? findAgent(forAgent)?.id ?? forAgent : "<your-agent-id>";
  return [
    "This context was written by a previous session, possibly a different agent or provider.",
    "Trust the decisions above unless the user asks to revisit them; verify the current state against the code before building on it.",
    `If an open handoff is addressed to you, accept it first: \`devctx handoff --accept --agent ${me}\` (or the devctx_handoff MCP tool).`,
    `Before you stop, save what you learned so the next agent can continue: \`devctx save "<task>" --agent ${me} --decisions "a;; b" --approaches "tried x, failed because y" --state "<where you left off>" --next-steps "1;; 2"\`.`,
    `To pass the work to a specific agent: \`devctx handoff --to <agent> --agent ${me} "<what they need to know>"\`.`,
  ].join("\n");
}

const approxTokens = (s: string) => Math.ceil(s.length / 4);

function renderMarkdown(b: Briefing, secs: Section[], protocol?: string): string {
  let out = `## Project Context (DevContext)\n\n`;
  out += `**Repo:** ${b.repo} | **Branch:** ${b.branch}\n`;
  out += `**Last session:** ${timeAgo(b.lastUpdated)} by ${b.lastAgent} (${b.author})\n\n`;
  for (const s of secs) {
    out += `### ${s.title}\n`;
    if (s.text !== undefined) out += `${s.text}\n\n`;
    else {
      s.items!.forEach((it, i) => (out += s.ordered ? `${i + 1}. ${it}\n` : `- ${it}\n`));
      out += `\n`;
    }
  }
  if (protocol) out += `### Instructions for the Receiving Agent\n${protocol}\n`;
  return out.trimEnd() + "\n";
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** XML tags: what Anthropic recommends for structuring long context for Claude. */
function renderXml(b: Briefing, secs: Section[], protocol?: string): string {
  let out = `<devctx_context repo="${esc(b.repo)}" branch="${esc(b.branch)}" last_updated="${b.lastUpdated}" last_agent="${esc(b.lastAgent)}">\n`;
  for (const s of secs) {
    const tag = s.key.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
    if (s.text !== undefined) out += `<${tag}>\n${esc(s.text)}\n</${tag}>\n`;
    else out += `<${tag}>\n${s.items!.map((it) => `- ${esc(it)}`).join("\n")}\n</${tag}>\n`;
  }
  if (protocol) out += `<instructions>\n${esc(protocol)}\n</instructions>\n`;
  return out + `</devctx_context>\n`;
}

export function generatePrompt(entries: ContextEntry[], opts: PromptOptions = {}): string {
  if (entries.length === 0) return "No context found for this branch.";

  const briefing = buildBriefing(entries, opts.forAgent);
  const format: PromptFormat = opts.format ?? findAgent(opts.forAgent)?.format ?? "markdown";
  const protocol = opts.protocol === false ? undefined : protocolText(opts.forAgent);

  if (format === "json") {
    return JSON.stringify({ ...briefing, instructions: protocol }, null, 2);
  }

  const render = format === "xml" ? renderXml : renderMarkdown;
  let secs = sections(briefing);
  let out = render(briefing, secs, protocol);

  // Drop whole low-priority sections until it fits; never drop task/state/handoff.
  if (opts.budget) {
    const byPriority = [...secs].sort((a, b) => a.priority - b.priority);
    for (const victim of byPriority) {
      if (approxTokens(out) <= opts.budget || victim.priority >= 95) break;
      secs = secs.filter((s) => s !== victim);
      out = render(briefing, secs, protocol);
    }
  }
  return out;
}

function timeAgo(timestamp: string): string {
  const minutes = Math.floor((Date.now() - new Date(timestamp).getTime()) / 60000);
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hours ago`;
  return `${Math.floor(hours / 24)} days ago`;
}
