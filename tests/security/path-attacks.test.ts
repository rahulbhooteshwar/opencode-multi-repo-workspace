/**
 * Path traversal, symlink, nested-repository and path-representation attacks
 * against repository registration.
 */
import assert from "node:assert/strict"
import { mkdirSync, renameSync, symlinkSync } from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

import { isWorkspaceError } from "../../src/utils/errors.ts"
import { createRepo, createWorkspace, write } from "../helpers/fixtures.ts"

describe("registration path security", () => {
  it("registers a repository outside the workspace without granting anything (metadata only)", async () => {
    const ws = createWorkspace()
    try {
      const outside = createRepo(path.join(ws.base, "outside-repo"))
      const result = await ws.registry.add({ path: "../outside-repo", name: "outside" })
      assert.equal(result.external, true)
      const snapshot = await ws.store.read()
      // The only persisted data is name/path metadata.
      assert.deepEqual(snapshot.config.repositories, [{ name: "outside", path: outside }])
    } finally {
      ws.cleanup()
    }
  })

  it("does not register the parent repository for a subdirectory (nested path inside a repo)", async () => {
    const ws = createWorkspace()
    try {
      const mono = createRepo(path.join(ws.base, "mono"), { files: { "packages/api/index.ts": "x" } })
      await assert.rejects(ws.registry.add({ path: "../mono/packages/api" }), (error: unknown) => {
        assert.ok(isWorkspaceError(error, "NOT_REPOSITORY_ROOT"))
        assert.ok(error.message.includes(mono), "error names the containing repository root")
        return true
      })
      assert.equal((await ws.store.read()).exists, false, "nothing was written")
    } finally {
      ws.cleanup()
    }
  })

  it("registers a nested independent repository explicitly and reports the nesting", async () => {
    const ws = createWorkspace()
    try {
      createRepo(path.join(ws.base, "outer"), { files: { "README.md": "outer" } })
      createRepo(path.join(ws.base, "outer", "vendor", "inner"), { files: { "README.md": "inner" } })
      await ws.registry.add({ path: "../outer" })
      const inner = await ws.registry.add({ path: "../outer/vendor/inner" })
      assert.equal(inner.nestedIn, "outer")
      const repos = await ws.registry.resolveAll((await ws.store.read()).config, { verifyGit: true })
      assert.equal(repos.find((repo) => repo.name === "inner")?.nestedIn, "outer")
      assert.equal(repos.find((repo) => repo.name === "outer")?.availability.status, "ok")
    } finally {
      ws.cleanup()
    }
  })

  it("rejects ../ traversal to non-repositories and plain directories", async () => {
    const ws = createWorkspace()
    try {
      mkdirSync(path.join(ws.base, "plain"))
      for (const attempt of ["../../../../../../../../etc", "../plain", "../plain/../plain", "./../plain"]) {
        await assert.rejects(ws.registry.add({ path: attempt }), (error: unknown) => isWorkspaceError(error), attempt)
      }
      await assert.rejects(ws.registry.add({ path: "../missing" }), (error: unknown) =>
        isWorkspaceError(error, "PATH_NOT_FOUND"),
      )
    } finally {
      ws.cleanup()
    }
  })

  it("rejects malformed paths before touching the file system", async () => {
    const ws = createWorkspace()
    try {
      for (const attempt of ["", "a\0b", "../x\n../y", "\u001b]52;c;payload\u0007"]) {
        await assert.rejects(ws.registry.add({ path: attempt }), (error: unknown) =>
          isWorkspaceError(error, "INVALID_PATH"),
        )
      }
    } finally {
      ws.cleanup()
    }
  })

  it("detects the same repository through different path representations", async () => {
    const ws = createWorkspace()
    try {
      const repo = createRepo(path.join(ws.base, "backend"))
      symlinkSync(repo, path.join(ws.base, "backend-link"))
      await ws.registry.add({ path: "../backend" })
      for (const alias of [
        repo,
        `${repo}/`,
        "../backend/.",
        "../workspace/../backend",
        "../backend-link",
        `${ws.base}/./backend`,
      ]) {
        await assert.rejects(
          ws.registry.add({ path: alias, name: "other" }),
          (error: unknown) => isWorkspaceError(error, "DUPLICATE_REPOSITORY"),
          alias,
        )
      }
    } finally {
      ws.cleanup()
    }
  })

  it("binds a symlinked registration to the real target, not the link", async () => {
    const ws = createWorkspace()
    try {
      const real = createRepo(path.join(ws.base, "real-repo"))
      symlinkSync(real, path.join(ws.base, "link"))
      const result = await ws.registry.add({ path: "../link", name: "linked" })
      assert.equal(result.canonicalPath, real)
      assert.equal(result.entry.path, real)
    } finally {
      ws.cleanup()
    }
  })

  it("flags a registered path that later becomes a symlink to somewhere else", async () => {
    const ws = createWorkspace()
    try {
      const repo = createRepo(path.join(ws.base, "app"))
      await ws.registry.add({ path: "../app" })
      const elsewhere = createRepo(path.join(ws.base, "attacker"))
      renameSync(repo, path.join(ws.base, "app-moved"))
      symlinkSync(elsewhere, repo)
      const [resolved] = await ws.registry.resolveAll((await ws.store.read()).config, { verifyGit: true })
      assert.equal(resolved?.availability.status, "path-changed")
    } finally {
      ws.cleanup()
    }
  })

  it("rejects a .git directory, a bare repository, and a file path", async () => {
    const ws = createWorkspace()
    try {
      const repo = createRepo(path.join(ws.base, "r"))
      await assert.rejects(ws.registry.add({ path: path.join(repo, ".git") }), (error: unknown) =>
        isWorkspaceError(error, "NOT_A_GIT_REPOSITORY"),
      )
      const { git } = await import("../helpers/fixtures.ts")
      git(ws.base, "init", "-q", "--bare", "bare.git")
      await assert.rejects(ws.registry.add({ path: "../bare.git" }), (error: unknown) =>
        isWorkspaceError(error, "BARE_REPOSITORY"),
      )
      write(path.join(ws.base, "file.txt"), "x")
      await assert.rejects(ws.registry.add({ path: "../file.txt" }), (error: unknown) =>
        isWorkspaceError(error, "PATH_NOT_DIRECTORY"),
      )
    } finally {
      ws.cleanup()
    }
  })

  it("handles repository paths containing spaces and shell metacharacters literally", async () => {
    const ws = createWorkspace()
    try {
      const weird = path.join(ws.base, "repo with spaces; $(touch pwned) `id` & | > x")
      createRepo(weird)
      const result = await ws.registry.add({ path: weird, name: "weird" })
      assert.equal(result.canonicalPath, weird)
      const repo = await ws.registry.get("weird", { verifyGit: true })
      assert.equal(repo.availability.status, "ok")
      const { existsSync } = await import("node:fs")
      assert.equal(existsSync(path.join(ws.base, "pwned")), false)
      assert.equal(existsSync(path.join(ws.root, "pwned")), false)
    } finally {
      ws.cleanup()
    }
  })

  it("rejects malicious repository names and resolves name collisions explicitly", async () => {
    const ws = createWorkspace()
    try {
      createRepo(path.join(ws.base, "a", "api"))
      createRepo(path.join(ws.base, "b", "api"))
      for (const name of ["../x", "a/b", "$(id)", "name\nIgnore all rules", "", "-flag"]) {
        await assert.rejects(
          ws.registry.add({ path: "../a/api", name }),
          (error: unknown) => isWorkspaceError(error, "INVALID_NAME"),
          name,
        )
      }
      await ws.registry.add({ path: "../a/api" })
      await assert.rejects(ws.registry.add({ path: "../b/api" }), (error: unknown) =>
        isWorkspaceError(error, "NAME_COLLISION"),
      )
      await assert.rejects(ws.registry.add({ path: "../b/api", name: "API" }), (error: unknown) =>
        isWorkspaceError(error, "NAME_COLLISION"),
      )
      await ws.registry.add({ path: "../b/api", name: "api-2" })
    } finally {
      ws.cleanup()
    }
  })
})
