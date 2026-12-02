import { listReport, untrustedReport } from "../reports.js";
import { expectPositionals, parseArgs } from "./parser.js";
export const LIST_USAGE = "/repo list";
export async function repoList(context, tokens) {
    expectPositionals(parseArgs(tokens, {}), 0, 0, LIST_USAGE);
    const state = await context.registry.state();
    if (!state.trusted)
        return untrustedReport(state);
    const repositories = await context.registry.resolveAll(state.snapshot.config, { verifyGit: true });
    return listReport(state, repositories, context.deps);
}
