#!/usr/bin/env node
/**
 * End-to-end verification against a real OpenCode v2 binary.
 *
 *   OPENCODE_BIN=/path/to/opencode npm run test:e2e
 *   OPENCODE_BIN=... node scripts/e2e-opencode.mjs --install github:owner/repo#branch
 *
 * Everything runs in a throwaway HOME (no access to your real OpenCode config,
 * credentials, or repositories) against a local mock model server. Without
 * `--install`, the plugin is loaded from this checkout (built `dist/`); with
 * `--install <spec>`, it is installed through `opencode plugin add <spec>`
 * exactly as a user would.
 *
 * Verified:
 *  1. OpenCode loads the plugin and exposes the `/repo` command.
 *  2. `/repo add|list|status|info|diff` work against three real repositories.
 *  3. The agent's system prompt contains the workspace context and the
 *     `workspace_*` tools are offered to the model.
 *  4. With an `external_directory: ask` rule, the plugin's own tool raises an
 *     OpenCode permission prompt, and a built-in `read` of a registered
 *     repository STILL raises its own prompt (registration grants nothing);
 *     rejecting it blocks the read.
 */
import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const args = process.argv.slice(2)
const installIndex = args.indexOf("--install")
const installSpec = installIndex === -1 ? undefined : args[installIndex + 1]
const keep = args.includes("--keep")

function fail(message) {
  console.error(`✖ ${message}`)
  process.exitCode = 1
  throw new Error(message)
}
function ok(message) {
  console.log(`✔ ${message}`)
}
function check(condition, message, detail) {
  if (!condition) fail(`${message}${detail ? `\n${detail}` : ""}`)
  ok(message)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function findBinary() {
  const candidates = [process.env.OPENCODE_BIN, "opencode", "opencode2"].filter(Boolean)
  for (const candidate of candidates) {
    try {
      const version = execFileSync(candidate, ["--version"], { encoding: "utf8" }).trim()
      if (/^(opencode )?v?2\./.test(version)) return { bin: candidate, version }
    } catch {
      // try next
    }
  }
  console.error(
    "OpenCode v2 binary not found. Set OPENCODE_BIN, e.g.:\n" +
      "  npm pack @opencode/cli-linux-x64 && tar xzf opencode-cli-linux-x64-*.tgz && OPENCODE_BIN=$PWD/package/bin/opencode npm run test:e2e",
  )
  process.exit(2)
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
    server.on("error", reject)
  })
}

/**
 * OpenAI-compatible streaming mock. `scripts` maps a substring of the session's first user prompt to the tool calls and
 * texts to replay for that session, so separate sessions stay independent.
 */
function startMockModel(port, scripts) {
  const requests = []
  const steps = new Map()
  const server = http.createServer((req, res) => {
    let body = ""
    req.on("data", (chunk) => (body += chunk))
    req.on("end", () => {
      if (!req.url.endsWith("/chat/completions")) {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(JSON.stringify({ data: [{ id: "mock" }] }))
        return
      }
      const request = JSON.parse(body)
      requests.push(request)
      // Auxiliary requests without tools (e.g. title generation) do not consume a script.
      const agentLoop = Array.isArray(request.tools) && request.tools.length > 0
      const prompt = JSON.stringify(request.messages.filter((message) => message.role === "user"))
      const key = Object.keys(scripts).find((candidate) => prompt.includes(candidate))
      const step = key === undefined ? 0 : (steps.get(key) ?? 0)
      if (agentLoop && key !== undefined) steps.set(key, step + 1)
      const next = agentLoop && key !== undefined ? (scripts[key][step] ?? { text: "done" }) : { text: "E2E session" }
      res.writeHead(200, { "content-type": "text/event-stream" })
      const base = { id: `c${step}`, object: "chat.completion.chunk", created: 1, model: "mock" }
      const send = (payload) => res.write(`data: ${JSON.stringify({ ...base, ...payload })}\n\n`)
      if (next.tool) {
        send({
          choices: [
            {
              index: 0,
              delta: {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: `call_${step}`,
                    type: "function",
                    function: { name: next.tool, arguments: JSON.stringify(next.args ?? {}) },
                  },
                ],
              },
            },
          ],
        })
        send({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] })
      } else {
        send({ choices: [{ index: 0, delta: { role: "assistant", content: next.text } }] })
        send({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })
      }
      send({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
      res.end("data: [DONE]\n\n")
    })
  })
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, requests })))
}

function gitIn(cwd, ...gitArgs) {
  execFileSync("git", gitArgs, {
    cwd,
    stdio: "ignore",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "E2E",
      GIT_AUTHOR_EMAIL: "e2e@example.com",
      GIT_COMMITTER_NAME: "E2E",
      GIT_COMMITTER_EMAIL: "e2e@example.com",
    },
  })
}

async function main() {
  const { bin, version } = findBinary()
  ok(`using ${version} (${bin})`)
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mrw-e2e-")))
  const home = path.join(base, "home")
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    MOCK_API_KEY: "mock",
  }
  let serverProcess
  let mock
  try {
    // Repositories
    for (const name of ["frontend", "backend", "shared-library"]) {
      const dir = path.join(base, name)
      mkdirSync(dir)
      gitIn(dir, "init", "-q", "-b", "main")
      writeFileSync(path.join(dir, "README.md"), `# ${name}\n`)
      gitIn(dir, "add", "-A")
      gitIn(dir, "commit", "-q", "-m", `init ${name}`)
    }
    gitIn(path.join(base, "frontend"), "checkout", "-q", "-b", "feature/login")
    writeFileSync(path.join(base, "frontend", "AGENTS.md"), "Use React.\n")
    gitIn(path.join(base, "frontend"), "add", "AGENTS.md")
    gitIn(path.join(base, "frontend"), "commit", "-q", "-m", "agent instructions")
    gitIn(path.join(base, "backend"), "checkout", "-q", "-b", "develop")
    writeFileSync(path.join(base, "backend", "README.md"), "# backend\nchanged\n")
    writeFileSync(path.join(base, "backend", ".env"), "TOKEN=e2e-secret\n")

    // OpenCode configuration (isolated)
    const modelPort = await freePort()
    const serverPort = await freePort()
    mkdirSync(path.join(home, ".config", "opencode"), { recursive: true })
    writeFileSync(
      path.join(home, ".config", "opencode", "opencode.jsonc"),
      JSON.stringify({
        $schema: "https://opencode.ai/config.json",
        model: "mock/mock",
        providers: {
          mock: {
            name: "Mock",
            env: ["MOCK_API_KEY"],
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL: `http://127.0.0.1:${modelPort}/v1` },
            models: { mock: { name: "Mock" } },
          },
        },
      }),
    )
    const workspace = path.join(base, "workspace")
    mkdirSync(path.join(workspace, ".opencode"), { recursive: true })
    writeFileSync(
      path.join(workspace, ".opencode", "opencode.jsonc"),
      JSON.stringify({
        $schema: "https://opencode.ai/config.json",
        ...(installSpec ? {} : { plugins: [repoRoot] }),
        permissions: [{ action: "external_directory", resource: "*", effect: "ask" }],
      }),
    )

    if (installSpec) {
      const output = execFileSync(bin, ["plugin", "add", installSpec], {
        cwd: workspace,
        env,
        encoding: "utf8",
        timeout: 300_000,
      })
      check(/installed/i.test(output), `opencode plugin add ${installSpec}`, output)
      const configDir = path.join(home, ".config", "opencode")
      const globalConfig = ["opencode.jsonc", "opencode.json"]
        .map((name) => {
          try {
            return readFileSync(path.join(configDir, name), "utf8")
          } catch {
            return ""
          }
        })
        .join("\n")
      check(globalConfig.includes(installSpec), "the plugin was added to the global OpenCode configuration")
    }

    mock = await startMockModel(modelPort, {
      "inspect the backend": [
        { tool: "workspace_repos", args: {} },
        { tool: "workspace_repo_status", args: { name: "backend" } },
        { tool: "read", args: { path: path.join(base, "frontend", "README.md") } },
        { tool: "read", args: { path: path.join(base, "backend", "README.md") } },
        { text: "finished" },
      ],
      // Second session: the remembered approval must still apply.
      "read the frontend guidelines": [
        { tool: "read", args: { path: path.join(base, "frontend", "AGENTS.md") } },
        { text: "finished again" },
      ],
    })

    let logs = ""
    let password
    const startServer = async () => {
      logs = ""
      password = undefined
      serverProcess = spawn(bin, ["serve", "--port", String(serverPort), "--hostname", "127.0.0.1", "--print-logs"], {
        cwd: workspace,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      })
      serverProcess.stdout.on("data", (chunk) => (logs += chunk))
      serverProcess.stderr.on("data", (chunk) => (logs += chunk))
      for (let i = 0; i < 120 && !password; i++) {
        password = /server password (\S+)/.exec(logs)?.[1]
        if (!password) await sleep(250)
      }
      if (!password) fail(`server did not start:\n${logs.slice(-2000)}`)
    }
    await startServer()

    const api = async (method, route, body) => {
      const url = new URL(`http://127.0.0.1:${serverPort}/api${route}`)
      url.searchParams.set("directory", workspace)
      const response = await fetch(url, {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
          "content-type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      const text = await response.text()
      if (!response.ok) fail(`${method} ${route} -> ${response.status}: ${text}`)
      return text ? JSON.parse(text) : undefined
    }
    const until = async (label, fn, timeoutMs = 60_000) => {
      const deadline = Date.now() + timeoutMs
      for (;;) {
        const value = await fn()
        if (value) return value
        if (Date.now() > deadline) fail(`timed out waiting for ${label}\n--- server log tail ---\n${logs.slice(-3000)}`)
        await sleep(300)
      }
    }

    // 1. Plugin loaded and command registered.
    await until("the /repo command", async () =>
      (await api("GET", "/command")).data.some((command) => command.name === "repo"),
    )
    ok("OpenCode loaded the plugin and registered /repo")
    const loadLine = logs
      .split("\n")
      .find((line) => line.includes('msg="loading plugin"') && line.includes("multi-repo"))
    if (installSpec) {
      check(
        loadLine?.includes("node_modules/opencode-multi-repo-workspace/dist/index.js") === true,
        "the installed GitHub package (not a local checkout) was loaded",
        loadLine,
      )
    } else {
      check(loadLine?.includes(`${repoRoot}/dist/index.js`) === true, "the local checkout's dist/ was loaded", loadLine)
    }

    // 2. Commands.
    const session = (await api("POST", "/session", {})).data.id
    const command = async (text, onPermission) => {
      const before = (await api("GET", `/session/${session}/inbox`)).data.length
      const posted = api("POST", `/session/${session}/command`, { name: "repo", text })
      if (onPermission) await onPermission()
      await posted
      // One notice per line; all of them are posted before the command settles.
      const notices = await until(`output of /repo ${text}`, async () => {
        const items = (await api("GET", `/session/${session}/inbox`)).data
        if (items.length === before) return undefined
        await sleep(300)
        const settled = (await api("GET", `/session/${session}/inbox`)).data
        return settled.length === items.length ? settled.slice(before) : undefined
      })
      return {
        text: notices.map((notice) => notice.payload.text).join("\n"),
        descriptions: notices.map((notice) => notice.payload.description),
      }
    }
    // frontend: /repo add asks OpenCode for access; answer "Always allow" in OpenCode's own prompt.
    let addAsk
    const addFrontend = await command("add ../frontend", async () => {
      addAsk = await until("the access prompt after /repo add", async () =>
        (await api("GET", `/session/${session}/permission`)).data.find(
          (request) => request.action === "external_directory" && request.metadata?.plugin === "multi-repo-workspace",
        ),
      )
      await api("POST", `/session/${session}/permission/${addAsk.id}/reply`, { decision: "always" })
    })
    check(
      addAsk.resources[0] === `${path.join(base, "frontend")}/*` && addAsk.save?.[0] === addAsk.resources[0],
      "/repo add ../frontend raised OpenCode's external_directory prompt for <repo>/*",
      JSON.stringify(addAsk),
    )
    check(
      addFrontend.text.includes('Registered repository "frontend"') &&
        addFrontend.text.includes("Always allow — remembered by OpenCode for this project"),
      "/repo add reports that OpenCode remembered the approval",
      addFrontend.text,
    )
    // backend and shared-library: registered without requesting access.
    for (const name of ["backend", "shared-library"]) {
      const out = await command(`add ../${name} --no-access`)
      check(out.text.includes(`Registered repository "${name}"`), `/repo add ../${name} --no-access`, out.text)
    }
    // OpenCode 2.5+ has session forms: `/repo list` is a card there, and a text table on older versions.
    const pendingCard = async (id) => {
      const response = await api("GET", `/session/${id}/form`)
      return (response?.data ?? []).find((form) => form.metadata?.source === "multi-repo-workspace")
    }
    const hasForms = !/\bv?2\.[0-4]\./.test(version)
    if (hasForms) await api("POST", `/session/${session}/command`, { name: "repo", text: "list" })
    const card = hasForms ? await until("the /repo list card", () => pendingCard(session)) : undefined
    if (card) {
      const options = card.fields[0].options
      check(
        options[0].label === "workspace (project root)" &&
          options.some((option) => option.label === "frontend" && option.description.startsWith("feature/login · ")) &&
          options.some(
            (option) => option.label === "backend" && option.description.startsWith("develop, uncommitted changes · "),
          ),
        "/repo list shows a card with branches and folders",
        JSON.stringify(card),
      )
      const before = (await api("GET", `/session/${session}/inbox`)).data.length
      await api("POST", `/session/${session}/form/${card.id}/reply`, {
        answer: { choice: options.find((option) => option.label === "backend").value },
      })
      const picked = await until("the picked repository's status", async () => {
        const text = (await api("GET", `/session/${session}/inbox`)).data
          .slice(before)
          .map((item) => item.payload.text)
          .join("\n")
        return /M README\.md/.test(text) ? text : undefined
      })
      check(picked.startsWith("/repo status: backend"), "picking a repository posts its status", picked)
    }
    // The text table: directly on older versions, otherwise the agent-facing commands below cover the output.
    const list = card ? undefined : await command("list")
    if (list) {
      check(
        /^workspace \(root\) +│/m.test(list.text) &&
          /^frontend +│ feature\/login +│/m.test(list.text) &&
          /^backend +│ develop \* +│/m.test(list.text) &&
          /^shared-library +│ main +│/m.test(list.text),
        "/repo list shows independent branches and status",
        list.text,
      )
    }
    const status = await command("status backend")
    check(
      /M README\.md/.test(status.text) && !status.text.includes(".env"),
      "/repo status hides sensitive files",
      status.text,
    )
    const diff = await command("diff backend")
    check(
      /\+changed/.test(diff.text) && !diff.text.includes("e2e-secret"),
      "/repo diff shows changes without secrets",
      diff.text,
    )
    const dup = await command("add ../backend/ --no-access")
    check(/already in this project/.test(dup.text), "adding a repository again changes nothing", dup.text)
    check(
      status.descriptions[0].startsWith("/repo status: ") &&
        status.descriptions.join("\n") === status.text &&
        status.descriptions.every((line) => line.length <= 100 && !line.includes("\n")),
      "command output is shown as short single-line notices (no model turn)",
      status.text,
    )
    check(mock.requests.length === 0, "informational commands did not call the model")

    // 3 + 4. Agent context, tools and permissions.
    await api("POST", `/session/${session}/prompt`, { text: "inspect the backend" })
    const pluginAsk = await until("permission prompt from the plugin tool", async () =>
      (await api("GET", `/session/${session}/permission`)).data.find(
        (request) => request.action === "external_directory",
      ),
    )
    check(
      pluginAsk.resources[0] === `${path.join(base, "backend")}/*` &&
        pluginAsk.metadata?.plugin === "multi-repo-workspace",
      "workspace_repo_status asked OpenCode for external_directory access",
      JSON.stringify(pluginAsk),
    )
    // The agent-loop request is the one that offers tools (title generation runs separately).
    const firstRequest = mock.requests.find((request) => Array.isArray(request.tools) && request.tools.length > 0)
    if (!firstRequest) fail("no agent request reached the model")
    const diffCopies = JSON.stringify(firstRequest.messages).split("/repo diff: ").length - 1
    check(diffCopies === 1, "the model receives each /repo output exactly once", `copies: ${diffCopies}`)
    const systemText = JSON.stringify(firstRequest.messages.filter((message) => message.role === "system"))
    check(
      systemText.includes("<multi-repo-workspace>") && systemText.includes("- backend:"),
      "system prompt contains workspace context",
    )
    const toolNames = (firstRequest.tools ?? []).map((tool) => tool.function.name)
    check(
      [
        "workspace_repos",
        "workspace_repo_status",
        "workspace_repo_diff",
        "workspace_repo_info",
        "workspace_repo_instructions",
        "workspace_repo_for_path",
      ].every((name) => toolNames.includes(name)),
      "workspace_* tools are offered to the model",
      toolNames.join(", "),
    )
    await api("POST", `/session/${session}/permission/${pluginAsk.id}/reply`, { decision: "once" })

    const readAsk = await until("permission prompt for the built-in read of backend", async () =>
      (await api("GET", `/session/${session}/permission`)).data.find(
        (request) => request.action === "external_directory" && request.id !== pluginAsk.id,
      ),
    )
    check(
      readAsk.metadata?.plugin === undefined,
      "built-in read of backend (registered with --no-access) still requires approval: registration granted nothing",
      JSON.stringify(readAsk),
    )
    await api("POST", `/session/${session}/permission/${readAsk.id}/reply`, { decision: "reject" })

    const toolParts = async () =>
      (await api("GET", `/session/${session}/message?limit=50`)).data.flatMap((message) =>
        message.type === "assistant" ? message.content.filter((part) => part.type === "tool") : [],
      )
    // A rejected permission ends the step; wait until the read call reaches a terminal state.
    const settled = (part) => part.state?.status !== "running" && part.state?.status !== "pending"
    const tools = await until("the rejected read to settle", async () => {
      const parts = await toolParts()
      const reads = parts.filter((part) => part.name === "read")
      return reads.length === 2 && reads.every(settled) ? parts : undefined
    })
    const byName = (name) => tools.find((part) => part.name === name)
    check(byName("workspace_repos")?.state?.status === "completed", "workspace_repos completed")
    const statusTool = byName("workspace_repo_status")
    check(
      statusTool?.state?.status === "completed" && JSON.stringify(statusTool.state.content).includes("Branch: develop"),
      "workspace_repo_status returned Git status after approval",
    )
    const readOf = (repo) =>
      tools.find((part) => part.name === "read" && JSON.stringify(part.state?.input).includes(`/${repo}/`))
    check(
      readOf("frontend")?.state?.status === "completed",
      "built-in read of frontend ran without a prompt: OpenCode remembered the approval from /repo add",
      JSON.stringify(readOf("frontend")),
    )
    const frontendPrompts = (await api("GET", `/session/${session}/permission`)).data.filter((request) =>
      request.resources.some((resource) => resource.includes("/frontend")),
    )
    check(frontendPrompts.length === 0, "no permission prompt is pending for frontend")
    check(readOf("backend")?.state?.status === "error", "the rejected built-in read of backend was blocked")

    // A new session in the same project: the remembered approval still applies.
    const session2 = (await api("POST", "/session", {})).data.id
    await api("POST", `/session/${session2}/prompt`, { text: "read the frontend guidelines" })
    const secondRead = await until("the second session's read", async () => {
      const pending = (await api("GET", `/session/${session2}/permission`)).data
      if (pending.length > 0) fail(`unexpected prompt in the second session: ${JSON.stringify(pending)}`)
      const parts = (await api("GET", `/session/${session2}/message?limit=50`)).data.flatMap((message) =>
        message.type === "assistant" ? message.content.filter((part) => part.type === "tool") : [],
      )
      const read = parts.find((part) => part.name === "read")
      return read && settled(read) ? read : undefined
    })
    check(
      secondRead.state?.status === "completed",
      "in a new session, reading frontend still needs no prompt (approval persisted)",
      JSON.stringify(secondRead),
    )

    // Restart OpenCode: the approval is durable, stored by OpenCode itself.
    const exited = new Promise((resolve) => serverProcess.once("exit", resolve))
    serverProcess.kill("SIGTERM")
    await exited
    await startServer()
    const saved = await until("saved approvals after restart", async () => {
      const response = await api("GET", "/permission/saved")
      const items = Array.isArray(response) ? response : response?.data
      return Array.isArray(items) ? items : undefined
    })
    const frontendPattern = `${path.join(base, "frontend")}/*`
    check(
      JSON.stringify(saved).includes("external_directory") && JSON.stringify(saved).includes(frontendPattern),
      "after restarting OpenCode, the saved approval for frontend/* is still stored by OpenCode",
      JSON.stringify(saved).slice(0, 1500),
    )
    check(
      !JSON.stringify(saved).includes(`${path.join(base, "backend")}/*`),
      "nothing was saved for backend (registered without approving access)",
    )

    // The registry lives in OpenCode's own storage: nothing in the project, and it survives the restart.
    check(
      !existsSync(path.join(workspace, ".opencode", "multi-repo-workspace.json")),
      "no registry file was written into the project",
    )
    const session3 = (await api("POST", "/session", {})).data.id
    const before3 = (await api("GET", `/session/${session3}/inbox`)).data.length
    await api("POST", `/session/${session3}/command`, { name: "repo", text: "status" })
    const relisted = await until("/repo status after restart", async () => {
      const items = (await api("GET", `/session/${session3}/inbox`)).data
      const text = items
        .slice(before3)
        .map((item) => item.payload.text)
        .join("\n")
      return /^shared-library/m.test(text) && /Branch: main/.test(text) ? text : undefined
    })
    check(
      ["frontend", "backend", "shared-library"].every((name) => new RegExp(`(^|: )${name}$`, "m").test(relisted)),
      "after restarting OpenCode, the registry (kept in OpenCode's database) still lists all repositories",
      relisted,
    )
    console.log("\nAll end-to-end checks passed.")
  } finally {
    serverProcess?.kill("SIGTERM")
    mock?.server.close()
    if (!keep) rmSync(base, { recursive: true, force: true })
    else console.log(`kept ${base}`)
  }
}

main().catch((error) => {
  if (!process.exitCode) console.error(error)
  process.exitCode = 1
})
