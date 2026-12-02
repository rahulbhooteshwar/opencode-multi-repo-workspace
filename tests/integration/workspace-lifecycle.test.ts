/**
 * End-to-end behavior of the plugin with real temporary Git repositories,
 * driven through the `/repo` command and the agent tools.
 */
import assert from "node:assert/strict"
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

import { resolveWorkspaceRoot, setupWorkspacePlugin } from "../../src/plugin.ts"
import { FakeHost, createRepo, git, tempDir, write } from "../helpers/fixtures.ts"

interface Env {
  base: string
  root: string
  host: FakeHost
  cleanup: () => void
}

async function workspace(): Promise<Env> {
  const { dir: base, cleanup } = tempDir()
  const root = path.join(base, "my-workspace")
  mkdirSync(root)
  createRepo(path.join(base, "frontend"), { files: { "README.md": "# fe\n", "AGENTS.md": "Use React.\n" } })
  git(path.join(base, "frontend"), "checkout", "-q", "-b", "feature/login")
  createRepo(path.join(base, "backend"))
  git(path.join(base, "backend"), "checkout", "-q", "-b", "develop")
  createRepo(path.join(base, "shared-library"))
  const host = new FakeHost(root, {}, root)
  await setupWorkspacePlugin(host)
  return { base, root, host, cleanup }
}

describe("workspace lifecycle", () => {
  it("adds, lists, inspects and removes repositories with independent branches", async () => {
    const env = await workspace()
    try {
      for (const repo of ["frontend", "backend", "shared-library"]) {
        const message = await env.host.run(`add ../${repo}`)
        assert.match(message.text, new RegExp(`Registered repository "${repo}"`))
        assert.equal(message.description, "/repo add")
      }
      write(path.join(env.base, "backend", "a.go"), "package a\n")
      write(path.join(env.base, "backend", "README.md"), "# changed\n")
      write(path.join(env.base, "backend", "b.go"), "package b\n")
      git(path.join(env.base, "backend"), "add", "b.go")

      const list = (await env.host.run("list")).text
      assert.match(list, /^Workspace: my-workspace/m)
      assert.match(list, /frontend\n {2}Path: .*frontend\n {2}Branch: feature\/login\n {2}Git: clean/)
      assert.match(
        list,
        /backend\n {2}Path: .*backend\n {2}Branch: develop\n {2}Git: 1 staged, 1 modified, 1 untracked/,
      )
      assert.match(list, /shared-library\n {2}Path: .*shared-library\n {2}Branch: main\n {2}Git: clean/)

      const status = (await env.host.run("status backend")).text
      assert.match(status, /Staged \(1\):\n {4}A {2}b\.go/)
      assert.match(status, /Unstaged \(1\):\n {5}M README\.md/)
      assert.match(status, /Untracked \(1\):\n {4}\?\? a\.go/)
      const all = (await env.host.run("status")).text
      assert.match(all, /frontend[\s\S]*backend[\s\S]*shared-library/)

      const diff = (await env.host.run("diff backend")).text
      assert.match(diff, /Staged changes: 1 file\(s\), \+1 -0/)
      assert.match(diff, /\+package b/)
      assert.match(diff, /Unstaged changes: 1 file\(s\), \+1 -1/)
      assert.match(diff, /\+# changed/)
      assert.match(diff, /Untracked files \(1, contents not shown\):\n {2}a\.go/)
      assert.ok(!diff.includes("package a"), "untracked contents are not shown")
      const stat = (await env.host.run("diff backend --staged --stat")).text
      assert.ok(!stat.includes("```diff"))
      assert.ok(!stat.includes("Unstaged changes"))

      const info = (await env.host.run("info frontend")).text
      assert.match(info, /Branch: feature\/login/)
      assert.match(info, /HEAD: [0-9a-f]{7} initial commit/)
      assert.match(info, /Instruction files: AGENTS\.md/)
      assert.match(info, /Remotes: none/)

      // Independence: the frontend's state is unaffected by backend changes.
      assert.match((await env.host.run("status frontend")).text, /Git: clean/)

      const removed = await env.host.run("remove shared-library")
      assert.match(removed.text, /Unregistered repository "shared-library"/)
      const config = JSON.parse(
        readFileSync(path.join(env.root, ".opencode", "multi-repo-workspace.json"), "utf8"),
      ) as {
        repositories: { name: string }[]
      }
      assert.deepEqual(
        config.repositories.map((entry) => entry.name),
        ["frontend", "backend"],
      )
      assert.ok(
        readFileSync(path.join(env.base, "shared-library", "README.md"), "utf8").length > 0,
        "repository untouched",
      )
    } finally {
      env.cleanup()
    }
  })

  it("supports absolute paths, ~ paths are stored absolute, and --name/--description", async () => {
    const env = await workspace()
    try {
      const absolute = path.join(env.base, "backend")
      const message = await env.host.run(`add "${absolute}" --name api --description "Backend API"`)
      assert.match(message.text, /Registered repository "api"/)
      const config = JSON.parse(
        readFileSync(path.join(env.root, ".opencode", "multi-repo-workspace.json"), "utf8"),
      ) as unknown
      assert.deepEqual(config, {
        version: 1,
        workspace: "my-workspace",
        repositories: [{ name: "api", path: absolute, description: "Backend API" }],
      })
    } finally {
      env.cleanup()
    }
  })

  it("reports missing, moved and no-longer-git repositories clearly", async () => {
    const env = await workspace()
    try {
      await env.host.run("add ../frontend")
      await env.host.run("add ../backend")
      await env.host.run("add ../shared-library")
      renameSync(path.join(env.base, "frontend"), path.join(env.base, "frontend-moved"))
      rmSync(path.join(env.base, "shared-library", ".git"), { recursive: true, force: true })
      const list = (await env.host.run("list")).text
      assert.match(
        list,
        /frontend\n {2}Path: .*\n {2}Status: missing \(moved or deleted\?\)\n {2}Configured path: \.\.\/frontend/,
      )
      assert.match(list, /Fix: \/repo remove frontend, then \/repo add <new location> --name frontend/)
      assert.match(list, /shared-library[\s\S]*Status: no longer a Git repository/)
      assert.match(list, /backend\n {2}Path: .*\n {2}Branch: develop/)
      const toolOutput = await env.host.callTool("repo_status", { name: "frontend" })
      assert.match(toolOutput, /missing/)
      const [context] = await env.host.systemContext()
      assert.match(context ?? "", /frontend: .*UNAVAILABLE: missing/)
    } finally {
      env.cleanup()
    }
  })

  it("reports a repository that was moved inside another repository", async () => {
    const env = await workspace()
    try {
      await env.host.run("add ../backend")
      const backend = path.join(env.base, "backend")
      rmSync(path.join(backend, ".git"), { recursive: true, force: true })
      createRepo(env.base) // the parent directory becomes a repository
      const list = (await env.host.run("list")).text
      assert.match(list, /no longer a repository root/)
    } finally {
      env.cleanup()
    }
  })

  it("shows readable errors for invalid commands", async () => {
    const env = await workspace()
    try {
      const cases: [string, RegExp][] = [
        ["", /multi-repo-workspace — work with several/],
        ["help", /Commands:/],
        ["frobnicate", /Unknown subcommand "frobnicate"/],
        ["add", /Usage: \/repo add <path>/],
        ["add ../frontend extra", /Usage: \/repo add/],
        ["add ../frontend --bogus", /Unknown option --bogus/],
        ["remove", /Usage: \/repo remove <name>/],
        ["remove nope", /No registered repository named "nope"/],
        ["diff", /Usage: \/repo diff/],
        ["info nope", /No registered repository named "nope"/],
        ['add "unterminated', /Unterminated double quote/],
        ["status a b", /Usage: \/repo status/],
      ]
      for (const [input, expected] of cases) {
        const message = await env.host.run(input)
        assert.match(message.text, expected, input)
      }
      const error = await env.host.run("remove nope")
      assert.equal(error.description, "/repo remove (error)")
    } finally {
      env.cleanup()
    }
  })

  it("lists an empty workspace helpfully", async () => {
    const env = await workspace()
    try {
      assert.match((await env.host.run("list")).text, /No repositories registered/)
      assert.deepEqual(await env.host.systemContext(), [])
    } finally {
      env.cleanup()
    }
  })
})

describe("agent integration", () => {
  it("injects concise workspace context and lets tools identify repositories", async () => {
    const env = await workspace()
    try {
      await env.host.run("add ../frontend --description 'Web UI'")
      await env.host.run("add ../backend --description 'REST API'")
      await env.host.run("add ../shared-library")
      const [context] = await env.host.systemContext()
      assert.ok(context)
      assert.match(context, /Workspace "my-workspace" .* has 3 registered Git repositories/)
      assert.match(context, /- frontend: .*frontend — Web UI \[instructions: AGENTS\.md\]/)
      assert.match(context, /- backend: .*backend — REST API/)
      assert.match(context, /independent Git repository/)

      const owner = await env.host.callTool("repo_for_path", { path: "../backend/internal/new/handler.go" })
      assert.match(owner, /belongs to repository "backend".*internal\/new\/handler\.go/)
      const none = await env.host.callTool("repo_for_path", { path: "README.md" })
      assert.match(none, /not inside any registered repository/)

      const instructions = await env.host.callTool("repo_instructions", { name: "frontend" })
      assert.match(instructions, /Use React\./)
      assert.match(instructions, /<repository-instructions repository="frontend" file="AGENTS.md">/)

      const repos = await env.host.callTool("repos", {})
      assert.match(repos, /frontend: .* — Web UI \[available; outside workspace; instructions: AGENTS\.md\]/)
    } finally {
      env.cleanup()
    }
  })

  it("picks up the trusted configuration in a new plugin instance (restart)", async () => {
    const env = await workspace()
    try {
      await env.host.run("add ../frontend")
      const restarted = new FakeHost(env.root, {}, env.root)
      // Same OpenCode plugin storage (trust survives restarts); new process state.
      Object.defineProperty(restarted, "storage", { value: env.host.storage })
      await setupWorkspacePlugin(restarted)
      assert.match((await restarted.run("list")).text, /frontend/)
      assert.match((await restarted.systemContext())[0] ?? "", /frontend/)
    } finally {
      env.cleanup()
    }
  })

  it("requires trust for a configuration that arrived from elsewhere (e.g. git pull)", async () => {
    const env = await workspace()
    try {
      write(
        path.join(env.root, ".opencode", "multi-repo-workspace.json"),
        JSON.stringify({
          version: 1,
          workspace: "team",
          repositories: [{ name: "backend", path: "../backend", description: "API" }],
        }),
      )
      const list = (await env.host.run("list")).text
      assert.match(list, /NOT trusted/)
      assert.match(list, /- backend: \.\.\/backend — API/)
      const [context] = await env.host.systemContext()
      assert.ok(context && !context.includes("../backend") && /not trusted/.test(context))
      assert.match(await env.host.callTool("repo_status", { name: "backend" }), /not trusted/)
      assert.match((await env.host.run("add ../frontend")).text, /not trusted/)

      const review = (await env.host.run("trust")).text
      const fingerprint = /\/repo trust ([0-9a-f]{12})/.exec(review)?.[1]
      assert.ok(fingerprint)
      assert.match((await env.host.run(`trust ${fingerprint}`)).text, /Trusted the workspace configuration/)
      assert.match((await env.host.run("list")).text, /backend\n {2}Description: API/)
      assert.match((await env.host.run("trust")).text, /is trusted/)
    } finally {
      env.cleanup()
    }
  })

  it("finds the workspace root from a subdirectory of the project", async () => {
    const env = await workspace()
    try {
      await env.host.run("add ../frontend")
      const sub = path.join(env.root, "docs", "guide")
      mkdirSync(sub, { recursive: true })
      assert.equal(await resolveWorkspaceRoot({ directory: sub, projectDirectory: env.root }), env.root)
      assert.equal(await resolveWorkspaceRoot({ directory: sub, projectDirectory: undefined }), sub)
      writeFileSync(path.join(env.root, "x"), "")
    } finally {
      env.cleanup()
    }
  })
})
