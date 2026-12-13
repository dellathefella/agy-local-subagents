export type ToolName =
  | "read"
  | "write"
  | "edit"
  | "glob"
  | "grep"
  | "list"
  | "bash"
  | "websearch"
  | "webfetch";

export const ALL_TOOLS: ToolName[] = [
  "read",
  "write",
  "edit",
  "glob",
  "grep",
  "list",
  "bash",
  "websearch",
  "webfetch",
];

export interface CompactionConfig {
  auto: boolean;
  keep: {
    tokens: number;
  };
  buffer: number;
}

export interface ConcurrencyConfig {
  defaultPerModel?: number;
  perModel?: Record<string, number>;
  perProvider?: Record<string, number>;
  queuePolicy?: "queue" | "reject";
}

export interface CacheConfig {
  enabled: boolean;
  ttlMs: number;
}

export interface WebSearchConfig {
  provider?: "duckduckgo" | "searxng" | "brave" | "tavily";
  baseURL?: string;
  apiKey?: string;
}

export interface ModelConfig {
  modelID?: string;
  name?: string;
  limit?: {
    context?: number;
    output?: number;
  };
  capabilities?: {
    tools?: boolean;
    input?: string[];
    output?: string[];
    reasoning?: {
      supported?: boolean;
      effort?: string[];
    };
  };
  body?: Record<string, unknown>;
}

export interface ProviderConfig {
  name?: string;
  baseURL: string;
  apiKey?: string;
  defaultModel?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  models?: Record<string, ModelConfig>;
}

export interface LocalSubagentsConfig {
  defaultProvider: string;
  defaultModel: string;
  smallModel?: string;
  defaultMaxSteps: number;
  minMaxSteps?: number;
  syncTimeoutSeconds?: number;
  defaultTimeoutMs: number;
  defaultTemperature?: number;
  maxTemperature?: number;
  defaultTopP?: number;
  defaultContextLimit?: number;
  defaultMaxOutputTokens?: number;
  defaultReasoningEffort?: string;
  compaction: CompactionConfig;
  concurrency?: ConcurrencyConfig;
  cache?: CacheConfig;
  webSearch?: WebSearchConfig;
  providers: Record<string, ProviderConfig>;
  agents?: Record<
    string,
    Partial<AgentFrontmatter> & {
      prompt?: string;
      steps?: number;
      disable?: boolean;
    }
  >;
  loadedOpenCodeConfigs?: string[];
}

export interface AgentFrontmatter {
  name?: string;
  description?: string;
  mode?: "subagent" | "primary" | "all";
  model?: string;
  temperature?: number;
  maxTemperature?: number;
  topP?: number;
  maxSteps?: number;
  maxTokens?: number;
  contextLimit?: number;
  reasoningEffort?: string;
  tools?: Partial<Record<ToolName, boolean>> | ToolName[];
  hidden?: boolean;
}

export interface AgentDefinition {
  name: string;
  description: string;
  mode: "subagent" | "primary" | "all";
  model: string;
  temperature?: number;
  maxTemperature?: number;
  topP?: number;
  maxSteps: number;
  maxTokens?: number;
  contextLimit?: number;
  reasoningEffort?: string;
  tools: Record<ToolName, boolean>;
  systemPrompt: string;
  source: "builtin" | "opencode" | "global" | "workspace" | "config";
  sourcePath?: string;
}

export interface ResolvedModel {
  providerName: string;
  modelKey: string;
  modelId: string;
  baseURL: string;
  apiKey?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  supportsTools: boolean;
  supportsReasoning: boolean;
  contextLimit?: number;
  maxOutputTokens?: number;
  extraBody?: Record<string, unknown>;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  reasoning?: string;
  name?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface ToolCallTrace {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  resultPreview: string;
  isError: boolean;
  durationMs: number;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens?: number;
  cacheReported?: boolean;
}

export interface UsageHistoryPoint {
  timestamp: string;
  step: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens: number;
  cacheReported?: boolean;
}

export interface SubagentSession {
  id: string;
  agentName: string;
  model: string;
  workingDir: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  traces: ToolCallTrace[];
  usage: TokenUsage;
  usageHistory?: UsageHistoryPoint[];
}

export interface DelegateOptions {
  agentName: string;
  prompt: string;
  workingDir: string;
  modelOverride?: string;
  sessionId?: string;
  preallocatedSessionId?: string;
  maxStepsOverride?: number;
  temperatureOverride?: number;
  topPOverride?: number;
  maxTokensOverride?: number;
  contextLimitOverride?: number;
  reasoningEffortOverride?: string;
  sharedContext?: string;
  noCache?: boolean;
  timeoutMs?: number;
}

export interface DelegateResult {
  sessionId: string;
  agentName: string;
  model: string;
  provider: string;
  workingDir: string;
  output: string;
  stepsUsed: number;
  hitMaxSteps: boolean;
  doomLoopDetected?: boolean;
  cancelled?: boolean;
  cached?: boolean;
  toolCalls: ToolCallTrace[];
  usage: TokenUsage;
  durationMs: number;
}
