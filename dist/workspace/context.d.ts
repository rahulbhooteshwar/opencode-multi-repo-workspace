/**
 * Concise workspace context for the agent's system prompt.
 *
 * Contains only metadata: workspace name, repository names, paths,
 * descriptions, availability, and which instruction files exist. It never
 * contains file contents, Git output, or anything from an untrusted
 * configuration.
 */
import { type ResolvedRepository, type WorkspaceState } from "./registry.ts";
import type { InstructionFileInfo } from "./instructions.ts";
export declare const TOOL_NAMES: {
    readonly repos: "workspace_repos";
    readonly status: "workspace_repo_status";
    readonly diff: "workspace_repo_diff";
    readonly info: "workspace_repo_info";
    readonly instructions: "workspace_repo_instructions";
    readonly forPath: "workspace_repo_for_path";
};
export interface ContextRepository {
    readonly repo: ResolvedRepository;
    readonly instructionFiles: readonly InstructionFileInfo[];
}
export declare function buildAgentContext(state: WorkspaceState, repositories: readonly ContextRepository[]): string | undefined;
