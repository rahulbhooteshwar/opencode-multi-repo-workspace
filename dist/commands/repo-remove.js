import { expectPositionals, parseArgs } from "./parser.js";
export const REMOVE_USAGE = "/repo remove <name>";
export async function repoRemove(context, tokens) {
    const args = parseArgs(tokens, {});
    expectPositionals(args, 1, 1, REMOVE_USAGE);
    const removed = await context.registry.remove(args.positionals[0] ?? "");
    return [
        `Unregistered repository "${removed.name}" (${removed.path}).`,
        "The repository itself was not modified.",
    ].join("\n");
}
