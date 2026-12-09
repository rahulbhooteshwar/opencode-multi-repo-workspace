/**
 * Workspace registry schema and validation.
 *
 * The registry is stored in OpenCode's plugin storage (see storage.ts); this module only defines and validates its
 * shape. Validation is strict: unknown fields, wrong types, duplicate names, control characters and oversized values
 * are refused, and nothing in the registry is ever executed or turned into a permission rule.
 */
import { hasControlCharacters } from "../security/path-validator.ts"
import { WorkspaceError } from "../utils/errors.ts"

export const CONFIG_VERSION = 1
export const MAX_REPOSITORIES = 64
export const MAX_DESCRIPTION_LENGTH = 300
export const MAX_WORKSPACE_NAME_LENGTH = 64
const MAX_REPOSITORY_PATH_LENGTH = 4096

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/

export interface RepositoryEntry {
  readonly name: string
  readonly path: string
  readonly description?: string
}

export interface WorkspaceConfig {
  readonly version: 1
  readonly workspace: string
  readonly repositories: readonly RepositoryEntry[]
}

const TOP_LEVEL_KEYS = new Set(["$schema", "version", "workspace", "repositories"])
const REPOSITORY_KEYS = new Set(["name", "path", "description"])

/** Validates a repository name. Names are identifiers: safe to print, to use in tool input, and to put in prompts. */
export function validateRepositoryName(name: unknown): string {
  if (typeof name !== "string") throw new WorkspaceError("INVALID_NAME", "Repository name must be a string.")
  if (!NAME_PATTERN.test(name) || name === "." || name === "..") {
    throw new WorkspaceError(
      "INVALID_NAME",
      `Invalid repository name ${JSON.stringify(name.slice(0, 80))}: use 1-63 letters, digits, '.', '_' or '-', starting with a letter or digit.`,
    )
  }
  return name
}

export function validateDescription(description: unknown): string {
  if (typeof description !== "string")
    throw new WorkspaceError("INVALID_DESCRIPTION", "Repository description must be a string.")
  const trimmed = description.trim()
  if (trimmed.length > MAX_DESCRIPTION_LENGTH)
    throw new WorkspaceError("INVALID_DESCRIPTION", `Description must be at most ${MAX_DESCRIPTION_LENGTH} characters.`)
  if (hasControlCharacters(trimmed))
    throw new WorkspaceError("INVALID_DESCRIPTION", "Description must be a single line without control characters.")
  return trimmed
}

export function validateWorkspaceName(name: unknown): string {
  if (typeof name !== "string") throw new WorkspaceError("CONFIG_INVALID", "`workspace` must be a string.")
  const trimmed = name.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_WORKSPACE_NAME_LENGTH || hasControlCharacters(trimmed)) {
    throw new WorkspaceError(
      "CONFIG_INVALID",
      `\`workspace\` must be 1-${MAX_WORKSPACE_NAME_LENGTH} printable characters on one line.`,
    )
  }
  return trimmed
}

function validateRepositoryPath(value: unknown, index: number): string {
  if (typeof value !== "string" || value.trim().length === 0)
    throw new WorkspaceError("CONFIG_INVALID", `repositories[${index}].path must be a non-empty string.`)
  if (value.length > MAX_REPOSITORY_PATH_LENGTH || value.includes("\0") || hasControlCharacters(value))
    throw new WorkspaceError("CONFIG_INVALID", `repositories[${index}].path is malformed.`)
  return value
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** Strictly validates parsed JSON and returns a fresh, frozen configuration object. */
export function validateConfig(raw: unknown): WorkspaceConfig {
  if (!isPlainObject(raw)) throw new WorkspaceError("CONFIG_INVALID", "Configuration must be a JSON object.")
  for (const key of Object.keys(raw)) {
    if (!TOP_LEVEL_KEYS.has(key))
      throw new WorkspaceError("CONFIG_INVALID", `Unexpected configuration field: ${JSON.stringify(key.slice(0, 64))}.`)
  }
  if (raw["version"] !== CONFIG_VERSION)
    throw new WorkspaceError("CONFIG_INVALID", `Unsupported configuration version (expected ${CONFIG_VERSION}).`)
  if (raw["$schema"] !== undefined && typeof raw["$schema"] !== "string")
    throw new WorkspaceError("CONFIG_INVALID", "`$schema` must be a string.")
  const workspace = validateWorkspaceName(raw["workspace"])
  const list = raw["repositories"]
  if (!Array.isArray(list)) throw new WorkspaceError("CONFIG_INVALID", "`repositories` must be an array.")
  if (list.length > MAX_REPOSITORIES)
    throw new WorkspaceError("CONFIG_INVALID", `At most ${MAX_REPOSITORIES} repositories are supported.`)

  const seen = new Set<string>()
  const repositories: RepositoryEntry[] = list.map((item: unknown, index) => {
    if (!isPlainObject(item)) throw new WorkspaceError("CONFIG_INVALID", `repositories[${index}] must be an object.`)
    for (const key of Object.keys(item)) {
      if (!REPOSITORY_KEYS.has(key))
        throw new WorkspaceError(
          "CONFIG_INVALID",
          `Unexpected field in repositories[${index}]: ${JSON.stringify(key.slice(0, 64))}.`,
        )
    }
    let name: string
    try {
      name = validateRepositoryName(item["name"])
    } catch (error) {
      throw new WorkspaceError("CONFIG_INVALID", `repositories[${index}].name: ${(error as Error).message}`)
    }
    const folded = name.toLowerCase()
    if (seen.has(folded)) throw new WorkspaceError("CONFIG_INVALID", `Duplicate repository name: ${name}.`)
    seen.add(folded)
    const repoPath = validateRepositoryPath(item["path"], index)
    if (item["description"] === undefined) return Object.freeze({ name, path: repoPath })
    let description: string
    try {
      description = validateDescription(item["description"])
    } catch (error) {
      throw new WorkspaceError("CONFIG_INVALID", `repositories[${index}].description: ${(error as Error).message}`)
    }
    return Object.freeze(description ? { name, path: repoPath, description } : { name, path: repoPath })
  })

  return Object.freeze({ version: CONFIG_VERSION, workspace, repositories: Object.freeze(repositories) })
}

export function serializeConfig(config: WorkspaceConfig): string {
  const ordered = {
    version: config.version,
    workspace: config.workspace,
    repositories: config.repositories.map((entry) =>
      entry.description
        ? { name: entry.name, path: entry.path, description: entry.description }
        : { name: entry.name, path: entry.path },
    ),
  }
  return JSON.stringify(ordered, null, 2) + "\n"
}
