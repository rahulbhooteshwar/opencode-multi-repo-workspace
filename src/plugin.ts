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
import path from "node:path"

import { runRepoCommand } from "./commands/index.ts"
import { GitClient } from "./git/git-client.ts"
import type { HostLocation, PluginHost, Registration, SelectionCard } from "./host.ts"
import { parseOptions } from "./options.ts"
import { formatAccessReport, requestRepositoryAccess } from "./permissions/access.ts"
import { createSensitiveGuard } from "./permissions/sensitive-guard.ts"
import type { ReportDeps } from "./reports.ts"
import { canonicalize, isWithin } from "./security/path-validator.ts"
import { SensitiveFileMatcher } from "./security/sensitive-files.ts"
import { TOOL_NAMESPACE, createAgentTools } from "./tools/agent-tools.ts"
import { describeError } from "./utils/errors.ts"
import { buildAgentContext } from "./workspace/context.ts"
import { findInstructionFiles } from "./workspace/instructions.ts"
import { WorkspaceRegistry, type ResolvedRepository } from "./workspace/registry.ts"
import { WorkspaceStore } from "./workspace/storage.ts"

export const PLUGIN_ID = "multi-repo-workspace"
const CONTEXT_CACHE_MS = 2_000

/**
 * The workspace a registry belongs to: the OpenCode project root when the location is inside a project (so every
 * subdirectory of a repository shares one registry), otherwise the location directory itself.
 */
export async function resolveWorkspaceRoot(location: HostLocation): Promise<string> {
  const start = await canonicalize(location.directory)
  if (location.projectDirectory === undefined) return start
  try {
    const project = await canonicalize(location.projectDirectory)
    if (path.dirname(project) !== project && isWithin(project, start)) return project
  } catch {
    // Project directory unavailable: use the location.
  }
  return start
}

/** Short-lived cache so the per-request context hook stays cheap. */
class WorkspaceSnapshotCache {
  readonly #registry: WorkspaceRegistry
  #value: { revision: number; at: number; context: string | undefined; repositories: ResolvedRepository[] } | undefined

  constructor(registry: WorkspaceRegistry) {
    this.#registry = registry
  }

  async #load(): Promise<{ context: string | undefined; repositories: ResolvedRepository[] }> {
    const revision = this.#registry.store.revision
    const now = Date.now()
    if (this.#value && this.#value.revision === revision && now - this.#value.at < CONTEXT_CACHE_MS) return this.#value
    const state = await this.#registry.state()
    const repositories = await this.#registry.resolveAll(state.snapshot.config, { verifyGit: false })
    const withInstructions = await Promise.all(
      repositories.map(async (repo) => ({
        repo,
        instructionFiles:
          repo.canonicalPath && repo.availability.status === "ok" ? await findInstructionFiles(repo.canonicalPath) : [],
      })),
    )
    const context = buildAgentContext(state, withInstructions)
    this.#value = { revision, at: now, context, repositories }
    return this.#value
  }

  async context(): Promise<string | undefined> {
    return (await this.#load()).context
  }

  async repositories(): Promise<ResolvedRepository[]> {
    return (await this.#load()).repositories
  }

  invalidate(): void {
    this.#value = undefined
  }
}

export async function setupWorkspacePlugin(host: PluginHost): Promise<() => Promise<void>> {
  const options = parseOptions(host.options)
  const root = await resolveWorkspaceRoot(host.location)
  const matcher = new SensitiveFileMatcher(options.sensitivePatterns)
  const git = new GitClient({ timeoutMs: options.gitTimeoutMs })
  const registry = new WorkspaceRegistry({
    root,
    store: new WorkspaceStore(root, host.storage),
    git,
  })
  const cache = new WorkspaceSnapshotCache(registry)
  const reportDeps = (signal?: AbortSignal): ReportDeps => ({
    git,
    matcher,
    diffMaxBytes: options.diffMaxBytes,
    ...(signal ? { signal } : {}),
  })

  const registrations: Registration[] = []
  const lifetime = new AbortController()
  const showCard = async (sessionID: string, card: SelectionCard): Promise<boolean> => {
    if (!host.showCard) return false
    let shown: { readonly answer: Promise<string | undefined> }
    try {
      shown = await host.showCard(sessionID, card, lifetime.signal)
    } catch (error) {
      host.log("warn", `could not show a card, using text instead: ${describeError(error)}`)
      return false
    }
    // The command ends here; the user may answer much later, or never.
    void (async () => {
      try {
        const value = await shown.answer
        const result = value === undefined ? undefined : await card.onSelect(value)
        if (result) await host.postMessage({ sessionID, text: result.text, description: result.label })
      } catch (error) {
        host.log("warn", `could not handle a card's answer: ${describeError(error)}`)
      }
    })()
    return true
  }
  const dispose = async () => {
    lifetime.abort()
    for (const registration of registrations.splice(0).reverse()) {
      try {
        await registration.dispose()
      } catch (error) {
        host.log("warn", `failed to dispose a registration: ${describeError(error)}`)
      }
    }
  }

  try {
    registrations.push(
      await host.registerCommand({
        name: "repo",
        description: "manage the multi-repo workspace: add, list, remove, status, diff, info, access, reset, help",
        execute: async ({ sessionID, text }) => {
          const outcome = await runRepoCommand(
            {
              registry,
              deps: reportDeps(),
              requestAccessOnAdd: options.requestAccessOnAdd,
              cardsAvailable: host.showCard !== undefined,
              showCard: (card) => showCard(sessionID, card),
              requestAccess: async (target, reason) =>
                formatAccessReport(target, await requestRepositoryAccess(host, sessionID, target, reason)),
            },
            text,
          )
          cache.invalidate()
          // Empty when the command showed a card instead.
          if (outcome.text.length === 0) return
          await host.postMessage({
            sessionID,
            text: outcome.text,
            description: `/repo ${outcome.subcommand}${outcome.ok ? "" : " (error)"}`,
          })
        },
      }),
    )

    registrations.push(await host.registerTools(TOOL_NAMESPACE, createAgentTools({ host, registry, reportDeps })))

    registrations.push(
      await host.onSystemContext(async (event) => {
        try {
          const text = await cache.context()
          if (text) event.addSystemText(text)
        } catch (error) {
          // Never break a model request because of workspace problems.
          host.log("warn", `workspace context unavailable: ${describeError(error)}`)
        }
      }),
    )

    if (options.guardSensitiveFiles) {
      registrations.push(
        await host.onPermissionEvaluate(
          createSensitiveGuard({ location: host.location, matcher, repositories: () => cache.repositories() }),
        ),
      )
    }
  } catch (error) {
    await dispose()
    throw error
  }

  return dispose
}
