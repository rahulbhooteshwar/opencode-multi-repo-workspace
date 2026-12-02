import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { redactText, redactUrlCredentials } from "../../src/security/redact.ts"

describe("redaction", () => {
  it("removes credentials from remote URLs", () => {
    assert.equal(redactUrlCredentials("https://user:ghp_secret@github.com/a/b.git"), "https://***@github.com/a/b.git")
    assert.equal(redactUrlCredentials("https://token@gitlab.com/a/b.git"), "https://***@gitlab.com/a/b.git")
    assert.equal(
      redactUrlCredentials("https://host/a.git?access_token=abc&x=1"),
      "https://host/a.git?access_token=***&x=1",
    )
    assert.equal(redactUrlCredentials("git@github.com:acme/repo.git"), "git@github.com:acme/repo.git")
    assert.equal(redactUrlCredentials("https://github.com/a/b.git"), "https://github.com/a/b.git")
  })
  it("redacts token-like strings in free text", () => {
    const text = redactText(
      "fatal: could not read https://bob:pw@example.com/x ghp_0123456789abcdefghijklmnopqrstuv AKIAABCDEFGHIJKLMNOP",
    )
    assert.ok(!text.includes("pw@"))
    assert.ok(!text.includes("ghp_0123456789"))
    assert.ok(!text.includes("AKIAABCDEFGHIJKLMNOP"))
  })
})
