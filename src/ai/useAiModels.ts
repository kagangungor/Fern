import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AI_MODEL_PRESETS,
  AI_PROVIDERS,
  aiModelLabel,
  type AiModelEntry,
  type AiModelListResult,
  type AiProviderId,
  type AiStatusSnapshot,
} from "./types";

const liveModelsCache: Partial<Record<AiProviderId, AiModelEntry[]>> = {};

function presetEntries(provider: AiProviderId): AiModelEntry[] {
  return AI_MODEL_PRESETS[provider].map((id) => ({
    id,
    label: aiModelLabel(id),
  }));
}

function preferredLabel(entry: AiModelEntry): string {
  const known = aiModelLabel(entry.id);
  if (known !== entry.id) return known;
  const trimmed = entry.label.trim();
  return trimmed.length > 0 ? trimmed : entry.id;
}

export function mergeModelEntries(
  provider: AiProviderId,
  liveModels: readonly AiModelEntry[],
  selectedModel?: string
): AiModelEntry[] {
  const base: AiModelEntry[] =
    liveModels.length > 0
      ? liveModels.map((entry) => ({
          id: entry.id.trim(),
          label: preferredLabel(entry),
        }))
      : presetEntries(provider);

  const seen = new Set<string>();
  const out: AiModelEntry[] = [];

  for (const item of base) {
    if (!item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }

  const trimmedSelected = selectedModel?.trim();
  if (trimmedSelected && !seen.has(trimmedSelected)) {
    out.unshift({
      id: trimmedSelected,
      label: aiModelLabel(trimmedSelected),
    });
  }

  return out;
}

export function resolveModelLabel(
  modelId: string,
  entries: readonly AiModelEntry[]
): string {
  const hit = entries.find((e) => e.id === modelId);
  return hit ? hit.label : aiModelLabel(modelId);
}

export function useAiModels(
  provider: AiProviderId,
  hasApiKey: boolean,
  selectedModel?: string
) {
  const [liveModels, setLiveModels] = useState<AiModelEntry[]>(() =>
    hasApiKey ? (liveModelsCache[provider] ?? []) : []
  );
  const [source, setSource] = useState<"live" | "presets">(() =>
    hasApiKey && (liveModelsCache[provider]?.length ?? 0) > 0 ? "live" : "presets"
  );
  const reqSeqRef = useRef(0);

  const fetchModels = useCallback(
    async (targetProvider: AiProviderId, forceRefresh = false) => {
      const seq = ++reqSeqRef.current;
      try {
        const res = await invoke<AiModelListResult>("ai_list_models", {
          provider: targetProvider,
          forceRefresh,
        });
        if (seq !== reqSeqRef.current) return;
        if (res.source === "live" && res.models.length > 0) {
          liveModelsCache[targetProvider] = res.models;
          setLiveModels(res.models);
          setSource("live");
        } else {
          delete liveModelsCache[targetProvider];
          setLiveModels([]);
          setSource("presets");
        }
      } catch {
        if (seq !== reqSeqRef.current) return;
        setLiveModels(liveModelsCache[targetProvider] ?? []);
        setSource((liveModelsCache[targetProvider]?.length ?? 0) > 0 ? "live" : "presets");
      }
    },
    []
  );

  useEffect(() => {
    if (!hasApiKey) {
      delete liveModelsCache[provider];
      setLiveModels([]);
      setSource("presets");
      return;
    }
    const cached = liveModelsCache[provider];
    setLiveModels(cached ?? []);
    setSource(cached && cached.length > 0 ? "live" : "presets");
    void fetchModels(provider, false);
  }, [provider, hasApiKey, fetchModels]);

  const models = useMemo(
    () => mergeModelEntries(provider, liveModels, selectedModel),
    [provider, liveModels, selectedModel]
  );

  const refreshModels = useCallback(
    (forceRefresh = true) => {
      if (!hasApiKey) {
        delete liveModelsCache[provider];
        setLiveModels([]);
        setSource("presets");
        return Promise.resolve();
      }
      return fetchModels(provider, forceRefresh);
    },
    [provider, hasApiKey, fetchModels]
  );

  return { models, source, refreshModels };
}

export function useAllProviderModels(status: AiStatusSnapshot | null) {
  const [liveByProvider, setLiveByProvider] = useState<
    Partial<Record<AiProviderId, AiModelEntry[]>>
  >(() => ({ ...liveModelsCache }));

  const refreshProvider = useCallback(
    async (id: AiProviderId, forceRefresh = false) => {
      try {
        const res = await invoke<AiModelListResult>("ai_list_models", {
          provider: id,
          forceRefresh,
        });
        if (res.source === "live" && res.models.length > 0) {
          liveModelsCache[id] = res.models;
          setLiveByProvider((prev) => ({ ...prev, [id]: res.models }));
        } else {
          delete liveModelsCache[id];
          setLiveByProvider((prev) => {
            if (!prev[id]) return prev;
            const next = { ...prev };
            delete next[id];
            return next;
          });
        }
      } catch {
        /* graceful fallback to presets */
      }
    },
    []
  );

  const keySignature = useMemo(
    () =>
      AI_PROVIDERS.map(({ id }) =>
        status?.providers.find((p) => p.id === id)?.has_api_key ? "1" : "0"
      ).join(""),
    [status]
  );

  useEffect(() => {
    if (!status) return;
    for (const { id } of AI_PROVIDERS) {
      const hasKey = status.providers.find((p) => p.id === id)?.has_api_key ?? false;
      if (hasKey) {
        void refreshProvider(id, false);
      } else {
        delete liveModelsCache[id];
        setLiveByProvider((prev) => {
          if (!prev[id]) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    }
  }, [keySignature, status, refreshProvider]);

  const modelsFor = useCallback(
    (id: AiProviderId, selectedModel?: string) =>
      mergeModelEntries(id, liveByProvider[id] ?? [], selectedModel),
    [liveByProvider]
  );

  return { modelsFor, refreshProvider };
}
