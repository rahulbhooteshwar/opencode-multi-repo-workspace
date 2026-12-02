import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { DEFAULT_OPTIONS, parseOptions } from "../../src/options.ts"

describe("parseOptions", () => {
  it("returns secure defaults", () => {
    assert.deepEqual(parseOptions(undefined), DEFAULT_OPTIONS)
    assert.deepEqual(parseOptions({}), DEFAULT_OPTIONS)
    assert.equal(DEFAULT_OPTIONS.guardSensitiveFiles, true)
    assert.equal(DEFAULT_OPTIONS.requestAccessOnAdd, true)
  })
  it("accepts valid values", () => {
    const options = parseOptions({
      sensitivePatterns: ["*.sops.yaml"],
      guardSensitiveFiles: false,
      diffMaxBytes: 2048,
      gitTimeoutMs: 5000,
    })
    assert.deepEqual(options.sensitivePatterns, ["*.sops.yaml"])
    assert.equal(options.guardSensitiveFiles, false)
  })
  it("rejects unknown keys and invalid values (fail closed)", () => {
    const invalid: Record<string, unknown>[] = [
      { unknown: true },
      { configPath: "/etc/passwd" },
      { sensitivePatterns: "*.pem" },
      { sensitivePatterns: [1] },
      { guardSensitiveFiles: "no" },
      { requestAccessOnAdd: "yes" },
      { diffMaxBytes: 1 },
      { diffMaxBytes: 1.5 },
      { gitTimeoutMs: 10_000_000 },
    ]
    for (const raw of invalid) assert.throws(() => parseOptions(raw), TypeError, JSON.stringify(raw))
  })
})
