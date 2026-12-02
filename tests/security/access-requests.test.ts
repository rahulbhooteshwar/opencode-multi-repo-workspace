/**
 * `/repo add` and `/repo access` may only *ask* OpenCode for the agent's access. The decision is OpenCode's (rules)
 * or the user's (prompt); the plugin never answers, stores, or widens anything itself.
 */
import assert from "node:assert/strict"
import path from "node:path"
import { describe, it } from "node:test"

import type { PermissionDecision } from "../../src/host.ts"
import { setupWorkspacePlugin } from "../../src/plugin.ts"
import { FakeHost, createRepo, tempDir } from "../helpers/fixtures.ts"

async function env(options: Record<string, unknown> = {}) {
  const { dir: base, cleanup } = tempDir()
  const root = createRepo(path.join(base, "workspace"))
  const backend = createRepo(path.join(base, "backend"))
  createRepo(path.join(root, "libs", "core"))
  const host = new FakeHost(root, options, root)
  await setupWorkspacePlugin(host)
  return { host, base, root, backend, cleanup }
}

const answerWith =
  (decision: PermissionDecision, granted = true) =>
  () => ({ granted, decision })

describe("access requests after /repo add", () => {
  it("asks OpenCode for external_directory, read and edit on the repository pattern, saving the same pattern", async () => {
    const e = await env()
    try {
      const message = await e.host.run("add ../backend")
      const pattern = `${e.backend}/*`
      assert.deepEqual(
        e.host.requests.map((r) => [r.action, r.resources, r.save]),
        [
          ["external_directory", [pattern], [pattern]],
          ["read", [pattern], [pattern]],
          ["edit", [pattern], [pattern]],
        ],
      )
      for (const request of e.host.requests) {
        assert.equal(request.sessionID, "ses_test")
        const meta: Readonly<Record<string, unknown>> = request.metadata ?? {}
        assert.equal(meta["plugin"], "multi-repo-workspace")
        assert.equal(meta["repository"], "backend")
      }
      assert.equal(e.host.assertions.length, 0, "nothing else was asserted")
      assert.match(message.text, /Registered repository "backend"/)
      assert.match(message.text, /already allowed by your OpenCode rules/)
      assert.match(message.text, /OpenCode allows external directories by default/)
    } finally {
      e.cleanup()
    }
  })

  it("uses location-relative patterns and skips external_directory for repositories inside the workspace", async () => {
    const e = await env()
    try {
      await e.host.run("add libs/core")
      assert.deepEqual(
        e.host.requests.map((r) => [r.action, r.resources[0]]),
        [
          ["read", "libs/core/*"],
          ["edit", "libs/core/*"],
        ],
      )
    } finally {
      e.cleanup()
    }
  })

  it("reports a remembered approval when the user chooses Always allow", async () => {
    const e = await env()
    try {
      e.host.answer = (input) => ({
        granted: true,
        decision: input.action === "external_directory" ? "always" : "rule",
      })
      const message = await e.host.run("add ../backend")
      assert.match(message.text, /Always allow — remembered by OpenCode for this project/)
    } finally {
      e.cleanup()
    }
  })

  it("explains that a one-time approval is not remembered", async () => {
    const e = await env()
    try {
      e.host.answer = answerWith("once")
      const message = await e.host.run("add ../backend")
      assert.match(message.text, /allowed once — not remembered/)
      assert.match(message.text, /run \/repo access backend and choose "Always allow"/)
    } finally {
      e.cleanup()
    }
  })

  it("stops at the first refusal and keeps the registration", async () => {
    for (const decision of ["reject", "deny"] as const) {
      const e = await env()
      try {
        e.host.answer = answerWith(decision, false)
        const message = await e.host.run("add ../backend")
        assert.equal(e.host.requests.length, 1, "no further requests after a refusal")
        assert.match(message.text, decision === "reject" ? /rejected by you/ : /blocked by your OpenCode rules/)
        assert.match(message.text, /stays registered, but the agent has no new access/)
        assert.match((await e.host.run("list")).text, /backend/)
      } finally {
        e.cleanup()
      }
    }
  })

  it("can be skipped per command (--no-access) or disabled by option", async () => {
    const e = await env()
    try {
      const message = await e.host.run("add ../backend --no-access")
      assert.equal(e.host.requests.length, 0)
      assert.match(message.text, /Run \/repo access backend/)
    } finally {
      e.cleanup()
    }
    const off = await env({ requestAccessOnAdd: false })
    try {
      await off.host.run("add ../backend")
      assert.equal(off.host.requests.length, 0)
    } finally {
      off.cleanup()
    }
  })

  it("/repo access re-requests access for a registered repository only", async () => {
    const e = await env()
    try {
      await e.host.run("add ../backend --no-access")
      e.host.answer = answerWith("always")
      const message = await e.host.run("access backend")
      assert.equal(e.host.requests.length, 3)
      assert.match(message.text, /remembered by OpenCode/)
      assert.match((await e.host.run("access nope")).text, /No registered repository named "nope"/)
      assert.match((await e.host.run("access")).text, /Usage: \/repo access <name>/)
      assert.equal(e.host.requests.length, 3)
    } finally {
      e.cleanup()
    }
  })

  it("never requests access for a path that failed validation", async () => {
    const e = await env()
    try {
      await e.host.run("add ../does-not-exist")
      await e.host.run("add ../workspace/libs")
      assert.equal(e.host.requests.length, 0)
    } finally {
      e.cleanup()
    }
  })
})
