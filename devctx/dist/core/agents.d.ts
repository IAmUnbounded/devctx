import { AgentInfo } from "./types";
/**
 * Known coding agents. `aliases` covers the names agents use for themselves
 * (MCP clientInfo.name, CLI binary names, what a user would type).
 */
export interface AgentProfile {
    id: string;
    label: string;
    provider: string;
    aliases: string[];
    /** Preferred prompt format when this agent is the *receiver* of context. */
    format: "markdown" | "xml";
    /** Instruction file(s) this agent reads automatically, relative to repo root. */
    instructionFiles: string[];
}
export declare const AGENTS: AgentProfile[];
export declare function findAgent(nameOrAlias?: string): AgentProfile | undefined;
/** Normalise any agent name to its canonical id; unknown names pass through lower-cased. */
export declare function canonicalAgentId(nameOrAlias: string): string;
/**
 * Work out who is writing an entry. Explicit flags win, then DEVCTX_AGENT /
 * DEVCTX_MODEL env vars, then environment fingerprints that agents set in the
 * shells they spawn. Falls back to "human".
 */
export declare function detectAgent(explicit?: Partial<AgentInfo>, env?: NodeJS.ProcessEnv): AgentInfo;
export declare function agentLabel(info?: AgentInfo): string;
