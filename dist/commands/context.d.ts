import type { AccessTarget } from "../permissions/access.ts";
import type { SelectionCard } from "../host.ts";
import type { ReportDeps } from "../reports.ts";
import type { WorkspaceRegistry } from "../workspace/registry.ts";
/** Everything a `/repo` subcommand needs. */
export interface CommandContext {
    readonly registry: WorkspaceRegistry;
    readonly deps: ReportDeps;
    /**
     * Asks OpenCode (and, where its rules say `ask`, the user) for the agent's access to a repository and returns a
     * report. Absent when commands run without a session.
     */
    readonly requestAccess?: (target: AccessTarget, reason: string) => Promise<string>;
    /** Whether `/repo add` requests access by default (plugin option `requestAccessOnAdd`). */
    readonly requestAccessOnAdd?: boolean;
    /** Shows a card in the session; resolves to false when this OpenCode version can't. */
    readonly showCard?: (card: SelectionCard) => Promise<boolean>;
    /** Whether cards are available, so other commands can leave the overview to `/repo list`. */
    readonly cardsAvailable?: boolean;
}
