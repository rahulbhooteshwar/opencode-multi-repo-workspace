import assert from "node:assert/strict"
import { mkdirSync, symlinkSync } from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"

import {
  assertSafePathInput,
  canonicalDirectory,
  canonicalize,
  expandHome,
  fileIdentity,
  isWithin,
  relativePosix,
  resolveUserPath,
  resolveWithinBoundary,
  sameIdentity,
  samePath,
  type PathPlatform,
} from "../../src/security/path-validator.ts"
import { isWorkspaceError } from "../../src/utils/errors.ts"
import { tempDir, write } from "../helpers/fixtures.ts"

const posix: PathPlatform = { caseInsensitive: false, path: path.posix }
const mac: PathPlatform = { caseInsensitive: true, path: path.posix }
const windows: PathPlatform = { caseInsensitive: true, path: path.win32 }

describe("assertSafePathInput", () => {
  it("accepts ordinary paths, including spaces and shell metacharacters", () => {
    for (const value of [
      "../backend",
      "/abs/path",
      "dir with spaces",
      "a;b&c|d$(e)`f`",
      "C:\\Users\\dev\\repo",
      "~/src",
    ]) {
      assert.doesNotThrow(() => {
        assertSafePathInput(value)
      })
    }
  })
  it("rejects empty, non-string, NUL, control characters and overly long input", () => {
    for (const value of [
      "",
      "   ",
      "a\0b",
      "line\nbreak",
      "tab\there",
      "esc\u001b[31m",
      "c1\u0085",
      "x".repeat(5000),
      42,
      null,
    ]) {
      assert.throws(
        () => {
          assertSafePathInput(value)
        },
        (error: unknown) => isWorkspaceError(error, "INVALID_PATH"),
        `expected rejection for ${JSON.stringify(value)}`,
      )
    }
  })
})

describe("isWithin (segment-aware containment)", () => {
  it("does not treat string prefixes as containment", () => {
    assert.equal(isWithin("/repo", "/repo-evil/file", posix), false)
    assert.equal(isWithin("/repo", "/repository", posix), false)
    assert.equal(isWithin("/repo", "/repo/file", posix), true)
    assert.equal(isWithin("/repo", "/repo", posix), true)
  })
  it("normalizes traversal before deciding", () => {
    assert.equal(isWithin("/repo", "/repo/../etc/passwd", posix), false)
    assert.equal(isWithin("/repo", "/repo/a/../b", posix), true)
  })
  it("handles directories whose names start with dots", () => {
    assert.equal(isWithin("/repo", "/repo/..hidden/file", posix), true)
  })
  it("rejects relative inputs", () => {
    assert.equal(isWithin("repo", "repo/file", posix), false)
  })
  it("honors case-insensitive platforms", () => {
    assert.equal(isWithin("/Users/Dev/Repo", "/users/dev/repo/src", mac), true)
    assert.equal(isWithin("/Users/Dev/Repo", "/users/dev/repo/src", posix), false)
    assert.equal(isWithin("C:\\Work\\Repo", "c:\\work\\repo\\src\\a.ts", windows), true)
    assert.equal(isWithin("C:\\Work\\Repo", "D:\\Work\\Repo\\a.ts", windows), false)
    assert.equal(isWithin("C:\\Work\\Repo", "C:\\Work\\Repo2", windows), false)
  })
})

describe("samePath / relativePosix / expandHome / resolveUserPath", () => {
  it("compares with platform case rules", () => {
    assert.equal(samePath("/a/B", "/a/b", mac), true)
    assert.equal(samePath("/a/B", "/a/b", posix), false)
    assert.equal(samePath("/a/b/", "/a/b", posix), true)
  })
  it("produces forward-slash relative paths", () => {
    assert.equal(relativePosix("C:\\ws", "C:\\other\\repo", windows), "../other/repo")
    assert.equal(relativePosix("/ws", "/ws", posix), ".")
  })
  it("expands only a leading tilde", () => {
    assert.equal(expandHome("~", "/home/u", posix), "/home/u")
    assert.equal(expandHome("~/x", "/home/u", posix), "/home/u/x")
    assert.equal(expandHome("a/~/x", "/home/u", posix), "a/~/x")
    assert.equal(expandHome("~other/x", "/home/u", posix), "~other/x")
  })
  it("resolves relative to the base and normalizes", () => {
    assert.equal(resolveUserPath("../backend", "/ws/main", posix), "/ws/backend")
    assert.equal(resolveUserPath("/abs/./x/../y", "/ws", posix), "/abs/y")
  })
})

describe("canonicalization (file system)", () => {
  it("resolves symlinks and reports typed errors", async () => {
    const { dir, cleanup } = tempDir()
    try {
      mkdirSync(path.join(dir, "real"))
      symlinkSync(path.join(dir, "real"), path.join(dir, "link"))
      assert.equal(await canonicalize(path.join(dir, "link")), path.join(dir, "real"))
      await assert.rejects(canonicalize(path.join(dir, "missing")), (error: unknown) =>
        isWorkspaceError(error, "PATH_NOT_FOUND"),
      )
      write(path.join(dir, "file.txt"), "x")
      await assert.rejects(canonicalDirectory(path.join(dir, "file.txt")), (error: unknown) =>
        isWorkspaceError(error, "PATH_NOT_DIRECTORY"),
      )
      symlinkSync(path.join(dir, "loop-a"), path.join(dir, "loop-b"))
      symlinkSync(path.join(dir, "loop-b"), path.join(dir, "loop-a"))
      await assert.rejects(canonicalize(path.join(dir, "loop-a")), (error: unknown) =>
        isWorkspaceError(error, "SYMLINK_REJECTED"),
      )
    } finally {
      cleanup()
    }
  })

  it("identifies the same directory through different spellings", async () => {
    const { dir, cleanup } = tempDir()
    try {
      mkdirSync(path.join(dir, "repo"))
      symlinkSync(path.join(dir, "repo"), path.join(dir, "alias"))
      const a = await fileIdentity(path.join(dir, "repo"))
      const b = await fileIdentity(path.join(dir, "alias"))
      assert.ok(sameIdentity(a, b))
      assert.equal(sameIdentity(a, undefined), false)
    } finally {
      cleanup()
    }
  })

  it("resolveWithinBoundary rejects traversal and symlink escapes", async () => {
    const { dir, cleanup } = tempDir()
    try {
      const root = path.join(dir, "repo")
      mkdirSync(root)
      write(path.join(root, "ok.txt"), "x")
      write(path.join(dir, "outside.txt"), "secret")
      symlinkSync(path.join(dir, "outside.txt"), path.join(root, "escape"))
      assert.equal(await resolveWithinBoundary(root, "ok.txt"), path.join(root, "ok.txt"))
      await assert.rejects(resolveWithinBoundary(root, "../outside.txt"), (error: unknown) =>
        isWorkspaceError(error, "PATH_OUTSIDE_BOUNDARY"),
      )
      await assert.rejects(resolveWithinBoundary(root, path.join(dir, "outside.txt")), (error: unknown) =>
        isWorkspaceError(error, "PATH_OUTSIDE_BOUNDARY"),
      )
      await assert.rejects(resolveWithinBoundary(root, "escape"), (error: unknown) =>
        isWorkspaceError(error, "SYMLINK_REJECTED"),
      )
    } finally {
      cleanup()
    }
  })
})
