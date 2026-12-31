/**
 * The narrow slice of the OpenCode v2 plugin context this plugin uses.
 *
 * `src/index.ts` adapts the real `@opencode/plugin` Context to this interface
 * (type-checked against the official types), and tests supply fakes. Keeping
 * the surface explicit makes it auditable: note there is deliberately no way
 * here to edit permission rules, reply to permission requests, or update
 * session permissions.
 */
import type { KeyValueStore } from "./workspace/storage.ts";
export interface Registration {
    dispose(): Promise<void>;
}
export interface HostLocation {
    readonly directory: string;
    readonly projectDirectory: string | undefined;
}
export interface CommandInvocation {
    readonly sessionID: string;
    readonly text: string;
}
export interface CommandDefinition {
    readonly name: string;
    readonly description: string;
    readonly execute: (input: CommandInvocation) => Promise<void>;
}
export interface ToolCallContext {
    readonly sessionID: string;
    readonly agent: string;
    readonly messageID: string;
    readonly callID: string;
    readonly signal: AbortSignal;
}
export interface ToolResult {
    readonly content: string;
    readonly metadata?: Readonly<Record<string, string | number | boolean>>;
}
export interface JsonObjectSchema {
    readonly type: "object";
    readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    readonly required?: readonly string[];
    readonly additionalProperties: false;
}
export interface ToolDefinition {
    readonly name: string;
    readonly description: string;
    readonly input: JsonObjectSchema;
    readonly execute: (input: unknown, context: ToolCallContext) => Promise<ToolResult>;
}
export interface PermissionAssertion {
    readonly sessionID: string;
    readonly agent?: string;
    readonly action: string;
    readonly resources: readonly string[];
    readonly save?: readonly string[];
    readonly metadata?: Readonly<Record<string, unknown>>;
    readonly source?: {
        readonly type: "tool";
        readonly messageID: string;
        readonly id: string;
    };
}
export type PermissionEffect = "allow" | "ask" | "deny";
export interface PermissionEvaluationEvent {
    readonly sessionID: string;
    readonly action: string;
    readonly resources: readonly string[];
    effect: PermissionEffect;
    message?: string;
}
/**
 * How OpenCode resolved a permission request:
 * - `rule`: the user's rules (or an earlier saved approval) allowed it without a prompt;
 * - `once` / `always`: the user approved the prompt (`always` is saved by OpenCode for the project);
 * - `reject`: the user rejected the prompt;
 * - `deny`: a deny rule or policy blocked it;
 * - `approved`: allowed after a prompt whose reply could not be observed.
 */
export type PermissionDecision = "rule" | "once" | "always" | "approved" | "reject" | "deny";
export interface PermissionOutcome {
    readonly granted: boolean;
    readonly decision: PermissionDecision;
    readonly message?: string;
}
export interface SystemContextEvent {
    readonly sessionID: string;
    /** Adds a system text part to this model request only. */
    addSystemText(text: string): void;
}
export interface SyntheticMessage {
    readonly sessionID: string;
    readonly text: string;
    readonly description: string;
}
/** A list the user can read, pick an entry from, or close. */
export interface SelectionCard {
    readonly title: string;
    /** Shown as the card's heading. */
    readonly hint: string;
    readonly options: readonly {
        readonly value: string;
        readonly label: string;
        readonly description: string;
    }[];
    /** Runs when the user picks an entry; the result is posted to the session. */
    readonly onSelect: (value: string) => Promise<{
        readonly label: string;
        readonly text: string;
    } | undefined>;
}
export interface PluginHost {
    readonly location: HostLocation;
    readonly options: Readonly<Record<string, unknown>>;
    readonly storage: KeyValueStore;
    registerCommand(definition: CommandDefinition): Promise<Registration>;
    registerTools(namespace: {
        name: string;
        description: string;
    }, tools: readonly ToolDefinition[]): Promise<Registration>;
    onSystemContext(callback: (event: SystemContextEvent) => Promise<void> | void): Promise<Registration>;
    /** Escalation-only permission hook (see src/permissions/sensitive-guard.ts). */
    onPermissionEvaluate(callback: (event: PermissionEvaluationEvent) => Promise<void> | void): Promise<Registration>;
    /** Evaluates OpenCode's permission rules; prompts the user on `ask`; rejects on deny/reject. */
    assertPermission(input: PermissionAssertion): Promise<void>;
    /**
     * Same evaluation as `assertPermission`, initiated on the user's behalf (e.g. right after `/repo add`), but never
     * throws for a refusal: it reports how OpenCode resolved the request. The decision is always OpenCode's or the user's.
     */
    requestPermission(input: PermissionAssertion): Promise<PermissionOutcome>;
    /** Posts command output into the session without starting a model turn. */
    postMessage(message: SyntheticMessage): Promise<void>;
    /**
     * Shows a card in place of the prompt box until the user picks an entry or closes it. Absent when this OpenCode
     * version has no session forms. `create` resolves once the card is shown, `answer` with the picked value, or
     * undefined when it was closed or `signal` aborted.
     */
    readonly showCard?: (sessionID: string, card: SelectionCard, signal: AbortSignal) => Promise<{
        readonly answer: Promise<string | undefined>;
    }>;
    log(level: "info" | "warn" | "error", message: string): void;
}
