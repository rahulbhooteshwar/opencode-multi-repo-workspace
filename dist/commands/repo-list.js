import { displayValue } from "../utils/display.js";
import { listReport, overviewTitle, readOverview, statusReport } from "../reports.js";
import { expectPositionals, parseArgs } from "./parser.js";
export const LIST_USAGE = "/repo list";
/** Shows the overview as a card where OpenCode supports it (returning no text), otherwise as a text table. */
export async function repoList(context, tokens) {
    expectPositionals(parseArgs(tokens, {}), 0, 0, LIST_USAGE);
    const { state, repositories } = await context.registry.load({ verifyGit: true });
    if (context.showCard && repositories.length > 0) {
        const rows = await readOverview(state, repositories, context.deps);
        const shown = await context.showCard({
            title: displayValue(overviewTitle(state, rows)),
            hint: `${displayValue(overviewTitle(state, rows))}. Pick one for its status, or close.`,
            options: rows.map((row, index) => ({
                value: String(index),
                label: displayValue(row.isRoot ? `${row.name} (project root)` : row.name),
                description: displayValue([
                    `${row.branch}${row.changed ? ", uncommitted changes" : ""}`,
                    row.folder,
                    ...(row.remote ? [row.remote] : []),
                    ...(row.repo?.description ? [row.repo.description] : []),
                ].join(" · ")),
            })),
            onSelect: async (value) => {
                const row = rows[Number(value)];
                if (!row)
                    return undefined;
                const repo = row.repo ?? {
                    name: row.name,
                    description: undefined,
                    configuredPath: state.root,
                    absolutePath: state.root,
                    canonicalPath: state.root,
                    availability: { status: "ok" },
                    external: false,
                    nestedIn: undefined,
                };
                return { label: "/repo status", text: await statusReport(repo, context.deps) };
            },
        });
        if (shown)
            return "";
    }
    return listReport(state, repositories, context.deps);
}
