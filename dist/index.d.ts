import type { Plugin } from "@opencode/plugin";
import type { PluginHost } from "./host.ts";
type Context = Plugin.Context;
export declare function createHost(ctx: Context): PluginHost;
declare const plugin: {
    id: string;
    setup: (ctx: Context) => Promise<() => Promise<void>>;
};
export default plugin;
