import type { JSX, RefObject } from "react";
import { Check, ChevronsUpDown, KeyRound, RotateCcw, X } from "lucide-react";
import {
  AI_PROVIDERS,
  aiProviderLabel,
  type AiModelEntry,
  type AiProviderId,
  type AiStatusSnapshot,
} from "../types";

export type TrFn = (
  key: string,
  fallback: string,
  params?: Record<string, string | number>
) => string;

export type TipFn = (
  text: string
) => { onMouseEnter?: () => void; onMouseLeave?: () => void };

export function AiProviderLogo({ provider }: { provider: AiProviderId }): JSX.Element {
  if (provider === "claude") {
    return (
      <svg className="ai-provider-logo" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 1.5a1.1 1.1 0 0 1 1.1 1.1v5.9l4.17-4.17a1.1 1.1 0 1 1 1.56 1.56L14.66 10.06h5.84a1.1 1.1 0 1 1 0 2.2h-5.84l4.17 4.17a1.1 1.1 0 1 1-1.56 1.56L13.1 13.82v5.93a1.1 1.1 0 1 1-2.2 0v-5.93l-4.17 4.17a1.1 1.1 0 1 1-1.56-1.56l4.17-4.17H3.5a1.1 1.1 0 1 1 0-2.2h5.84L5.17 5.89a1.1 1.1 0 1 1 1.56-1.56L10.9 8.5V2.6A1.1 1.1 0 0 1 12 1.5Z" />
      </svg>
    );
  }
  if (provider === "openai") {
    return (
      <svg className="ai-provider-logo" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M22.28 9.82a5.98 5.98 0 0 0-.52-4.91 6.05 6.05 0 0 0-6.51-2.9A6.07 6.07 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.51 2.9A5.98 5.98 0 0 0 13.26 24a6.06 6.06 0 0 0 5.77-4.21 5.99 5.99 0 0 0 4-2.9 6.06 6.06 0 0 0-.75-7.07Zm-9.02 12.61a4.48 4.48 0 0 1-2.88-1.04l.14-.08 4.78-2.76a.8.8 0 0 0 .39-.68v-6.74l2.02 1.17a.07.07 0 0 1 .04.05v5.58a4.5 4.5 0 0 1-4.49 4.5Zm-9.66-4.13a4.47 4.47 0 0 1-.54-3.01l.14.09 4.78 2.76a.77.77 0 0 0 .78 0l5.84-3.37v2.33a.08.08 0 0 1-.03.06l-4.84 2.79a4.5 4.5 0 0 1-6.13-1.65ZM2.34 7.9a4.49 4.49 0 0 1 2.37-1.97V11.6a.77.77 0 0 0 .39.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0l-4.83-2.79A4.5 4.5 0 0 1 2.34 7.9Zm16.6 3.86-5.84-3.37 2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.49 4.49 0 0 1-.68 8.1v-5.68a.79.79 0 0 0-.4-.68Zm2.01-3.02-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.79a4.5 4.5 0 0 1 6.68 4.66ZM8.31 12.86l-2.02-1.16a.08.08 0 0 1-.04-.06V6.07a4.5 4.5 0 0 1 7.38-3.45l-.14.08-4.78 2.76a.8.8 0 0 0-.39.68l-.01 6.72Zm1.1-2.36 2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5v-3Z" />
      </svg>
    );
  }
  return (
    <svg className="ai-provider-logo ai-gemini-svg" viewBox="0 0 24 24" aria-hidden="true">
      <path
        className="ai-gemini-path"
        d="M12 0.8C12 7.2 16.8 12 23.2 12C16.8 12 12 16.8 12 23.2C12 16.8 7.2 12 0.8 12C7.2 12 12 7.2 12 0.8Z"
      />
    </svg>
  );
}

interface AiHeaderProps {
  provider: AiProviderId;
  status: AiStatusSnapshot | null;
  setupOpen: boolean;
  isUnconfigured: boolean;
  showNewChat: boolean;
  model: string;
  activeModelLabel: string;
  modelEntries: AiModelEntry[];
  modelMenuOpen: boolean;
  modelMenuRef: RefObject<HTMLDivElement | null>;
  tr: TrFn;
  tip: TipFn;
  providerTooltip: (id: AiProviderId) => string;
  onTooltip?: (text: string | null) => void;
  onToggleModelMenu: () => void;
  onSelectModel: (modelId: string) => void;
  onSelectProvider: (provider: AiProviderId) => void;
  onNewChat: () => void;
  onToggleSetup: () => void;
  onClose: () => void;
}

export function AiHeader({
  provider,
  status,
  setupOpen,
  isUnconfigured,
  showNewChat,
  model,
  activeModelLabel,
  modelEntries,
  modelMenuOpen,
  modelMenuRef,
  tr,
  tip,
  providerTooltip,
  onTooltip,
  onToggleModelMenu,
  onSelectModel,
  onSelectProvider,
  onNewChat,
  onToggleSetup,
  onClose,
}: AiHeaderProps): JSX.Element {
  return (
    <div className="ai-header">
      <div className="ai-header-identity">
        <span className={`ai-active-brand ai-brand-${provider}`}>
          <AiProviderLogo provider={provider} />
          <span className="ai-active-name">{aiProviderLabel(provider)}</span>
        </span>

        {!setupOpen && (
          <div className="ai-model-picker" ref={modelMenuRef}>
            <button
              type="button"
              className={`ai-header-model${modelMenuOpen ? " open" : ""}`}
              aria-haspopup="listbox"
              aria-expanded={modelMenuOpen}
              aria-label={tr("ai.selectModel", "Switch model")}
              onClick={() => {
                onTooltip?.(null);
                onToggleModelMenu();
              }}
              {...(modelMenuOpen ? {} : tip(`${activeModelLabel} (${model})`))}
            >
              <span className="ai-header-model-label">{activeModelLabel}</span>
              <ChevronsUpDown size={11} className="ai-header-model-icon" aria-hidden="true" />
            </button>

            {modelMenuOpen && (
              <div
                className="ai-model-menu"
                role="listbox"
                aria-label={tr("ai.setup.model", "Model")}
              >
                {modelEntries.map((entry) => {
                  const active = entry.id === model;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`ai-model-option${active ? " active" : ""}`}
                      onClick={() => onSelectModel(entry.id)}
                    >
                      <span className="ai-model-option-name">{entry.label}</span>
                      {active && <Check size={11} className="ai-model-option-check" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="ai-header-right">
        <div className="ai-providers" role="tablist" aria-label={tr("ai.providers", "AI providers")}>
          {AI_PROVIDERS.map((p) => {
            const pStatus = status?.providers.find((s) => s.id === p.id);
            const ready = Boolean(pStatus && pStatus.active_backend !== "none");
            const isSelected = p.id === provider;
            const isDimmed = status !== null && !ready && !isSelected;
            return (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-label={providerTooltip(p.id)}
                className={`ai-provider-chip ai-brand-${p.id}${isSelected ? " active" : ""}${isDimmed ? " unconfigured" : ""}`}
                {...tip(providerTooltip(p.id))}
                onClick={() => onSelectProvider(p.id)}
              >
                <AiProviderLogo provider={p.id} />
              </button>
            );
          })}
        </div>

        <div className="ai-header-actions">
          {showNewChat && (
            <button
              type="button"
              className="ai-icon-btn"
              onClick={onNewChat}
              {...tip(tr("ai.newChat", "New chat"))}
              aria-label={tr("ai.newChat", "New chat")}
            >
              <RotateCcw size={13} />
            </button>
          )}
          <button
            type="button"
            className={`ai-icon-btn${setupOpen ? " active" : ""}${isUnconfigured ? " attention" : ""}`}
            onClick={onToggleSetup}
            {...tip(tr("ai.setup.toggle", "Quick setup & keys"))}
            aria-label={tr("ai.setup.toggle", "Quick setup & keys")}
            aria-expanded={setupOpen}
          >
            <KeyRound size={13} />
          </button>
          <button
            type="button"
            className="ai-icon-btn"
            onClick={onClose}
            {...tip(tr("ai.close", "Close"))}
            aria-label={tr("ai.close", "Close")}
          >
            <X size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}
