/**
 * Plugin setup against the narrow PluginHost interface.
 *
 * Registers, and only registers:
 * 1. the `/repo` command (output posted as a session message without starting a model turn);
 * 2. read-only `workspace_*` tools, each gated by OpenCode permission checks;
 * 3. a `context` hook that adds a concise, metadata-only workspace summary;
 * 4. optionally, an escalate-only permission hook for sensitive files.
 *
 * It never edits permission rules, never replies to permission requests,
 * and never turns `ask` or `deny` into `allow`. Access to a repository is only
 * ever *requested* (`/repo add`, `/repo access`) through `permission.assert`,
 * so OpenCode's rules and the user's answer decide.
 */
import path from "node:path";
import { runRepoCommand } from "./commands/index.js";
import { GitClient } from "./git/git-client.js";
import { parseOptions } from "./options.js";
import { formatAccessReport, requestRepositoryAccess } from "./permissions/access.js";
import { createSensitiveGuard } from "./permissions/sensitive-guard.js";
import { canonicalize, isWithin } from "./security/path-validator.js";
import { SensitiveFileMatcher } from "./security/sensitive-files.js";
import { TOOL_NAMESPACE, createAgentTools } from "./tools/agent-tools.js";
import { describeError } from "./utils/errors.js";
import { buildAgentContext } from "./workspace/context.js";
import { findInstructionFiles } from "./workspace/instructions.js";
import { WorkspaceRegistry } from "./workspace/registry.js";
import { WorkspaceStore } from "./workspace/storage.js";
export const PLUGIN_ID = "multi-repo-workspace";
const CONTEXT_CACHE_MS = 2_000;
/**
 * The workspace a registry belongs to: the OpenCode project root when the location is inside a project (so every
 * subdirectory of a repository shares one registry), otherwise the location directory itself.
 */
export async function resolveWorkspaceRoot(location) {
    const start = await canonicalize(location.directory);
    if (location.projectDirectory === undefined)
        return start;
    try {
        const project = await canonicalize(location.projectDirectory);
        if (path.dirname(project) !== project && isWithin(project, start))
            return project;
    }
    catch {
        // Project directory unavailable: use the location.
    }
    return start;
}
/** Short-lived cache so the per-request context hook stays cheap. */
class WorkspaceSnapshotCache {
    #registry;
    #value;
    constructor(registry) {
        this.#registry = registry;
    }
    async #load() {
        const revision = this.#registry.store.revision;
        const now = Date.now();
        if (this.#value && this.#value.revision === revision && now - this.#value.at < CONTEXT_CACHE_MS)
            return this.#value;
        const state = await this.#registry.state();
        const repositories = await this.#registry.resolveAll(state.snapshot.config, { verifyGit: false });
        const withInstructions = await Promise.all(repositories.map(async (repo) => ({
            repo,
            instructionFiles: repo.canonicalPath && repo.availability.status === "ok" ? await findInstructionFiles(repo.canonicalPath) : [],
        })));
        const context = buildAgentContext(state, withInstructions);
        this.#value = { revision, at: now, context, repositories };
        return this.#value;
    }
    async context() {
        return (await this.#load()).context;
    }
    async repositories() {
        return (await this.#load()).repositories;
    }
    invalidate() {
        this.#value = undefined;
    }
}
export async function setupWorkspacePlugin(host) {
    const options = parseOptions(host.options);
    const root = await resolveWorkspaceRoot(host.location);
    const matcher = new SensitiveFileMatcher(options.sensitivePatterns);
    const git = new GitClient({ timeoutMs: options.gitTimeoutMs });
    const registry = new WorkspaceRegistry({
        root,
        store: new WorkspaceStore(root, host.storage),
        git,
    });
    const cache = new WorkspaceSnapshotCache(registry);
    const reportDeps = (signal) => ({
        git,
        matcher,
        diffMaxBytes: options.diffMaxBytes,
        ...(signal ? { signal } : {}),
    });
    const registrations = [];
    const lifetime = new AbortController();
    const showCard = async (sessionID, card) => {
        if (!host.showCard)
            return false;
        let shown;
        try {
            shown = await host.showCard(sessionID, card, lifetime.signal);
        }
        catch (error) {
            host.log("warn", `could not show a card, using text instead: ${describeError(error)}`);
            return false;
        }
        // The command ends here; the user may answer much later, or never.
        void (async () => {
            try {
                const value = await shown.answer;
                const result = value === undefined ? undefined : await card.onSelect(value);
                if (result)
                    await host.postMessage({ sessionID, text: result.text, description: result.label });
            }
            catch (error) {
                host.log("warn", `could not handle a card's answer: ${describeError(error)}`);
            }
        })();
        return true;
    };
    const dispose = async () => {
        lifetime.abort();
        for (const registration of registrations.splice(0).reverse()) {
            try {
                await registration.dispose();
            }
            catch (error) {
                host.log("warn", `failed to dispose a registration: ${describeError(error)}`);
            }
        }
    };
    try {
        registrations.push(await host.registerCommand({
            name: "repo",
            description: "manage the multi-repo workspace: add, list, remove, status, diff, info, access, reset, help",
            execute: async ({ sessionID, text }) => {
                const outcome = await runRepoCommand({
                    registry,
                    deps: reportDeps(),
                    requestAccessOnAdd: options.requestAccessOnAdd,
                    cardsAvailable: host.showCard !== undefined,
                    showCard: (card) => showCard(sessionID, card),
                    requestAccess: async (target, reason) => formatAccessReport(target, await requestRepositoryAccess(host, sessionID, target, reason)),
                }, text);
                cache.invalidate();
                // Empty when the command showed a card instead.
                if (outcome.text.length === 0)
                    return;
                await host.postMessage({
                    sessionID,
                    text: outcome.text,
                    description: `/repo ${outcome.subcommand}${outcome.ok ? "" : " (error)"}`,
                });
            },
        }));
        registrations.push(await host.registerTools(TOOL_NAMESPACE, createAgentTools({ host, registry, reportDeps })));
        registrations.push(await host.onSystemContext(async (event) => {
            try {
                const text = await cache.context();
                if (text)
                    event.addSystemText(text);
            }
            catch (error) {
                // Never break a model request because of workspace problems.
                host.log("warn", `workspace context unavailable: ${describeError(error)}`);
            }
        }));
        if (options.guardSensitiveFiles) {
            registrations.push(await host.onPermissionEvaluate(createSensitiveGuard({ location: host.location, matcher, repositories: () => cache.repositories() })));
        }
    }
    catch (error) {
        await dispose();
        throw error;
    }
    return dispose;
}
