/**
 * `/repo` command router. Returns the text to show; never throws for user
 * errors (they become readable messages).
 */
import { clamp } from "../reports.js";
import { displayValue } from "../utils/display.js";
import { WorkspaceError, describeError, isWorkspaceError } from "../utils/errors.js";
import { tokenize } from "./parser.js";
import { repoAccess } from "./repo-access.js";
import { repoAdd } from "./repo-add.js";
import { repoDiff } from "./repo-diff.js";
import { repoHelp } from "./repo-help.js";
import { repoInfo } from "./repo-info.js";
import { repoList } from "./repo-list.js";
import { repoRemove } from "./repo-remove.js";
import { repoStatus } from "./repo-status.js";
import { repoTrust } from "./repo-trust.js";
const HANDLERS = {
    add: repoAdd,
    list: repoList,
    ls: repoList,
    remove: repoRemove,
    rm: repoRemove,
    status: repoStatus,
    diff: repoDiff,
    info: repoInfo,
    trust: repoTrust,
    access: repoAccess,
    grant: repoAccess,
};
export async function runRepoCommand(context, argumentText) {
    let subcommand = "help";
    try {
        const tokens = tokenize(argumentText);
        subcommand = (tokens[0] ?? "help").toLowerCase();
        if (subcommand === "help" || subcommand === "--help" || subcommand === "-h") {
            return { ok: true, subcommand: "help", text: repoHelp() };
        }
        const handler = Object.hasOwn(HANDLERS, subcommand) ? HANDLERS[subcommand] : undefined;
        if (!handler)
            throw new WorkspaceError("USAGE", `Unknown subcommand "${subcommand}". Run /repo help.`);
        return { ok: true, subcommand, text: clamp(await handler(context, tokens.slice(1))) };
    }
    catch (error) {
        const message = isWorkspaceError(error) ? error.message : `Unexpected error: ${describeError(error)}`;
        return { ok: false, subcommand: displayValue(subcommand).slice(0, 32), text: clamp(`Error: ${message}`) };
    }
}
