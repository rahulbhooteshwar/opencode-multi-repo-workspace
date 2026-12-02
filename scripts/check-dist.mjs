// Verifies that the committed dist/ matches a fresh build of src/.
// OpenCode installs Git plugins without running build scripts, so dist/ must be committed and current.
import { execFileSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const fresh = mkdtempSync(path.join(os.tmpdir(), "mrw-dist-"))

function files(dir, prefix = "") {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? files(full, `${prefix}${name}/`) : [`${prefix}${name}`]
  })
}

try {
  const tsc = path.join(root, "node_modules", "typescript", "bin", "tsc")
  execFileSync(process.execPath, [tsc, "-p", path.join(root, "tsconfig.build.json"), "--outDir", fresh], {
    stdio: "inherit",
  })
  const expected = files(fresh).sort()
  const actual = files(path.join(root, "dist")).sort()
  const problems = []
  for (const file of expected) {
    if (!actual.includes(file)) problems.push(`missing: dist/${file}`)
    else if (!readFileSync(path.join(fresh, file)).equals(readFileSync(path.join(root, "dist", file))))
      problems.push(`stale: dist/${file}`)
  }
  for (const file of actual) if (!expected.includes(file)) problems.push(`unexpected: dist/${file}`)
  if (problems.length > 0) {
    console.error(`dist/ is out of date. Run \`npm run build\` and commit the result.\n${problems.join("\n")}`)
    process.exitCode = 1
  } else {
    console.log(`dist/ is up to date (${expected.length} files).`)
  }
} finally {
  rmSync(fresh, { recursive: true, force: true })
}
