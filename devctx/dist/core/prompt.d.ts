import { ContextEntry, Handoff } from "./types";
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
    handoff?: Handoff & {
        note?: string;
        fromLabel: string;
    };
    nextSteps: string[];
    openQuestions: string[];
    blockers: string[];
    decisions: string[];
    approaches: string[];
    keyFiles: string[];
    filesChanged: string[];
    recentCommits: string[];
    timeline: {
        when: string;
        agent: string;
        task: string;
    }[];
}
export declare function buildBriefing(entries: ContextEntry[], forAgent?: string): Briefing;
export declare function protocolText(forAgent?: string): string;
export declare function generatePrompt(entries: ContextEntry[], opts?: PromptOptions): string;
