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
import type { Plugin } from "@opencode/plugin";
import type { PluginHost } from "./host.ts";
type Context = Plugin.Context;
export declare function createHost(ctx: Context): PluginHost;
declare const plugin: {
    id: string;
    setup: (ctx: Context) => Promise<() => Promise<void>>;
};
export default plugin;
