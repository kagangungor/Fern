export type AiProviderId = "claude" | "openai" | "gemini";

export type AiBackendMode = "auto" | "api" | "cli";

export interface AiImage {
  id: string;
  name: string;
  dataUrl: string;
}

export interface AiChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  images?: AiImage[];
  streaming?: boolean;
  provider?: AiProviderId;
}

export interface AiProviderStatus {
  id: AiProviderId;
  label: string;
  has_api_key: boolean;
  cli_installed: boolean;
  active_backend: "api" | "cli" | "none";
}

export interface AiStatusSnapshot {
  default_provider: AiProviderId;
  backend_mode: AiBackendMode;
  providers: AiProviderStatus[];
}

export interface AiModelEntry {
  id: string;
  label: string;
}

export interface AiModelListResult {
  provider: AiProviderId;
  source: "live" | "presets";
  models: AiModelEntry[];
}

export const AI_PROVIDERS: readonly { id: AiProviderId; label: string }[] = [
  { id: "claude", label: "Claude" },
  { id: "openai", label: "ChatGPT" },
  { id: "gemini", label: "Gemini" },
] as const;

export const AI_DEFAULT_MODELS: Record<AiProviderId, string> = {
  claude: "claude-sonnet-5-6",
  openai: "gpt-6.2-sol",
  gemini: "gemini-flash-latest",
};

export const AI_MODEL_PRESETS: Record<AiProviderId, readonly string[]> = {
  claude: [
    "claude-sonnet-5-6",
    "claude-opus-5-6",
    "claude-haiku-5-5",
    "claude-fable-5-2",
  ],
  openai: [
    "gpt-6-luna",
    "gpt-6.1-terra",
    "gpt-6.2-sol",
    "gpt-6.3-astra",
  ],
  gemini: [
    "gemini-flash-latest",
    "gemini-3.8-flash",
    "gemini-helium",
    "gemini-4-neon",
    "gemini-4-carbon",
  ],
};

const MODEL_LABELS: Record<string, string> = {
  // Current Claude
  "claude-sonnet-5-6": "Sonnet 5.6",
  "claude-opus-5-6": "Opus 5.6",
  "claude-haiku-5-5": "Haiku 5.5",
  "claude-fable-5-2": "Fable 5.2",
  // Legacy Claude (backward-compatible labels for previously saved settings)
  "claude-sonnet-5-5": "Sonnet 5.5",
  "claude-opus-5-5": "Opus 5.5",
  "claude-sonnet-4-5": "Sonnet 4.5",
  "claude-opus-4-5": "Opus 4.5",
  "claude-haiku-4-5": "Haiku 4.5",
  "claude-opus-4-1": "Opus 4.1",
  // Current OpenAI
  "gpt-6-luna": "GPT-6 Luna",
  "gpt-6.1-terra": "GPT-6.1 Terra",
  "gpt-6.2-sol": "GPT-6.2 Sol",
  "gpt-6.3-astra": "GPT-6.3 Astra",
  // Legacy OpenAI
  "gpt-6.2-astra": "GPT-6.2 Astra",
  "gpt-6.1-sol": "GPT-6.1 Sol",
  "gpt-4.1-mini": "GPT-4.1 Mini",
  "gpt-4.1": "GPT-4.1",
  "gpt-4o-mini": "GPT-4o Mini",
  "gpt-4o": "GPT-4o",
  "o4-mini": "o4 Mini",
  // Current Gemini
  "gemini-flash-latest": "Auto (Flash)",
  "gemini-3.8-flash": "3.8 Flash",
  "gemini-helium": "Helium",
  "gemini-4-neon": "4 Neon",
  "gemini-4-carbon": "4 Carbon",
  // Legacy Gemini
  "gemini-2.5-flash": "2.5 Flash",
  "gemini-2.5-pro": "2.5 Pro",
};

export function aiModelLabel(modelId: string): string {
  return MODEL_LABELS[modelId] ?? modelId;
}

export const AI_MODEL_SETTINGS: Record<AiProviderId, string> = {
  claude: "fern-ai-model",
  openai: "fern-ai-model-openai",
  gemini: "fern-ai-model-gemini",
};

export function normalizeAiProvider(raw: string | null | undefined): AiProviderId {
  switch ((raw ?? "").trim().toLowerCase()) {
    case "openai":
    case "chatgpt":
    case "gpt":
      return "openai";
    case "gemini":
    case "google":
      return "gemini";
    default:
      return "claude";
  }
}

export function aiProviderLabel(id: AiProviderId | string): string {
  switch (id.trim().toLowerCase()) {
    case "claude":
      return "Claude";
    case "openai":
    case "chatgpt":
    case "gpt":
      return "ChatGPT";
    case "gemini":
    case "google":
      return "Gemini";
    default:
      return id;
  }
}
