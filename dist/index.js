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
import { randomUUID } from "node:crypto";
import { toNotices } from "./notices.js";
import { PLUGIN_ID, setupWorkspacePlugin } from "./plugin.js";
const CARD_FIELD = "choice";
function createCards(ctx) {
    const form = ctx.session.form;
    if (typeof form?.create !== "function")
        return {};
    return {
        showCard: async (sessionID, card, signal) => {
            const { id: formID } = await form.create({
                sessionID,
                title: card.title,
                metadata: { source: PLUGIN_ID },
                fields: [
                    {
                        key: CARD_FIELD,
                        type: "string",
                        title: card.title,
                        description: card.hint,
                        required: false,
                        custom: false,
                        options: card.options.map((option) => ({ ...option })),
                    },
                ],
            });
            const wait = async () => {
                const events = ctx.event.subscribe({ types: ["form.replied", "form.cancelled"], signal });
                for await (const event of events) {
                    if (event.data.id !== formID)
                        continue;
                    const value = event.type === "form.replied" ? event.data.answer[CARD_FIELD] : undefined;
                    return typeof value === "string" ? value : undefined;
                }
                return undefined;
            };
            // Aborted when the plugin is unloaded: treat it like a closed card.
            return { answer: wait().catch((error) => (signal.aborted ? undefined : Promise.reject(error))) };
        },
    };
}
export function createHost(ctx) {
    return {
        ...createCards(ctx),
        location: {
            directory: ctx.location.directory,
            projectDirectory: ctx.location.project.directory,
        },
        options: ctx.options,
        storage: ctx.storage,
        registerCommand: (definition) => ctx.command.transform((editor) => {
            editor.add({
                name: definition.name,
                description: definition.description,
                execute: (input) => definition.execute({ sessionID: input.sessionID, text: input.prompt.text }),
            });
        }),
        registerTools: (namespace, tools) => ctx.tool.transform((editor) => {
            editor.namespace(namespace);
            for (const tool of tools) {
                // JSON Schema object (OpenCode accepts JSON Schema, Effect Schema or Standard Schema).
                const input = { ...tool.input };
                editor.add({
                    name: tool.name,
                    description: tool.description,
                    input,
                    options: { namespace: namespace.name, codemode: false },
                    execute: async (input, context) => {
                        const call = {
                            sessionID: context.sessionID,
                            agent: context.agent,
                            messageID: context.messageID,
                            callID: context.id,
                            signal: context.signal,
                        };
                        const result = await tool.execute(input, call);
                        return result.metadata
                            ? { content: result.content, metadata: result.metadata }
                            : { content: result.content };
                    },
                });
            }
        }),
        onSystemContext: (callback) => ctx.session.hook("context", (event) => callback({
            sessionID: event.sessionID,
            addSystemText: (text) => {
                event.system.push({ type: "text", text });
            },
        })),
        onPermissionEvaluate: (callback) => ctx.permission.hook("evaluate", async (event) => {
            const view = {
                sessionID: event.sessionID,
                action: event.action,
                resources: event.resources,
                effect: event.effect,
                message: event.message,
            };
            await callback(view);
            // Escalation only: copy back a stricter effect, never a more permissive one.
            const rank = { allow: 0, ask: 1, deny: 2 };
            if (rank[view.effect] > rank[event.effect]) {
                event.effect = view.effect;
                if (view.message !== undefined)
                    event.message = view.message;
            }
        }),
        assertPermission: (input) => ctx.permission.assert({
            sessionID: input.sessionID,
            ...(input.agent !== undefined ? { agent: input.agent } : {}),
            action: input.action,
            resources: [...input.resources],
            ...(input.save !== undefined ? { save: [...input.save] } : {}),
            ...(input.metadata !== undefined ? { metadata: { ...input.metadata } } : {}),
            ...(input.source !== undefined ? { source: { ...input.source } } : {}),
        }),
        requestPermission: async (input) => {
            // Observe OpenCode's own permission events to learn whether a prompt was shown and how the user answered.
            const token = randomUUID();
            const controller = new AbortController();
            let requestID;
            let reply;
            let replied = () => undefined;
            const repliedPromise = new Promise((resolve) => (replied = resolve));
            const listening = (async () => {
                try {
                    for await (const event of ctx.event.subscribe({
                        types: ["permission.asked", "permission.replied"],
                        signal: controller.signal,
                    })) {
                        if (event.type === "permission.asked") {
                            const meta = event.data.metadata;
                            if (event.data.sessionID === input.sessionID && meta?.["requestToken"] === token)
                                requestID = event.data.id;
                        }
                        else if (requestID !== undefined && event.data.requestID === requestID) {
                            reply = event.data.reply;
                            replied();
                        }
                    }
                }
                catch {
                    // Aborted, or the event stream is unavailable: fall back to `approved`/`reject` below.
                }
            })();
            try {
                await ctx.permission.assert({
                    sessionID: input.sessionID,
                    ...(input.agent !== undefined ? { agent: input.agent } : {}),
                    action: input.action,
                    resources: [...input.resources],
                    ...(input.save !== undefined ? { save: [...input.save] } : {}),
                    metadata: { ...input.metadata, requestToken: token },
                });
                if (requestID === undefined)
                    return { granted: true, decision: "rule" };
                await Promise.race([repliedPromise, new Promise((resolve) => setTimeout(resolve, 1000))]);
                return { granted: true, decision: reply === "always" ? "always" : reply === "once" ? "once" : "approved" };
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                if (requestID !== undefined)
                    return { granted: false, decision: "reject", message };
                return { granted: false, decision: "deny", message };
            }
            finally {
                controller.abort();
                await listening;
            }
        },
        postMessage: async (message) => {
            for (const notice of toNotices(message.description, message.text)) {
                await ctx.session.synthetic({
                    sessionID: message.sessionID,
                    // Clients render only the description; `text` is what the model receives with the next prompt.
                    text: notice,
                    description: notice,
                    metadata: { source: PLUGIN_ID },
                    // Informational output: record it in the session without starting a model turn.
                    resume: false,
                });
            }
        },
        log: (level, message) => {
            const line = `[${PLUGIN_ID}] ${message}`;
            if (level === "error")
                console.error(line);
            else if (level === "warn")
                console.warn(line);
            else
                console.info(line);
        },
    };
}
const plugin = {
    id: PLUGIN_ID,
    setup: (ctx) => setupWorkspacePlugin(createHost(ctx)),
};
export default plugin;
