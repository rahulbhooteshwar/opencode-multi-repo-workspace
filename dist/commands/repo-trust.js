import { untrustedReport } from "../reports.js";
import { shortFingerprint } from "../workspace/trust.js";
import { expectPositionals, parseArgs } from "./parser.js";
export const TRUST_USAGE = "/repo trust [fingerprint]";
export async function repoTrust(context, tokens) {
    const args = parseArgs(tokens, {});
    expectPositionals(args, 0, 1, TRUST_USAGE);
    const prefix = args.positionals[0];
    if (prefix === undefined) {
        const state = await context.registry.state();
        if (!state.snapshot.exists)
            return "There is no workspace configuration yet; nothing to trust.";
        if (state.trusted && state.snapshot.fingerprint)
            return `The workspace configuration is trusted (fingerprint ${shortFingerprint(state.snapshot.fingerprint)}).`;
        return untrustedReport(state);
    }
    const state = await context.registry.trust(prefix);
    const count = state.snapshot.config.repositories.length;
    return [
        `Trusted the workspace configuration (fingerprint ${shortFingerprint(state.snapshot.fingerprint ?? "")}).`,
        `${count} ${count === 1 ? "repository is" : "repositories are"} now available to the agent as context.`,
        "Trusting the configuration does not grant file access; OpenCode's permission rules still apply.",
    ].join("\n");
}
