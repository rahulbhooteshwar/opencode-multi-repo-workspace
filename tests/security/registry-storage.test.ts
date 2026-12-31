/**
 * The registry lives in OpenCode's plugin storage, not in the project. These tests cover what that changes:
 * nothing is written into the workspace, state survives restarts and stays per workspace, malformed stored data
 * fails closed, and concurrent updates are serialized.
 */
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readdirSync } from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

import { setupWorkspacePlugin } from "../../src/plugin.ts"
import { isWorkspaceError } from "../../src/utils/errors.ts"
import { MemoryStore, WorkspaceStore, storageKey } from "../../src/workspace/storage.ts"
import { FakeHost, createRepo, createWorkspace, tempDir } from "../helpers/fixtures.ts"

describe("registry storage location", () => {
  it("writes nothing into the workspace and stores only metadata in plugin storage", async () => {
    const { dir: base, cleanup } = tempDir()
    try {
      const root = createRepo(path.join(base, "workspace"))
      const backend = createRepo(path.join(base, "backend"))
      const before = readdirSync(root).sort()
      const host = new FakeHost(root, {}, root)
      await setupWorkspacePlugin(host)
      await host.run("add ../backend --description 'API'")
      assert.deepEqual(readdirSync(root).sort(), before, "no files created in the workspace")
      assert.equal(existsSync(path.join(root, ".opencode")), false)
      const stored = await host.storage.get(storageKey(root))
      assert.deepEqual(Object.keys(stored as object).sort(), ["config", "root", "updatedAt"])
      assert.deepEqual((stored as { config: unknown }).config, {
        version: 1,
        workspace: "workspace",
        repositories: [{ name: "backend", path: backend, description: "API" }],
      })
    } finally {
      cleanup()
    }
  })

  it("persists across plugin restarts (same OpenCode storage)", async () => {
    const { dir: base, cleanup } = tempDir()
    try {
      const root = createRepo(path.join(base, "workspace"))
      createRepo(path.join(base, "backend"))
      const first = new FakeHost(root, {}, root)
      await setupWorkspacePlugin(first)
      await first.run("add ../backend")
      const second = new FakeHost(root, {}, root)
      Object.defineProperty(second, "storage", { value: first.storage })
      await setupWorkspacePlugin(second)
      assert.match((await second.run("list")).text, /backend/)
      assert.match((await second.systemContext())[0] ?? "", /- backend:/)
    } finally {
      cleanup()
    }
  })

  it("keeps a separate registry per workspace folder", async () => {
    const { dir: base, cleanup } = tempDir()
    try {
      const a = createRepo(path.join(base, "ws-a"))
      const b = createRepo(path.join(base, "ws-b"))
      createRepo(path.join(base, "backend"))
      const shared = new MemoryStore()
      const hostA = new FakeHost(a, {}, a)
      const hostB = new FakeHost(b, {}, b)
      Object.defineProperty(hostA, "storage", { value: shared })
      Object.defineProperty(hostB, "storage", { value: shared })
      await setupWorkspacePlugin(hostA)
      await setupWorkspacePlugin(hostB)
      await hostA.run("add ../backend")
      assert.match((await hostA.run("list")).text, /backend/)
      assert.match((await hostB.run("list")).text, /No repositories registered/)
      assert.equal(shared.data.size, 1)
    } finally {
      cleanup()
    }
  })

  it("shares one registry for every subdirectory of the same project", async () => {
    const { dir: base, cleanup } = tempDir()
    try {
      const root = createRepo(path.join(base, "workspace"))
      createRepo(path.join(base, "backend"))
      mkdirSync(path.join(root, "src", "deep"), { recursive: true })
      const atRoot = new FakeHost(root, {}, root)
      await setupWorkspacePlugin(atRoot)
      await atRoot.run("add ../backend")
      const inSub = new FakeHost(path.join(root, "src", "deep"), {}, root)
      Object.defineProperty(inSub, "storage", { value: atRoot.storage })
      await setupWorkspacePlugin(inSub)
      assert.match((await inSub.run("list")).text, /backend/)
    } finally {
      cleanup()
    }
  })
})

describe("malformed stored registry fails closed", () => {
  const cases: [string, unknown][] = [
    ["a string", "oops"],
    ["an array", []],
    [
      "an unexpected field",
      { root: "<root>", updatedAt: "x", config: { version: 1, workspace: "w", repositories: [] }, run: "rm -rf /" },
    ],
    [
      "another workspace's root",
      { root: "/somewhere/else", updatedAt: "x", config: { version: 1, workspace: "w", repositories: [] } },
    ],
    [
      "an invalid config",
      {
        root: "<root>",
        updatedAt: "x",
        config: { version: 1, workspace: "w", repositories: [{ name: "../x", path: "/" }] },
      },
    ],
    [
      "a config with unexpected fields",
      { root: "<root>", updatedAt: "x", config: { version: 1, workspace: "w", repositories: [], permissions: [] } },
    ],
  ]
  for (const [label, value] of cases) {
    it(`refuses ${label} with a readable error, and /repo reset recovers`, async () => {
      const ws = createWorkspace()
      try {
        const stored = JSON.parse(JSON.stringify(value).replaceAll("<root>", ws.root)) as never
        await ws.kv.set(storageKey(ws.root), stored)
        await assert.rejects(ws.store.read(), (error: unknown) => isWorkspaceError(error, "CONFIG_INVALID"))

        const host = new FakeHost(ws.root, {}, ws.root)
        Object.defineProperty(host, "storage", { value: ws.kv })
        await setupWorkspacePlugin(host)
        assert.match((await host.run("list")).text, /stored workspace registry is invalid.*\/repo reset/)
        assert.deepEqual(await host.systemContext(), [], "no context from invalid data")
        assert.ok(host.logs.some((line) => line.includes("workspace context unavailable")))
        assert.match(await host.callTool("repos", {}), /Error: The stored workspace registry is invalid/)

        assert.match((await host.run("reset")).text, /Run \/repo reset --yes to confirm/)
        assert.match((await host.run("reset --yes")).text, /Forgot all registered repositories/)
        assert.match((await host.run("list")).text, /No repositories registered/)
      } finally {
        ws.cleanup()
      }
    })
  }

  it("never treats malicious stored paths as usable repositories (resolution only)", async () => {
    const ws = createWorkspace()
    try {
      await ws.kv.set(storageKey(ws.root), {
        root: ws.root,
        updatedAt: "x",
        config: {
          version: 1,
          workspace: "w",
          repositories: [
            { name: "root", path: "/" },
            { name: "etc", path: "../../../../../../etc" },
            { name: "home", path: "~" },
          ],
        },
      })
      const repos = await ws.registry.resolveAll((await ws.store.read()).config, { verifyGit: true })
      for (const repo of repos) assert.notEqual(repo.availability.status, "ok", `${repo.name} must not be usable`)
    } finally {
      ws.cleanup()
    }
  })
})

describe("concurrent registry updates", () => {
  it("serializes concurrent registrations without losing updates", async () => {
    const ws = createWorkspace()
    try {
      const names = Array.from({ length: 8 }, (_, i) => `repo${i}`)
      for (const name of names) createRepo(path.join(ws.base, name))
      const results = await Promise.allSettled(names.map((name) => ws.registry.add({ path: `../${name}` })))
      assert.deepEqual(
        results.filter((r) => r.status === "rejected"),
        [],
      )
      const config = (await ws.store.read()).config
      assert.deepEqual(config.repositories.map((entry) => entry.name).sort(), names)
    } finally {
      ws.cleanup()
    }
  })

  it("serializes separate store instances for the same workspace (one OpenCode process)", async () => {
    const ws = createWorkspace()
    try {
      const other = new WorkspaceStore(ws.root, ws.kv)
      await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          (i % 2 ? ws.store : other).update((snapshot) => ({
            ...snapshot.config,
            repositories: [...snapshot.config.repositories, { name: `r${i}`, path: `/r${i}` }],
          })),
        ),
      )
      assert.equal((await ws.store.read()).config.repositories.length, 10)
    } finally {
      ws.cleanup()
    }
  })

  it("rejects one of two concurrent registrations of the same repository under different names", async () => {
    const ws = createWorkspace()
    try {
      createRepo(path.join(ws.base, "dup"))
      const results = await Promise.allSettled([
        ws.registry.add({ path: "../dup", name: "dup1" }),
        ws.registry.add({ path: "../dup", name: "dup2" }),
      ])
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1)
      assert.equal((await ws.store.read()).config.repositories.length, 1)
    } finally {
      ws.cleanup()
    }
  })

  it("registers once when the same repository is added twice concurrently without a new name", async () => {
    const ws = createWorkspace()
    try {
      createRepo(path.join(ws.base, "dup"))
      const results = await Promise.all([ws.registry.add({ path: "../dup" }), ws.registry.add({ path: "../dup" })])
      assert.deepEqual(results.map((result) => result.alreadyRegistered).sort(), [false, true])
      assert.equal((await ws.store.read()).config.repositories.length, 1)
    } finally {
      ws.cleanup()
    }
  })
})
