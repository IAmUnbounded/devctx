export interface ResumeOptions {
    branch?: string;
    stdout?: boolean;
    for?: string;
    format?: string;
    budget?: string;
    protocol?: boolean;
}
export declare function resumeCommand(options?: ResumeOptions): Promise<void>;
