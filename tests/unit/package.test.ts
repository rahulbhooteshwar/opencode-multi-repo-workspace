/**
 * Packaging guarantees required for `opencode plugin add github:...`:
 * OpenCode installs Git packages with an embedded npm that cannot run
 * "git dependency preparation". npm prepares a Git dependency whenever its
 * manifest has workspaces or any of these scripts, so none may exist.
 */
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { describe, it } from "node:test"

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  name: string
  type: string
  scripts: Record<string, string>
  exports: Record<string, { import: string; types: string }>
  dependencies?: Record<string, string>
  workspaces?: unknown
  files: string[]
}

describe("package manifest", () => {
  it("has no scripts that trigger npm git-dependency preparation", () => {
    for (const script of ["build", "prepare", "prepack", "preinstall", "install", "postinstall"]) {
      assert.equal(manifest.scripts[script], undefined, `"${script}" script breaks GitHub installation`)
    }
    assert.equal(manifest.workspaces, undefined)
  })

  it("exports a prebuilt ES module entry point that exists", () => {
    assert.equal(manifest.type, "module")
    const entry = manifest.exports["."]
    assert.ok(entry)
    assert.equal(entry.import, "./dist/index.js")
    assert.ok(existsSync(new URL(`../../${entry.import}`, import.meta.url)), "dist/index.js must be committed")
    assert.ok(manifest.files.includes("dist"))
  })

  it("has no runtime dependencies", () => {
    assert.deepEqual(manifest.dependencies ?? {}, {})
  })

  it("entry point default-exports a v2 plugin definition", async () => {
    const plugin = (await import("../../dist/index.js")) as { default: { id: string; setup: unknown } }
    assert.equal(plugin.default.id, "multi-repo-workspace")
    assert.equal(typeof plugin.default.setup, "function")
  })
})
