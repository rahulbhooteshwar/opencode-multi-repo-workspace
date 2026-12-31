/** `/repo list` as a card on OpenCode versions with session forms, and the text fallback. */
import assert from "node:assert/strict"
import { rmSync } from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"
import { setImmediate as tick, setTimeout as sleep } from "node:timers/promises"

import type { SelectionCard } from "../../src/host.ts"
import { setupWorkspacePlugin } from "../../src/plugin.ts"
import { FakeHost, createRepo, git, tempDir, write } from "../helpers/fixtures.ts"

async function env(answer: (card: SelectionCard) => string | undefined) {
  const { dir: base, cleanup } = tempDir()
  const root = path.join(base, "calendar")
  createRepo(root)
  const dashboard = createRepo(path.join(base, "dashboard"))
  git(dashboard, "remote", "add", "origin", "https://user:secret@github.com/acme/dashboard.git")
  write(path.join(dashboard, "new.txt"), "x\n")
  createRepo(path.join(base, "gone"))
  const host = new FakeHost(root, {}, root)
  host.enableCards(answer)
  await setupWorkspacePlugin(host)
  return { base, host, cleanup }
}

async function list(host: FakeHost): Promise<void> {
  const command = host.commands[0]
  assert.ok(command)
  await command.execute({ sessionID: "ses_test", text: "list" })
}

describe("/repo list card", () => {
  it("shows every repository with its details and posts nothing when closed", async () => {
    const e = await env(() => undefined)
    try {
      const added = await e.host.run("add ../dashboard --description 'Web UI'")
      assert.match(added.text, /Run \/repo list/)
      assert.ok(!added.text.includes("│"))
      await e.host.run("add ../gone")
      rmSync(path.join(e.base, "gone"), { recursive: true })
      const before = e.host.messages.length
      await list(e.host)
      await tick()
      assert.equal(e.host.messages.length, before)
      const [card] = e.host.cards
      assert.ok(card)
      assert.match(card.hint, /Project "calendar" with 2 added repositories/)
      assert.equal(card.options[0]?.label, "calendar (project root)")
      assert.equal(card.options[1]?.label, "dashboard")
      assert.match(card.options[1].description, /^main, uncommitted changes · .*dashboard · acme\/dashboard · Web UI$/)
      assert.match(card.options[2]?.description ?? "", /missing/)
      assert.ok(!JSON.stringify(card.options).includes("secret"))
    } finally {
      e.cleanup()
    }
  })

  for (const [index, name] of [
    [0, "calendar"],
    [1, "dashboard"],
  ] as const) {
    it(`posts the status of the picked repository (${name})`, async () => {
      const e = await env((card) => card.options[index]?.value)
      try {
        await e.host.run("add ../dashboard")
        const before = e.host.messages.length
        await list(e.host)
        for (let i = 0; i < 100 && e.host.messages.length === before; i++) await sleep(20)
        const status = e.host.messages.at(-1)
        assert.equal(status?.description, "/repo status")
        assert.match(status.text, new RegExp(`^${name}\\n {2}Path: `))
        assert.match(status.text, /Branch: main/)
      } finally {
        e.cleanup()
      }
    })
  }

  it("falls back to the text table when the card can't be shown", async () => {
    const e = await env(() => undefined)
    try {
      e.host.showCard = () => Promise.reject(new Error("no forms"))
      await e.host.run("add ../dashboard")
      assert.match((await e.host.run("list")).text, /^dashboard +│ main \*/m)
      assert.ok(e.host.logs.some((line) => line.includes("no forms")))
    } finally {
      e.cleanup()
    }
  })

  it("answers in text when nothing is registered", async () => {
    const e = await env(() => undefined)
    try {
      assert.match((await e.host.run("list")).text, /No repositories registered/)
      assert.equal(e.host.cards.length, 0)
    } finally {
      e.cleanup()
    }
  })
})
