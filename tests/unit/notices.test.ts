import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { MAX_NOTICES, NOTICE_WIDTH, toNotices, wrapLine } from "../../src/notices.ts"
import { shortRemote } from "../../src/reports.ts"
import { abbreviateHome } from "../../src/security/path-validator.ts"
import { formatTable, shorten } from "../../src/utils/table.ts"

describe("toNotices", () => {
  it("makes one single-line notice per line, headed by the command", () => {
    assert.deepEqual(toNotices("/repo list", "first\n\n  second\n"), ["/repo list: first", "  second"])
    assert.deepEqual(toNotices("/repo list", ""), ["/repo list"])
  })

  it("wraps long lines without losing words", () => {
    const words = Array.from({ length: 60 }, (_, index) => `word${index}`).join(" ")
    const notices = toNotices("/repo add (error)", `Error: ${words}`)
    assert.ok(notices.length > 1)
    for (const notice of notices) assert.ok(notice.length <= NOTICE_WIDTH && !notice.includes("\n"))
    assert.equal(notices.map((notice) => notice.trim()).join(" "), `/repo add (error): Error: ${words}`)
  })

  it("splits words longer than a line and always terminates", () => {
    const long = `  ${"x".repeat(350)}`
    assert.equal(
      wrapLine(long)
        .map((line) => line.trim())
        .join(""),
      long.trim(),
    )
    assert.ok(wrapLine(" ".repeat(400) + "x").length > 0)
  })

  it("keeps patches verbatim and puts overflow into the last notice", () => {
    const patch = `+${"y ".repeat(90)}`
    assert.ok(toNotices("/repo diff", `a\n\`\`\`diff\n${patch}\n\`\`\``).includes(patch))
    const lines = Array.from({ length: 100 }, (_, index) => `line ${index}`)
    const notices = toNotices("/repo diff", lines.join("\n"))
    assert.equal(notices.length, MAX_NOTICES)
    assert.match(notices.at(-1) ?? "", /^… 61 more lines/)
    for (const line of lines) assert.ok(notices.join("\n").includes(line))
  })
})

describe("formatTable", () => {
  const header = ["Repository", "Branch", "Local folder", "Git remote"]

  it("aligns columns", () => {
    const table = formatTable(header, [["api", "main", "~/dev/api", "acme/api"]], 100)
    assert.deepEqual(table, [
      "Repository │ Branch │ Local folder │ Git remote",
      "api        │ main   │ ~/dev/api    │ acme/api",
    ])
  })

  it("drops the last column, then shortens cells, to fit the width", () => {
    const rows = [["dashboard", "main", `~/dev/${"a".repeat(40)}/dashboard`, `acme/${"b".repeat(40)}`]]
    const dropped = formatTable(header, rows, 100)
    assert.ok(!dropped.join("\n").includes("Git remote"))
    assert.ok(dropped[1]?.includes(rows[0]?.[2] ?? "?"))
    const shortened = formatTable(header, rows, 60)
    assert.ok(shortened.every((line) => line.length <= 60))
    assert.match(shortened[1] ?? "", /…a*\/dashboard$/)
    assert.equal(shorten("abcdefghij", 7), "ab…ghij")
  })
})

describe("display helpers", () => {
  it("shortens remote URLs to owner/repo", () => {
    for (const url of [
      "git@github.com:acme/api.git",
      "https://github.com/acme/api.git",
      "https://github.com/acme/api/",
      "ssh://git@github.com:22/acme/api.git",
    ])
      assert.equal(shortRemote(url), "acme/api", url)
  })

  it("abbreviates the home directory", () => {
    assert.equal(abbreviateHome("/home/me/dev/api", "/home/me"), "~/dev/api")
    assert.equal(abbreviateHome("/home/me", "/home/me"), "~")
    assert.equal(abbreviateHome("/home/meg/api", "/home/me"), "/home/meg/api")
  })
})
