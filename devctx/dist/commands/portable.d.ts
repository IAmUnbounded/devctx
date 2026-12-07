import { ContextEntry } from "../core/types";
export interface Bundle {
    format: "devctx-bundle";
    schemaVersion: number;
    exportedAt: string;
    entries: ContextEntry[];
}
export declare function exportCommand(options: {
    branch?: string;
    all?: boolean;
    format?: string;
    output?: string;
    for?: string;
}): Promise<void>;
/** Entries from a file may predate fields that are required today. */
type LooseEntry = Partial<ContextEntry> & Pick<ContextEntry, "task" | "timestamp">;
export declare function parseBundle(raw: string): LooseEntry[];
export declare function importCommand(file: string, options: {
    branch?: string;
}): Promise<void>;
export {};
