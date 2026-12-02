/**
 * OpenCode v2 server plugin entry point.
 *
 * `opencode plugin add github:rahulbhooteshwar/opencode-multi-repo-workspace`
 * installs this package; OpenCode imports the default export and calls
 * `setup(ctx)` with the official `@opencode/plugin` Context.
 *
 * This file is the only place that touches the OpenCode API directly. It adapts
 * the Context to the narrow `PluginHost` interface (see src/host.ts), and every
 * adapter is type-checked against `@opencode/plugin` 2.x. `@opencode/plugin` is
 * imported for types only, so the installed package has no runtime dependencies.
 */
import type { Plugin } from "@opencode/plugin"

import type { PluginHost, ToolCallContext } from "./host.ts"
import { PLUGIN_ID, setupWorkspacePlugin } from "./plugin.ts"

type Context = Plugin.Context

export function createHost(ctx: Context): PluginHost {
  return {
    location: {
      directory: ctx.location.directory,
      projectDirectory: ctx.location.project.directory,
    },
    options: ctx.options,
    storage: ctx.storage,

    registerCommand: (definition) =>
      ctx.command.transform((editor) => {
        editor.add({
          name: definition.name,
          description: definition.description,
          execute: (input) => definition.execute({ sessionID: input.sessionID, text: input.prompt.text }),
        })
      }),

    registerTools: (namespace, tools) =>
      ctx.tool.transform((editor) => {
        editor.namespace(namespace)
        for (const tool of tools) {
          // JSON Schema object (OpenCode accepts JSON Schema, Effect Schema or Standard Schema).
          const input: { readonly [key: string]: unknown } = { ...tool.input }
          editor.add({
            name: tool.name,
            description: tool.description,
            input,
            options: { namespace: namespace.name, codemode: false },
            execute: async (input, context) => {
              const call: ToolCallContext = {
                sessionID: context.sessionID,
                agent: context.agent,
                messageID: context.messageID,
                callID: context.id,
                signal: context.signal,
              }
              const result = await tool.execute(input, call)
              return result.metadata
                ? { content: result.content, metadata: result.metadata }
                : { content: result.content }
            },
          })
        }
      }),

    onSystemContext: (callback) =>
      ctx.session.hook("context", (event) =>
        callback({
          sessionID: event.sessionID,
          addSystemText: (text) => {
            event.system.push({ type: "text", text })
          },
        }),
      ),

    onPermissionEvaluate: (callback) =>
      ctx.permission.hook("evaluate", async (event) => {
        const view = {
          sessionID: event.sessionID,
          action: event.action,
          resources: event.resources,
          effect: event.effect,
          message: event.message,
        }
        await callback(view)
        // Escalation only: copy back a stricter effect, never a more permissive one.
        const rank = { allow: 0, ask: 1, deny: 2 } as const
        if (rank[view.effect] > rank[event.effect]) {
          event.effect = view.effect
          if (view.message !== undefined) event.message = view.message
        }
      }),

    assertPermission: (input) =>
      ctx.permission.assert({
        sessionID: input.sessionID,
        ...(input.agent !== undefined ? { agent: input.agent } : {}),
        action: input.action,
        resources: [...input.resources],
        ...(input.save !== undefined ? { save: [...input.save] } : {}),
        ...(input.metadata !== undefined ? { metadata: { ...input.metadata } } : {}),
        ...(input.source !== undefined ? { source: { ...input.source } } : {}),
      }),

    postMessage: async (message) => {
      await ctx.session.synthetic({
        sessionID: message.sessionID,
        text: message.text,
        // The terminal UI renders only a synthetic message's description, so it carries the label and the full
        // output; `text` is what the model receives with the next prompt.
        description: `${message.description}\n${message.text}`,
        metadata: { source: PLUGIN_ID },
        // Informational output: record it in the session without starting a model turn.
        resume: false,
      })
    },

    log: (level, message) => {
      const line = `[${PLUGIN_ID}] ${message}`
      if (level === "error") console.error(line)
      else if (level === "warn") console.warn(line)
      else console.info(line)
    },
  }
}

const plugin = {
  id: PLUGIN_ID,
  setup: (ctx: Context) => setupWorkspacePlugin(createHost(ctx)),
} satisfies Plugin.Plugin

export default plugin
