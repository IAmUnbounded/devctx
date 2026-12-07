export interface HandoffOptions {
    to?: string;
    agent?: string;
    model?: string;
    task?: string;
    state?: string;
    decisions?: string;
    approaches?: string;
    nextSteps?: string;
    blockers?: string;
    questions?: string;
    files?: string;
    accept?: boolean;
    done?: boolean;
    print?: boolean;
}
/**
 * Hand work to a teammate or to another agent.
 *
 *   devctx handoff @alice "auth flow half done"                 human → human (interactive if args missing)
 *   devctx handoff --to codex --agent claude-code "write tests"  agent → agent, non-interactive
 *   devctx handoff --accept --agent codex                         receiver claims it
 *   devctx handoff --done --agent codex                           receiver closes it
 */
export declare function handoffCommand(assignee?: string, message?: string, options?: HandoffOptions): Promise<void>;
