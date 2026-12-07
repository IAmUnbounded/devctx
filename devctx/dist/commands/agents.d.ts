export declare const BLOCK_START = "<!-- devctx:start (managed by `devctx agents`; edits inside are overwritten) -->";
export declare const BLOCK_END = "<!-- devctx:end -->";
export declare function protocolBlock(agentId: string, snapshot?: string): string;
export declare function upsertBlock(existing: string, block: string): string;
export declare function removeBlock(existing: string): string;
interface AgentsOptions {
    only?: string;
    embed?: boolean;
}
export declare function agentsCommand(action?: string, options?: AgentsOptions): Promise<void>;
export {};
