/**
 * Test fixtures: temporary directories, real Git repositories, and a fake
 * OpenCode host. Nothing here touches real developer repositories.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

import type {
  CommandDefinition,
  PermissionAssertion,
  PermissionOutcome,
  PermissionEvaluationEvent,
  PluginHost,
  Registration,
  SelectionCard,
  SyntheticMessage,
  SystemContextEvent,
  ToolCallContext,
  ToolDefinition,
} from "../../src/host.ts"
import { GitClient } from "../../src/git/git-client.ts"
import { SensitiveFileMatcher } from "../../src/security/sensitive-files.ts"
import { WorkspaceRegistry } from "../../src/workspace/registry.ts"
import { MemoryStore, WorkspaceStore } from "../../src/workspace/storage.ts"

export function tempDir(prefix = "mrw-"): { dir: string; cleanup: () => void } {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)))
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
}

/** Creates a repository with one commit on `branch`. */
export function createRepo(dir: string, options: { branch?: string; files?: Record<string, string> } = {}): string {
  mkdirSync(dir, { recursive: true })
  git(dir, "init", "-q", "-b", options.branch ?? "main")
  const files = options.files ?? { "README.md": `# ${path.basename(dir)}\n` }
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    writeFileSync(path.join(dir, name), content)
  }
  git(dir, "add", "-A")
  git(dir, "commit", "-q", "-m", "initial commit")
  return dir
}

export function write(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content)
}

export interface TestWorkspace {
  readonly base: string
  readonly root: string
  readonly store: WorkspaceStore
  readonly kv: MemoryStore
  readonly registry: WorkspaceRegistry
  readonly matcher: SensitiveFileMatcher
  readonly git: GitClient
  readonly cleanup: () => void
}

/** `<base>/workspace` as the workspace root; repositories usually go in `<base>/<name>`. */
export function createWorkspace(): TestWorkspace {
  const { dir: base, cleanup } = tempDir()
  const root = path.join(base, "workspace")
  mkdirSync(root)
  const kv = new MemoryStore()
  const store = new WorkspaceStore(root, kv)
  const gitClient = new GitClient()
  const registry = new WorkspaceRegistry({ root, store, git: gitClient })
  return { base, root, store, kv, registry, matcher: new SensitiveFileMatcher(), git: gitClient, cleanup }
}

export type PermissionDecider = (input: PermissionAssertion) => Promise<void> | void

/** In-memory PluginHost that records everything the plugin does. */
export class FakeHost implements PluginHost {
  readonly location: { directory: string; projectDirectory: string | undefined }
  readonly options: Readonly<Record<string, unknown>>
  readonly storage = new MemoryStore()
  readonly commands: CommandDefinition[] = []
  readonly tools: ToolDefinition[] = []
  readonly contextHooks: ((event: SystemContextEvent) => Promise<void> | void)[] = []
  readonly permissionHooks: ((event: PermissionEvaluationEvent) => Promise<void> | void)[] = []
  readonly assertions: PermissionAssertion[] = []
  readonly messages: SyntheticMessage[] = []
  readonly logs: string[] = []
  decide: PermissionDecider = () => undefined
  readonly requests: PermissionAssertion[] = []
  /** Simulated OpenCode answer for `requestPermission` (default: allowed by rules, no prompt). */
  answer: (input: PermissionAssertion) => PermissionOutcome = () => ({ granted: true, decision: "rule" })
  disposed = 0
  /** Set by `enableCards` to simulate an OpenCode version with session forms. */
  showCard?: NonNullable<PluginHost["showCard"]>
  readonly cards: SelectionCard[] = []

  constructor(directory: string, options: Record<string, unknown> = {}, projectDirectory?: string) {
    this.location = { directory, projectDirectory }
    this.options = options
  }

  /** `answer` is what the user picks (undefined: closes the card). */
  enableCards(answer: (card: SelectionCard) => string | undefined): void {
    this.showCard = (_sessionID, card) => {
      this.cards.push(card)
      return Promise.resolve({ answer: Promise.resolve(answer(card)) })
    }
  }

  #registration(): Registration {
    return {
      dispose: () => {
        this.disposed++
        return Promise.resolve()
      },
    }
  }

  registerCommand(definition: CommandDefinition): Promise<Registration> {
    this.commands.push(definition)
    return Promise.resolve(this.#registration())
  }
  registerTools(
    _namespace: { name: string; description: string },
    tools: readonly ToolDefinition[],
  ): Promise<Registration> {
    this.tools.push(...tools)
    return Promise.resolve(this.#registration())
  }
  onSystemContext(callback: (event: SystemContextEvent) => Promise<void> | void): Promise<Registration> {
    this.contextHooks.push(callback)
    return Promise.resolve(this.#registration())
  }
  onPermissionEvaluate(callback: (event: PermissionEvaluationEvent) => Promise<void> | void): Promise<Registration> {
    this.permissionHooks.push(callback)
    return Promise.resolve(this.#registration())
  }
  async assertPermission(input: PermissionAssertion): Promise<void> {
    this.assertions.push(input)
    await this.decide(input)
  }
  requestPermission(input: PermissionAssertion): Promise<PermissionOutcome> {
    this.requests.push(input)
    return Promise.resolve(this.answer(input))
  }
  postMessage(message: SyntheticMessage): Promise<void> {
    this.messages.push(message)
    return Promise.resolve()
  }
  log(level: string, message: string): void {
    this.logs.push(`${level}: ${message}`)
  }

  async run(command: string): Promise<SyntheticMessage> {
    const definition = this.commands.find((candidate) => candidate.name === "repo")
    if (!definition) throw new Error("repo command not registered")
    await definition.execute({ sessionID: "ses_test", text: command })
    const last = this.messages.at(-1)
    if (!last) throw new Error("no message posted")
    return last
  }

  tool(name: string): ToolDefinition {
    const tool = this.tools.find((candidate) => candidate.name === name)
    if (!tool) throw new Error(`tool ${name} not registered`)
    return tool
  }

  async callTool(name: string, input: unknown): Promise<string> {
    const call: ToolCallContext = {
      sessionID: "ses_test",
      agent: "build",
      messageID: "msg_test",
      callID: "call_test",
      signal: new AbortController().signal,
    }
    return (await this.tool(name).execute(input, call)).content
  }

  async systemContext(): Promise<string[]> {
    const texts: string[] = []
    for (const hook of this.contextHooks)
      await hook({ sessionID: "ses_test", addSystemText: (text) => texts.push(text) })
    return texts
  }
}
