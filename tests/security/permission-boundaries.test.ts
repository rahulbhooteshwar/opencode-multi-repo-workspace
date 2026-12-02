/**
 * Registration must not authorize anything. These tests drive the real plugin
 * setup through a fake host that records every interaction with OpenCode's
 * permission system.
 */
import assert from "node:assert/strict"
import path from "node:path"
import { describe, it } from "node:test"

import type { PermissionEffect, PermissionEvaluationEvent } from "../../src/host.ts"
import { createSensitiveGuard } from "../../src/permissions/sensitive-guard.ts"
import { setupWorkspacePlugin } from "../../src/plugin.ts"
import { SensitiveFileMatcher } from "../../src/security/sensitive-files.ts"
import type { ResolvedRepository } from "../../src/workspace/registry.ts"
import { FakeHost, createRepo, tempDir, write } from "../helpers/fixtures.ts"

async function setup(): Promise<{ host: FakeHost; base: string; root: string; backend: string; cleanup: () => void }> {
  const { dir: base, cleanup } = tempDir()
  const root = path.join(base, "workspace")
  createRepo(root)
  const backend = createRepo(path.join(base, "backend"), {
    files: { "README.md": "# backend\n", "AGENTS.md": "Use Go.\n" },
  })
  write(path.join(backend, "README.md"), "# backend\nchanged\n")
  const host = new FakeHost(root, {}, root)
  await setupWorkspacePlugin(host)
  const added = await host.run("add ../backend")
  assert.match(added.text, /Registered repository "backend"/)
  return { host, base, root, backend, cleanup }
}

describe("registration does not authorize filesystem access", () => {
  it("adding a repository makes no permission decision itself (it can only ask OpenCode)", async () => {
    const env = await setup()
    try {
      assert.equal(env.host.assertions.length, 0, "registration must not assert on the agent's behalf")
      // The only permission interaction is a request that OpenCode resolves (see access-requests.test.ts).
      assert.deepEqual(
        [...new Set(env.host.requests.map((request) => request.action))],
        ["external_directory", "read", "edit"],
      )
      // The host interface offers no way to write permission rules; the plugin registers no allow rule anywhere.
      const surface = Object.keys(env.host as unknown as Record<string, unknown>)
      assert.ok(!surface.some((key) => /reply|permissions?Rules|setPermission/i.test(key)))
    } finally {
      env.cleanup()
    }
  })

  it("every repository-reading tool asks OpenCode first (external_directory + read)", async () => {
    const env = await setup()
    try {
      for (const [tool, input] of [
        ["repo_status", { name: "backend" }],
        ["repo_diff", { name: "backend" }],
        ["repo_info", { name: "backend" }],
        ["repo_instructions", { name: "backend" }],
      ] as const) {
        env.host.assertions.length = 0
        await env.host.callTool(tool, input)
        const actions = env.host.assertions.map((assertion) => assertion.action)
        assert.deepEqual(actions, ["external_directory", "read"], tool)
        assert.equal(env.host.assertions.at(0)?.resources[0], `${env.backend}/*`)
        assert.equal(env.host.assertions.at(0)?.source?.type, "tool")
        assert.equal(env.host.assertions.at(0)?.sessionID, "ses_test")
      }
    } finally {
      env.cleanup()
    }
  })

  it("a denied permission stops the tool before any repository data is read", async () => {
    const env = await setup()
    try {
      class Denied extends Error {}
      env.host.decide = () => {
        throw new Denied("denied by rule")
      }
      for (const [tool, input] of [
        ["repo_status", { name: "backend" }],
        ["repo_diff", { name: "backend" }],
        ["repo_info", { name: "backend" }],
        ["repo_instructions", { name: "backend" }],
      ] as const) {
        await assert.rejects(env.host.callTool(tool, input), Denied, `${tool} must propagate the rejection`)
      }
    } finally {
      env.cleanup()
    }
  })

  it("an ask decision is surfaced to OpenCode rather than answered by the plugin", async () => {
    const env = await setup()
    try {
      let pendingAsk: (() => void) | undefined
      env.host.decide = () =>
        new Promise<void>((resolve) => {
          pendingAsk = () => {
            resolve()
          }
        })
      const call = env.host.callTool("repo_status", { name: "backend" })
      await new Promise((resolve) => setTimeout(resolve, 50))
      assert.ok(pendingAsk, "the plugin waits for OpenCode/the user")
      env.host.decide = () => undefined
      pendingAsk()
      assert.match(await call, /Branch: main/)
    } finally {
      env.cleanup()
    }
  })

  it("internal repositories are checked with location-relative read resources (no external_directory)", async () => {
    const { dir: base, cleanup } = tempDir()
    try {
      const root = createRepo(path.join(base, "workspace"))
      createRepo(path.join(root, "packages", "lib"))
      const host = new FakeHost(root, {}, root)
      await setupWorkspacePlugin(host)
      await host.run("add packages/lib")
      await host.callTool("repo_status", { name: "lib" })
      assert.deepEqual(
        host.assertions.map((a) => [a.action, a.resources[0]]),
        [["read", "packages/lib"]],
      )
    } finally {
      cleanup()
    }
  })

  it("metadata-only tools do not read repository content", async () => {
    const env = await setup()
    try {
      const repos = await env.host.callTool("repos", {})
      assert.match(repos, /backend/)
      const forPath = await env.host.callTool("repo_for_path", { path: path.join(env.backend, "src", "new.go") })
      assert.match(forPath, /belongs to repository "backend"/)
      assert.equal(env.host.assertions.length, 0)
    } finally {
      env.cleanup()
    }
  })

  it("an attempt to bypass permissions through tool input is rejected", async () => {
    const env = await setup()
    try {
      const traversal = await env.host.callTool("repo_diff", { name: "backend", path: "../workspace/README.md" })
      assert.match(traversal, /escapes repository/)
      const absolute = await env.host.callTool("repo_diff", { name: "backend", path: "/etc/passwd" })
      assert.match(absolute, /escapes repository/)
      const unknown = await env.host.callTool("repo_status", { name: "../../etc" })
      assert.match(unknown, /No registered repository/)
      assert.equal(env.host.assertions.length, 0, "nothing was read, so nothing was asked")
    } finally {
      env.cleanup()
    }
  })
})

describe("sensitive-file guard is escalation-only", () => {
  const repo: ResolvedRepository = {
    name: "backend",
    description: undefined,
    configuredPath: "../backend",
    absolutePath: "/x/backend",
    canonicalPath: "/x/backend",
    availability: { status: "ok" },
    external: true,
    nestedIn: undefined,
  }
  const guard = createSensitiveGuard({
    location: { directory: "/x/ws", projectDirectory: "/x/ws" },
    matcher: new SensitiveFileMatcher(),
    repositories: () => Promise.resolve([repo]),
  })
  const event = (action: string, resource: string, effect: PermissionEffect): PermissionEvaluationEvent => ({
    sessionID: "s",
    action,
    resources: [resource],
    effect,
  })

  it("escalates allow -> ask for sensitive files inside registered repositories", async () => {
    for (const file of [
      "/x/backend/.env",
      "/x/backend/config/.env.production",
      "/x/backend/deploy/id_rsa",
      "../backend/.aws/credentials",
    ]) {
      const e = event("read", file, "allow")
      await guard(e)
      assert.equal(e.effect, "ask", file)
      assert.match(e.message ?? "", /sensitive/)
    }
    const edit = event("edit", "/x/backend/.env", "allow")
    await guard(edit)
    assert.equal(edit.effect, "ask")
  })

  it("never produces allow, and never weakens ask or deny", async () => {
    const effects: PermissionEffect[] = ["allow", "ask", "deny"]
    const actions = ["read", "edit", "external_directory", "shell", "glob", "grep", "webfetch", "*"]
    const resources = [
      "/x/backend/.env",
      "/x/backend/src/a.ts",
      "/elsewhere/.env",
      "*",
      "/x/backend/*",
      "relative.txt",
      "",
    ]
    const rank = { allow: 0, ask: 1, deny: 2 }
    for (const effect of effects)
      for (const action of actions)
        for (const resource of resources) {
          const e = event(action, resource, effect)
          await guard(e)
          assert.ok(rank[e.effect] >= rank[effect], `${action} ${resource}: ${effect} -> ${e.effect}`)
          if (effect !== "allow") assert.equal(e.effect, effect)
        }
  })

  it("leaves non-sensitive files and files outside registered repositories alone", async () => {
    for (const resource of ["/x/backend/src/main.go", "/x/ws/.env", "/tmp/.env"]) {
      const e = event("read", resource, "allow")
      await guard(e)
      assert.equal(e.effect, "allow", resource)
    }
  })

  it("is registered by default and can be disabled, but cannot be configured to allow", async () => {
    const { dir, cleanup } = tempDir()
    try {
      const enabled = new FakeHost(dir)
      await setupWorkspacePlugin(enabled)
      assert.equal(enabled.permissionHooks.length, 1)
      const disabled = new FakeHost(dir, { guardSensitiveFiles: false })
      await setupWorkspacePlugin(disabled)
      assert.equal(disabled.permissionHooks.length, 0)
      await assert.rejects(setupWorkspacePlugin(new FakeHost(dir, { autoApprove: true })), TypeError)
    } finally {
      cleanup()
    }
  })
})

describe("plugin surface", () => {
  it("registers exactly one command, read-only tools and the context hook; dispose removes them", async () => {
    const { dir, cleanup } = tempDir()
    try {
      const host = new FakeHost(dir)
      const dispose = await setupWorkspacePlugin(host)
      assert.deepEqual(
        host.commands.map((c) => c.name),
        ["repo"],
      )
      assert.deepEqual(host.tools.map((t) => t.name).sort(), [
        "repo_diff",
        "repo_for_path",
        "repo_info",
        "repo_instructions",
        "repo_status",
        "repos",
      ])
      assert.equal(host.contextHooks.length, 1)
      await dispose()
      assert.equal(host.disposed, 4)
    } finally {
      cleanup()
    }
  })
})
