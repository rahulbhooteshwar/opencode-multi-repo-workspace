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
import { lstat } from "node:fs/promises"
import path from "node:path"

import { runRepoCommand } from "./commands/index.ts"
import { GitClient } from "./git/git-client.ts"
import type { HostLocation, PluginHost, Registration } from "./host.ts"
import { parseOptions } from "./options.ts"
import { formatAccessReport, requestRepositoryAccess } from "./permissions/access.ts"
import { createSensitiveGuard } from "./permissions/sensitive-guard.ts"
import type { ReportDeps } from "./reports.ts"
import { canonicalize, isWithin } from "./security/path-validator.ts"
import { SensitiveFileMatcher } from "./security/sensitive-files.ts"
import { TOOL_NAMESPACE, createAgentTools } from "./tools/agent-tools.ts"
import { describeError } from "./utils/errors.ts"
import { CONFIG_DIRECTORY, CONFIG_FILENAME, ConfigStore } from "./workspace/configuration.ts"
import { buildAgentContext } from "./workspace/context.ts"
import { findInstructionFiles } from "./workspace/instructions.ts"
import { WorkspaceRegistry, type ResolvedRepository } from "./workspace/registry.ts"
import { TrustStore } from "./workspace/trust.ts"

export const PLUGIN_ID = "multi-repo-workspace"
const CONTEXT_CACHE_MS = 2_000

/**
 * The workspace root is the nearest directory, from the OpenCode location up
 * to (at most) its project root, that already holds the workspace config;
 * otherwise the location directory itself.
 */
export async function resolveWorkspaceRoot(location: HostLocation): Promise<string> {
  const start = await canonicalize(location.directory)
  let stop = start
  if (location.projectDirectory !== undefined) {
    try {
      const project = await canonicalize(location.projectDirectory)
      if (path.dirname(project) !== project && isWithin(project, start)) stop = project
    } catch {
      // Project directory unavailable: only the location is considered.
    }
  }
  for (let current = start; ; current = path.dirname(current)) {
    try {
      await lstat(path.join(current, CONFIG_DIRECTORY, CONFIG_FILENAME))
      return current
    } catch {
      // keep walking
    }
    if (current === stop || path.dirname(current) === current) break
  }
  return start
}

/** Short-lived cache so the per-request context hook stays cheap. */
class WorkspaceSnapshotCache {
  readonly #registry: WorkspaceRegistry
  #value: { marker: string; at: number; context: string | undefined; repositories: ResolvedRepository[] } | undefined

  constructor(registry: WorkspaceRegistry) {
    this.#registry = registry
  }

  async #load(): Promise<{ context: string | undefined; repositories: ResolvedRepository[] }> {
    const marker = await this.#registry.store.marker()
    const now = Date.now()
    if (this.#value && this.#value.marker === marker && now - this.#value.at < CONTEXT_CACHE_MS) return this.#value
    const state = await this.#registry.state()
    const repositories = state.trusted
      ? await this.#registry.resolveAll(state.snapshot.config, { verifyGit: false })
      : []
    const withInstructions = await Promise.all(
      repositories.map(async (repo) => ({
        repo,
        instructionFiles:
          repo.canonicalPath && repo.availability.status === "ok" ? await findInstructionFiles(repo.canonicalPath) : [],
      })),
    )
    const context =
      state.snapshot.exists || repositories.length > 0 ? buildAgentContext(state, withInstructions) : undefined
    this.#value = { marker, at: now, context, repositories }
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
    store: new ConfigStore(root),
    trust: new TrustStore(host.storage),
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
  const dispose = async () => {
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
        description: "manage the multi-repo workspace: add, list, remove, status, diff, info, access, trust, help",
        execute: async ({ sessionID, text }) => {
          const outcome = await runRepoCommand(
            {
              registry,
              deps: reportDeps(),
              requestAccessOnAdd: options.requestAccessOnAdd,
              requestAccess: async (target, reason) =>
                formatAccessReport(target, await requestRepositoryAccess(host, sessionID, target, reason)),
            },
            text,
          )
          cache.invalidate()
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
