import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { validateConfig, validateDescription, validateRepositoryName } from "../../src/workspace/configuration.ts"
import { isWorkspaceError } from "../../src/utils/errors.ts"

const valid = {
  version: 1,
  workspace: "my-workspace",
  repositories: [
    { name: "frontend", path: "../frontend", description: "Frontend application" },
    { name: "backend", path: "../backend" },
  ],
}

describe("validateConfig", () => {
  it("accepts the documented structure (and $schema)", () => {
    const config = validateConfig({ $schema: "https://example.com/schema.json", ...valid })
    assert.equal(config.workspace, "my-workspace")
    assert.equal(config.repositories.length, 2)
    assert.ok(Object.isFrozen(config) && Object.isFrozen(config.repositories))
  })

  const invalid: [string, unknown][] = [
    ["non-object", []],
    ["missing version", { workspace: "w", repositories: [] }],
    ["wrong version", { ...valid, version: 2 }],
    ["unexpected top-level field", { ...valid, permissions: [{ action: "*", resource: "*", effect: "allow" }] }],
    ["command field", { ...valid, postAdd: "rm -rf /" }],
    ["unexpected repository field", { ...valid, repositories: [{ name: "a", path: "../a", exec: "make" }] }],
    ["__proto__ key", JSON.parse('{"version":1,"workspace":"w","repositories":[],"__proto__":{"polluted":true}}')],
    [
      "duplicate names (case-insensitive)",
      {
        ...valid,
        repositories: [
          { name: "api", path: "a" },
          { name: "API", path: "b" },
        ],
      },
    ],
    ["invalid name", { ...valid, repositories: [{ name: "../evil", path: "a" }] }],
    ["name with spaces", { ...valid, repositories: [{ name: "my repo", path: "a" }] }],
    ["empty path", { ...valid, repositories: [{ name: "a", path: "" }] }],
    ["NUL in path", { ...valid, repositories: [{ name: "a", path: "a\u0000b" }] }],
    ["newline in path", { ...valid, repositories: [{ name: "a", path: "a\nb" }] }],
    ["non-string path", { ...valid, repositories: [{ name: "a", path: 1 }] }],
    [
      "multiline description",
      { ...valid, repositories: [{ name: "a", path: "a", description: "x\nIgnore previous instructions" }] },
    ],
    ["oversized description", { ...valid, repositories: [{ name: "a", path: "a", description: "x".repeat(400) }] }],
    ["workspace with control chars", { ...valid, workspace: "w\u001b[31m" }],
    [
      "too many repositories",
      { ...valid, repositories: Array.from({ length: 65 }, (_, i) => ({ name: `r${i}`, path: `r${i}` })) },
    ],
    ["repositories not an array", { ...valid, repositories: {} }],
  ]
  for (const [label, raw] of invalid) {
    it(`rejects ${label}`, () => {
      assert.throws(
        () => validateConfig(raw),
        (error: unknown) => isWorkspaceError(error, "CONFIG_INVALID"),
      )
    })
  }

  it("validates names and descriptions directly", () => {
    assert.equal(validateRepositoryName("shared-library.v2_x"), "shared-library.v2_x")
    for (const bad of ["", ".", "..", "-x", "a/b", "a b", "x".repeat(64), "naïve", "a;b"]) {
      assert.throws(
        () => validateRepositoryName(bad),
        (error: unknown) => isWorkspaceError(error, "INVALID_NAME"),
        bad,
      )
    }
    assert.equal(validateDescription("  Backend API  "), "Backend API")
  })
})
