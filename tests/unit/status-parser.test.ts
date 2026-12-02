import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { formatSummary, parseNumstat, parsePorcelainV2 } from "../../src/git/status-parser.ts"

const z = (...records: string[]) => records.join("\0") + "\0"

describe("parsePorcelainV2", () => {
  it("parses branch headers, all entry kinds and paths with spaces", () => {
    const output = z(
      "# branch.oid 1234567890abcdef1234567890abcdef12345678",
      "# branch.head feature/login",
      "# branch.upstream origin/feature/login",
      "# branch.ab +2 -1",
      "# stash 3",
      "1 .M N... 100644 100644 100644 aaaaaaa bbbbbbb src/file with spaces.ts",
      "1 A. N... 000000 100644 100644 0000000 ccccccc new.ts",
      "1 MD N... 100644 100644 000000 aaaaaaa bbbbbbb both.ts",
      "2 R. N... 100644 100644 100644 aaaaaaa aaaaaaa R100 renamed name.ts",
      "old name.ts",
      "u UU N... 100644 100644 100644 100644 a b c conflict.ts",
      "? untracked $(rm -rf).txt",
      "! ignored.log",
    )
    const parsed = parsePorcelainV2(output)
    assert.equal(parsed.branch.head, "feature/login")
    assert.equal(parsed.branch.upstream, "origin/feature/login")
    assert.equal(parsed.branch.ahead, 2)
    assert.equal(parsed.branch.behind, 1)
    assert.equal(parsed.stash, 3)
    assert.equal(parsed.branch.detached, false)
    assert.deepEqual(
      parsed.entries.map((entry) => [entry.kind, entry.path, entry.originalPath]),
      [
        ["changed", "src/file with spaces.ts", undefined],
        ["changed", "new.ts", undefined],
        ["changed", "both.ts", undefined],
        ["renamed", "renamed name.ts", "old name.ts"],
        ["unmerged", "conflict.ts", undefined],
        ["untracked", "untracked $(rm -rf).txt", undefined],
        ["ignored", "ignored.log", undefined],
      ],
    )
    assert.deepEqual(parsed.summary, {
      staged: 3,
      modified: 1,
      deleted: 1,
      untracked: 1,
      conflicted: 1,
      renamed: 1,
      added: 1,
      clean: false,
    })
    assert.equal(formatSummary(parsed.summary), "3 staged, 1 modified, 1 deleted, 1 untracked, 1 conflicted")
  })

  it("handles unborn, detached and clean repositories", () => {
    const unborn = parsePorcelainV2(z("# branch.oid (initial)", "# branch.head main"))
    assert.equal(unborn.branch.unborn, true)
    assert.equal(unborn.branch.oid, undefined)
    assert.equal(formatSummary(unborn.summary), "clean")
    const detached = parsePorcelainV2(z("# branch.oid abcdef0", "# branch.head (detached)"))
    assert.equal(detached.branch.detached, true)
    assert.equal(detached.branch.head, undefined)
  })

  it("ignores unknown and malformed records", () => {
    const parsed = parsePorcelainV2(z("# branch.head main", "X weird", "1 short"))
    assert.equal(parsed.entries.length, 0)
  })

  it("keeps newline characters in file names intact (-z output)", () => {
    const parsed = parsePorcelainV2(z("? line\nbreak.txt"))
    assert.equal(parsed.entries[0]?.path, "line\nbreak.txt")
  })
})

describe("parseNumstat", () => {
  it("parses regular, binary and renamed entries", () => {
    const output = "3\t1\tsrc/a b.ts\0-\t-\timage.png\0" + "2\t0\t\0old.ts\0new.ts\0"
    assert.deepEqual(parseNumstat(output), [
      { path: "src/a b.ts", added: 3, deleted: 1 },
      { path: "image.png", added: undefined, deleted: undefined },
      { path: "new.ts", originalPath: "old.ts", added: 2, deleted: 0 },
    ])
  })
})
