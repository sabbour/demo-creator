import type { CreateSessionOptions, Tool } from "@microsoft/copilot-sdk";
import type { DirectorWorkerProposal } from "../shared/director-workers.js";
import type { AgentTaskName, AssembledAgentTaskRuntime } from "./agent-runtime.js";
import type { DirectorBoardResourceClaim } from "./director-board.js";

export interface DirectorAgentAdapter {
  id: string;
  taskName(proposal: DirectorWorkerProposal): AgentTaskName;
  prepare(options: {
    proposal: DirectorWorkerProposal;
    checkpoint?: string;
    runtime(taskName: AgentTaskName): AssembledAgentTaskRuntime;
  }): Promise<{
    modelId: string;
    reasoningEffort?: NonNullable<CreateSessionOptions["inference"]>["reasoningEffort"];
    instructions: string;
    input: unknown;
    checkpoint?: string;
    tools: Tool[];
    availableTools: string[];
    claims: DirectorBoardResourceClaim[];
    agentRuntime: AssembledAgentTaskRuntime;
  }>;
}

export class DirectorAgentAdapterRegistry {
  private readonly adapters = new Map<string, DirectorAgentAdapter>();

  register(adapter: DirectorAgentAdapter): void {
    if (this.adapters.has(adapter.id)) {
      throw new Error(`The Director agent adapter "${adapter.id}" is already registered.`);
    }
    this.adapters.set(adapter.id, adapter);
  }

  get(agentId: string): DirectorAgentAdapter {
    const adapter = this.adapters.get(agentId);
    if (!adapter) throw new Error(`No Director agent adapter is registered for "${agentId}".`);
    return adapter;
  }
}
