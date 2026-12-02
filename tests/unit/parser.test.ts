import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { parseArgs, tokenize } from "../../src/commands/parser.ts"
import { isWorkspaceError } from "../../src/utils/errors.ts"

describe("tokenize", () => {
  it("splits on whitespace and honors quotes", () => {
    assert.deepEqual(tokenize(`add "../my repo" --description 'Backend API' x`), [
      "add",
      "../my repo",
      "--description",
      "Backend API",
      "x",
    ])
  })
  it("keeps backslashes literal outside quotes (Windows paths)", () => {
    assert.deepEqual(tokenize("add C:\\Users\\dev\\repo"), ["add", "C:\\Users\\dev\\repo"])
  })
  it("supports escaped quotes inside double quotes and empty strings", () => {
    assert.deepEqual(tokenize(`a "say \\"hi\\"" ''`), ["a", 'say "hi"', ""])
  })
  it("treats shell metacharacters as plain text", () => {
    assert.deepEqual(tokenize("add ../x;rm -rf ~ $(whoami) `id` | cat"), [
      "add",
      "../x;rm",
      "-rf",
      "~",
      "$(whoami)",
      "`id`",
      "|",
      "cat",
    ])
  })
  it("rejects unterminated quotes and oversized input", () => {
    assert.throws(
      () => tokenize(`add "unterminated`),
      (error: unknown) => isWorkspaceError(error, "USAGE"),
    )
    assert.throws(
      () => tokenize("x".repeat(9000)),
      (error: unknown) => isWorkspaceError(error, "USAGE"),
    )
  })
})

describe("parseArgs", () => {
  it("parses string and boolean flags in both forms", () => {
    const args = parseArgs(["path", "--name=api", "--staged", "--description", "d"], {
      name: "string",
      description: "string",
      staged: "boolean",
    })
    assert.deepEqual(args.positionals, ["path"])
    assert.deepEqual(args.flags, { name: "api", staged: true, description: "d" })
  })
  it("rejects unknown, duplicated, valueless and prototype-named flags", () => {
    for (const tokens of [["--nope"], ["--name", "a", "--name", "b"], ["--name"], ["--__proto__"], ["--staged=yes"]]) {
      assert.throws(
        () => parseArgs(tokens, { name: "string", staged: "boolean" }),
        (error: unknown) => isWorkspaceError(error, "USAGE"),
      )
    }
  })
  it("treats everything after -- as positional", () => {
    assert.deepEqual(parseArgs(["--", "--name"], { name: "string" }).positionals, ["--name"])
  })
})
