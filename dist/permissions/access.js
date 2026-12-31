import { isWithin, relativePosix, toPosix } from "../security/path-validator.js";
import { externalBoundary, isExternal } from "./resources.js";
const ACTION_LABEL = {
    external_directory: "access the directory",
    read: "read files",
    edit: "edit files",
};
function pattern(root, location) {
    if (isWithin(location.directory, root)) {
        const relative = relativePosix(location.directory, root);
        return relative === "." ? "*" : `${relative}/*`;
    }
    return `${toPosix(root).replace(/\/$/, "")}/*`;
}
/** Requests access step by step and stops at the first refusal. */
export async function requestRepositoryAccess(host, sessionID, target, reason) {
    const steps = [];
    if (isExternal(target.root, host.location))
        steps.push({ action: "external_directory", resource: externalBoundary(target.root) });
    const files = pattern(target.root, host.location);
    steps.push({ action: "read", resource: files }, { action: "edit", resource: files });
    const results = [];
    for (const step of steps) {
        const outcome = await host.requestPermission({
            sessionID,
            action: step.action,
            resources: [step.resource],
            save: [step.resource],
            metadata: { plugin: "multi-repo-workspace", repository: target.name, reason },
        });
        results.push({
            ...step,
            granted: outcome.granted,
            decision: outcome.decision,
            ...(outcome.message ? { message: outcome.message } : {}),
        });
        if (!outcome.granted)
            break;
    }
    return results;
}
export function formatAccessReport(target, steps) {
    const lines = ["", "Access for the agent (decided by OpenCode, not by this plugin):"];
    // One line per outcome: steps resolved the same way are listed together.
    const groups = [];
    for (const step of steps) {
        const last = groups.at(-1);
        if (last?.step.decision === step.decision)
            last.labels.push(ACTION_LABEL[step.action]);
        else
            groups.push({ step, labels: [ACTION_LABEL[step.action]] });
    }
    for (const { step, labels } of groups) {
        const what = labels.join(", ");
        switch (step.decision) {
            case "rule":
                lines.push(`  ✓ ${what}: already allowed by your OpenCode rules`);
                break;
            case "always":
                lines.push(`  ✓ ${what}: Always allow — remembered by OpenCode for this project`);
                break;
            case "once":
                lines.push(`  ✓ ${what}: allowed once — not remembered; OpenCode will ask again when the agent needs it`);
                break;
            case "approved":
                lines.push(`  ✓ ${what}: approved`);
                break;
            case "reject":
                lines.push(`  ✗ ${what}: rejected by you`);
                break;
            case "deny":
                lines.push(`  ✗ ${what}: blocked by your OpenCode rules${step.message ? ` (${step.message})` : ""}`);
                break;
        }
    }
    const refused = steps.some((step) => !step.granted);
    const once = steps.some((step) => step.decision === "once" || step.decision === "approved");
    const byRule = steps.length > 0 && steps.every((step) => step.decision === "rule");
    if (refused) {
        lines.push(`The repository stays registered, but the agent has no new access. Run /repo access ${target.name} to ask again.`);
    }
    else if (once) {
        lines.push(`To have OpenCode remember it, run /repo access ${target.name} and choose "Always allow".`);
    }
    else if (byRule && steps.some((step) => step.action === "external_directory")) {
        lines.push('Note: OpenCode allows external directories by default; add an "ask" rule to be prompted instead.');
    }
    return lines.join("\n");
}
