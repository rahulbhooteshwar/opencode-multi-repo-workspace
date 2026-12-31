import { listReport } from "../reports.js";
import { expectPositionals, parseArgs } from "./parser.js";
export const LIST_USAGE = "/repo list";
export async function repoList(context, tokens) {
    expectPositionals(parseArgs(tokens, {}), 0, 0, LIST_USAGE);
    const { state, repositories } = await context.registry.load({ verifyGit: true });
    return listReport(state, repositories, context.deps);
}
