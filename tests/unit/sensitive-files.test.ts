import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  DEFAULT_SENSITIVE_PATTERNS,
  SensitiveFileMatcher,
  validateSensitivePattern,
} from "../../src/security/sensitive-files.ts"

describe("SensitiveFileMatcher defaults", () => {
  const matcher = new SensitiveFileMatcher()
  const sensitive = [
    ".env",
    ".env.local",
    ".env.production",
    "config/.env",
    "app/prod.env",
    "C:\\proj\\.env",
    ".ENV",
    "keys/server.pem",
    "deploy/id_rsa",
    "id_ed25519.pub",
    "home/.ssh/config",
    ".ssh/known_hosts",
    ".aws/credentials",
    "nested/.aws/config",
    ".kube/config",
    ".docker/config.json",
    ".git-credentials",
    ".netrc",
    ".npmrc",
    ".pypirc",
    "secrets.yaml",
    "app.secret",
    "infra/terraform.tfstate",
    "prod.tfvars",
    ".htpasswd",
    ".pgpass",
    "service-account-prod.json",
    "gcp-credentials.json",
    "credentials.json",
    ".git/config",
    "vault.kdbx",
    ".vault-token",
  ]
  const ordinary = [
    "src/index.ts",
    "README.md",
    "environment.ts",
    "docs/env.md",
    "keyboard.ts",
    "package.json",
    ".gitignore",
    "tokens.css",
  ]

  for (const file of sensitive) it(`flags ${file}`, () => assert.equal(matcher.isSensitive(file), true))
  for (const file of ordinary) it(`does not flag ${file}`, () => assert.equal(matcher.isSensitive(file), false))
})

describe("SensitiveFileMatcher configuration", () => {
  it("adds extra patterns but always keeps defaults", () => {
    const matcher = new SensitiveFileMatcher(["*.sops.yaml", "private/"])
    assert.equal(matcher.isSensitive("deploy/values.sops.yaml"), true)
    assert.equal(matcher.isSensitive("private/notes.md"), true)
    assert.equal(matcher.isSensitive(".env"), true)
    for (const pattern of DEFAULT_SENSITIVE_PATTERNS) assert.ok(matcher.patterns.includes(pattern))
  })
  it("validates extra patterns", () => {
    for (const bad of ["", "a\nb", "../x", "**/secret", 5, "x".repeat(300)]) {
      assert.throws(() => validateSensitivePattern(bad))
    }
    assert.throws(() => new SensitiveFileMatcher(Array.from({ length: 201 }, (_, i) => `f${i}`)))
  })
  it("treats regex metacharacters in patterns literally", () => {
    const matcher = new SensitiveFileMatcher(["a+b(c).txt"])
    assert.equal(matcher.isSensitive("a+b(c).txt"), true)
    assert.equal(matcher.isSensitive("aab(c).txt"), false)
  })
})
