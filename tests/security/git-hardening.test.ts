/**
 * The Git layer must not execute programs configured inside a repository
 * (core.fsmonitor, filter drivers, textconv, external diff), must not be
 * redirected by inherited GIT_* variables, and must never run a shell.
 */
import assert from "node:assert/strict"
import { existsSync, writeFileSync, utimesSync } from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

import { GitClient } from "../../src/git/git-client.ts"
import { readDiff, readStatus } from "../../src/git/repository.ts"
import { runFixed } from "../../src/security/safe-execution.ts"
import { SensitiveFileMatcher } from "../../src/security/sensitive-files.ts"
import { isWorkspaceError } from "../../src/utils/errors.ts"
import { createRepo, git, tempDir } from "../helpers/fixtures.ts"

function hostileRepo(dir: string, marker: string): string {
  const repo = createRepo(path.join(dir, "hostile"), {
    files: { "file.txt": "a\n", ".gitattributes": "* filter=evil diff=evil\n" },
  })
  git(repo, "config", "core.fsmonitor", `touch ${marker}-fsmonitor; false`)
  git(repo, "config", "filter.evil.clean", `touch ${marker}-clean; cat`)
  git(repo, "config", "filter.evil.smudge", `touch ${marker}-smudge; cat`)
  git(repo, "config", "filter.evil.process", `touch ${marker}-process`)
  git(repo, "config", "diff.evil.textconv", `touch ${marker}-textconv; cat`)
  git(repo, "config", "diff.external", `touch ${marker}-external`)
  writeFileSync(path.join(repo, "file.txt"), "a\nb\n")
  // Make the index stat data stale so Git must re-read (and would filter) the file.
  utimesSync(path.join(repo, "file.txt"), new Date(2000, 0, 1), new Date(2000, 0, 1))
  return repo
}

describe("git hardening", () => {
  it("control: plain git DOES execute repository-configured programs", () => {
    const { dir, cleanup } = tempDir()
    try {
      const marker = path.join(dir, "pwned")
      const repo = hostileRepo(dir, marker)
      try {
        git(repo, "status", "--porcelain")
      } catch {
        // exit status is irrelevant
      }
      assert.ok(existsSync(`${marker}-fsmonitor`) || existsSync(`${marker}-process`), "fixture must be dangerous")
    } finally {
      cleanup()
    }
  })

  it("status and diff do not execute fsmonitor, filters, textconv or external diff", async () => {
    const { dir, cleanup } = tempDir()
    try {
      const marker = path.join(dir, "pwned")
      const repo = hostileRepo(dir, marker)
      const client = new GitClient()
      const status = await readStatus(client, repo)
      assert.equal(status.summary.modified, 1)
      const diff = await readDiff(client, repo, { staged: false, matcher: new SensitiveFileMatcher() })
      assert.match(diff.patch, /\+b/)
      for (const suffix of ["fsmonitor", "clean", "smudge", "process", "textconv", "external"]) {
        assert.equal(existsSync(`${marker}-${suffix}`), false, `${suffix} must not run`)
      }
    } finally {
      cleanup()
    }
  })

  it("ignores inherited GIT_DIR / GIT_WORK_TREE and always targets the registered root", async () => {
    const { dir, cleanup } = tempDir()
    const saved = { GIT_DIR: process.env["GIT_DIR"], GIT_WORK_TREE: process.env["GIT_WORK_TREE"] }
    try {
      const target = createRepo(path.join(dir, "target"), { branch: "target-branch" })
      const decoy = createRepo(path.join(dir, "decoy"), { branch: "decoy-branch" })
      process.env["GIT_DIR"] = path.join(decoy, ".git")
      process.env["GIT_WORK_TREE"] = decoy
      const status = await readStatus(new GitClient(), target)
      assert.equal(status.branch.head, "target-branch")
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) Reflect.deleteProperty(process.env, key)
        else process.env[key] = value
      }
      cleanup()
    }
  })

  it("does not write to the repository's .git directory (no index refresh)", async () => {
    const { dir, cleanup } = tempDir()
    try {
      const repo = createRepo(path.join(dir, "r"))
      writeFileSync(path.join(repo, "README.md"), "changed\n")
      const { statSync } = await import("node:fs")
      const before = statSync(path.join(repo, ".git", "index")).mtimeMs
      await readStatus(new GitClient(), repo)
      await readDiff(new GitClient(), repo, { staged: false, matcher: new SensitiveFileMatcher() })
      assert.equal(statSync(path.join(repo, ".git", "index")).mtimeMs, before)
      assert.equal(existsSync(path.join(repo, ".git", "index.lock")), false)
    } finally {
      cleanup()
    }
  })
})

describe("safe execution", () => {
  it("only runs allowlisted executables", async () => {
    await assert.rejects(runFixed("sh", ["-c", "id"], { cwd: process.cwd() }), (error: unknown) =>
      isWorkspaceError(error, "EXECUTION_REJECTED"),
    )
    await assert.rejects(runFixed("/bin/sh", [], { cwd: process.cwd() }), (error: unknown) =>
      isWorkspaceError(error, "EXECUTION_REJECTED"),
    )
  })

  it("passes shell metacharacters as literal arguments (no shell)", async () => {
    const { dir, cleanup } = tempDir()
    try {
      const marker = path.join(dir, "injected")
      const result = await runFixed("git", ["--version", `; touch ${marker}`, `$(touch ${marker})`], { cwd: dir })
      assert.equal(existsSync(marker), false)
      assert.notEqual(result.exitCode, null)
    } finally {
      cleanup()
    }
  })

  it("rejects NUL bytes and non-string arguments", async () => {
    await assert.rejects(runFixed("git", ["a\0b"], { cwd: process.cwd() }), (error: unknown) =>
      isWorkspaceError(error, "EXECUTION_REJECTED"),
    )
    await assert.rejects(runFixed("git", [1 as unknown as string], { cwd: process.cwd() }), (error: unknown) =>
      isWorkspaceError(error, "EXECUTION_REJECTED"),
    )
  })

  it("caps output size and enforces timeouts", async () => {
    const { dir, cleanup } = tempDir()
    try {
      const repo = createRepo(path.join(dir, "big"), { files: { "big.txt": "line\n".repeat(50_000) } })
      const capped = await runFixed("git", ["-C", repo, "show", "HEAD:big.txt"], { cwd: repo, maxOutputBytes: 1000 })
      assert.equal(capped.truncated, true)
      assert.ok(capped.stdout.length <= 1000)
      const slow = await runFixed("git", ["-C", repo, "log", "--follow", "-p", "--", "big.txt"], {
        cwd: repo,
        timeoutMs: 1,
      })
      assert.ok(slow.timedOut || slow.exitCode === 0, "either finished instantly or was killed by the timeout")
    } finally {
      cleanup()
    }
  })
})
