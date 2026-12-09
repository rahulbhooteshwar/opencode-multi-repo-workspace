import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { buildAgentContext } from "../../src/workspace/context.ts"
import type { ResolvedRepository, WorkspaceState } from "../../src/workspace/registry.ts"

const state = (): WorkspaceState => ({
  root: "/ws",
  workspaceName: "demo",
  snapshot: {
    exists: true,
    location: "OpenCode plugin storage",
    config: { version: 1, workspace: "demo", repositories: [] },
  },
})

const repo = (name: string, overrides: Partial<ResolvedRepository> = {}): ResolvedRepository => ({
  name,
  description: undefined,
  configuredPath: `../${name}`,
  absolutePath: `/${name}`,
  canonicalPath: `/${name}`,
  availability: { status: "ok" },
  external: true,
  nestedIn: undefined,
  ...overrides,
})

describe("buildAgentContext", () => {
  it("lists repositories concisely with paths, descriptions and instruction files", () => {
    const text = buildAgentContext(state(), [
      {
        repo: repo("frontend", { description: "Web app" }),
        instructionFiles: [{ name: "AGENTS.md", path: "/frontend/AGENTS.md", kind: "file" }],
      },
      { repo: repo("backend", { availability: { status: "missing" } }), instructionFiles: [] },
    ])
    assert.ok(text)
    assert.match(text, /Workspace "demo"/)
    assert.match(text, /- frontend: \/frontend — Web app \[instructions: AGENTS.md\]/)
    assert.match(text, /- backend: \/backend \[UNAVAILABLE: missing/)
    assert.match(text, /grants no access/)
    assert.ok(text.length < 3000, "context must stay concise")
  })
  it("omits symlinked instruction files", () => {
    const text = buildAgentContext(state(), [
      { repo: repo("a"), instructionFiles: [{ name: "AGENTS.md", path: "/a/AGENTS.md", kind: "symlink" }] },
    ])
    assert.ok(text && !text.includes("instructions:"))
  })
  it("returns nothing for an empty trusted workspace", () => {
    assert.equal(buildAgentContext(state(), []), undefined)
  })
})
