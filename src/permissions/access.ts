/**
 * User-initiated access requests for a registered repository (`/repo add`, `/repo access`).
 *
 * The plugin asks OpenCode, through `permission.assert`, for the same permissions the agent's built-in tools would
 * need: `external_directory` (outside the workspace), then `read` and `edit`, each for `<repository>/*`. OpenCode
 * evaluates the user's rules and, where they say `ask`, shows its own prompt. If the user picks "Always allow",
 * OpenCode stores `<repository>/*` as a project-scoped approval; the plugin never stores, edits, or answers anything.
 * Configured `deny` rules always win, and saved approvals never override them.
 */
import type { HostLocation, PermissionDecision, PluginHost } from "../host.ts"
import { isWithin, relativePosix, toPosix } from "../security/path-validator.ts"
import { externalBoundary, isExternal } from "./resources.ts"

export interface AccessTarget {
  readonly name: string
  readonly root: string
}

export interface AccessStep {
  readonly action: "external_directory" | "read" | "edit"
  readonly resource: string
  readonly granted: boolean
  readonly decision: PermissionDecision
  readonly message?: string
}

const ACTION_LABEL: Record<AccessStep["action"], string> = {
  external_directory: "access the directory",
  read: "read files",
  edit: "edit files",
}

function pattern(root: string, location: HostLocation): string {
  if (isWithin(location.directory, root)) {
    const relative = relativePosix(location.directory, root)
    return relative === "." ? "*" : `${relative}/*`
  }
  return `${toPosix(root).replace(/\/$/, "")}/*`
}

/** Requests access step by step and stops at the first refusal. */
export async function requestRepositoryAccess(
  host: PluginHost,
  sessionID: string,
  target: AccessTarget,
  reason: string,
): Promise<AccessStep[]> {
  const steps: { action: AccessStep["action"]; resource: string }[] = []
  if (isExternal(target.root, host.location))
    steps.push({ action: "external_directory", resource: externalBoundary(target.root) })
  const files = pattern(target.root, host.location)
  steps.push({ action: "read", resource: files }, { action: "edit", resource: files })

  const results: AccessStep[] = []
  for (const step of steps) {
    const outcome = await host.requestPermission({
      sessionID,
      action: step.action,
      resources: [step.resource],
      save: [step.resource],
      metadata: { plugin: "multi-repo-workspace", repository: target.name, reason },
    })
    results.push({
      ...step,
      granted: outcome.granted,
      decision: outcome.decision,
      ...(outcome.message ? { message: outcome.message } : {}),
    })
    if (!outcome.granted) break
  }
  return results
}

export function formatAccessReport(target: AccessTarget, steps: readonly AccessStep[]): string {
  const lines = ["", "Access for the agent (decided by OpenCode, not by this plugin):"]
  // One line per outcome: steps resolved the same way are listed together.
  const groups: { step: AccessStep; labels: string[] }[] = []
  for (const step of steps) {
    const last = groups.at(-1)
    if (last?.step.decision === step.decision) last.labels.push(ACTION_LABEL[step.action])
    else groups.push({ step, labels: [ACTION_LABEL[step.action]] })
  }
  for (const { step, labels } of groups) {
    const what = labels.join(", ")
    switch (step.decision) {
      case "rule":
        lines.push(`  ✓ ${what}: already allowed by your OpenCode rules`)
        break
      case "always":
        lines.push(`  ✓ ${what}: Always allow — remembered by OpenCode for this project`)
        break
      case "once":
        lines.push(`  ✓ ${what}: allowed once — not remembered; OpenCode will ask again when the agent needs it`)
        break
      case "approved":
        lines.push(`  ✓ ${what}: approved`)
        break
      case "reject":
        lines.push(`  ✗ ${what}: rejected by you`)
        break
      case "deny":
        lines.push(`  ✗ ${what}: blocked by your OpenCode rules${step.message ? ` (${step.message})` : ""}`)
        break
    }
  }
  const refused = steps.some((step) => !step.granted)
  const once = steps.some((step) => step.decision === "once" || step.decision === "approved")
  const byRule = steps.length > 0 && steps.every((step) => step.decision === "rule")
  if (refused) {
    lines.push(
      `The repository stays registered, but the agent has no new access. Run /repo access ${target.name} to ask again.`,
    )
  } else if (once) {
    lines.push(`To have OpenCode remember it, run /repo access ${target.name} and choose "Always allow".`)
  } else if (byRule && steps.some((step) => step.action === "external_directory")) {
    lines.push('Note: OpenCode allows external directories by default; add an "ask" rule to be prompted instead.')
  }
  return lines.join("\n")
}
