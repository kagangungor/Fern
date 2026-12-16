import type { FormEvent, JSX } from "react";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  aiProviderLabel,
  type AiModelEntry,
  type AiProviderId,
  type AiProviderStatus,
} from "../types";
import type { TipFn, TrFn } from "./AiHeader";

export interface RescanFeedback {
  kind: "found" | "missing" | "error";
  text: string;
}

interface AiSetupPanelProps {
  provider: AiProviderId;
  activeStatus: AiProviderStatus | null;
  keyDraft: string;
  sessionOnly: boolean;
  savingKey: boolean;
  deletingKey: boolean;
  rescanning: boolean;
  rescanFeedback: RescanFeedback | null;
  setupError: string | null;
  model: string;
  setupModelEntries: AiModelEntry[];
  tr: TrFn;
  tip: TipFn;
  onKeyDraftChange: (value: string) => void;
  onToggleSessionOnly: () => void;
  onSaveKey: (e: FormEvent) => Promise<void>;
  onDeleteKey: () => Promise<void>;
  onOpenConsole: () => void;
  onSelectModel: (modelId: string) => void;
  onOpenCliGuide: () => void;
  onRescan: () => Promise<void>;
  onEnableKeyboardFocus: () => void;
  onDisableKeyboardFocus: () => void;
  onFocusChange: (focused: boolean) => void;
}

export function AiSetupPanel({
  provider,
  activeStatus,
  keyDraft,
  sessionOnly,
  savingKey,
  deletingKey,
  rescanning,
  rescanFeedback,
  setupError,
  model,
  setupModelEntries,
  tr,
  tip,
  onKeyDraftChange,
  onToggleSessionOnly,
  onSaveKey,
  onDeleteKey,
  onOpenConsole,
  onSelectModel,
  onOpenCliGuide,
  onRescan,
  onEnableKeyboardFocus,
  onDisableKeyboardFocus,
  onFocusChange,
}: AiSetupPanelProps): JSX.Element {
  return (
    <div className="ai-setup">
      <form className="ai-setup-form" onSubmit={onSaveKey}>
        <div className="ai-setup-input-row">
          <input
            type="password"
            className="ai-setup-input"
            value={keyDraft}
            onChange={(e) => onKeyDraftChange(e.target.value)}
            onMouseDown={(e) => {
              const target = e.currentTarget;
              onEnableKeyboardFocus();
              requestAnimationFrame(() => target.focus());
            }}
            onFocus={() => {
              onEnableKeyboardFocus();
              onFocusChange(true);
            }}
            onBlur={() => {
              onFocusChange(false);
              onDisableKeyboardFocus();
            }}
            autoComplete="off"
            spellCheck={false}
            placeholder={
              activeStatus?.has_api_key
                ? tr("ai.setup.keyReplacePlaceholder", "Enter new API key to replace...")
                : tr("ai.setup.keyPlaceholder", "Paste {provider} API key...", {
                    provider: aiProviderLabel(provider),
                  })
            }
            aria-label={tr("ai.setup.apiKeyLabel", "API key")}
          />
          <button
            type="submit"
            className="ai-setup-save-btn"
            disabled={!keyDraft.trim() || savingKey}
          >
            {tr("ai.setup.save", "Save")}
          </button>
          {activeStatus?.has_api_key && (
            <button
              type="button"
              className="ai-setup-icon-btn danger"
              disabled={deletingKey}
              onClick={() => void onDeleteKey()}
              {...tip(tr("ai.setup.deleteKey", "Remove saved API key"))}
              aria-label={tr("ai.setup.deleteKey", "Remove saved API key")}
            >
              <Trash2 size={12} />
            </button>
          )}
          <button
            type="button"
            className="ai-setup-icon-btn"
            onClick={onOpenConsole}
            {...tip(tr("ai.setup.getKey", "Get API Key"))}
            aria-label={tr("ai.setup.getKey", "Get API Key")}
          >
            <ExternalLink size={12} />
          </button>
        </div>
        {setupError && <div className="ai-setup-error">{setupError}</div>}
      </form>

      <div className="ai-setup-models" role="radiogroup" aria-label={tr("ai.setup.model", "Model")}>
        {setupModelEntries.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="radio"
            aria-checked={entry.id === model}
            className={`ai-model-chip${entry.id === model ? " active" : ""}`}
            {...tip(entry.id)}
            onClick={() => onSelectModel(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div className="ai-setup-meta">
        <button
          type="button"
          role="switch"
          aria-checked={sessionOnly}
          className={`ai-session-toggle${sessionOnly ? " active" : ""}`}
          onClick={onToggleSessionOnly}
        >
          <span className="ai-session-track" aria-hidden="true">
            <span className="ai-session-thumb" />
          </span>
          <span className="ai-session-label">
            {tr(
              "ai.setup.sessionOnly",
              "Keep for this session only (do not save to vault)"
            )}
          </span>
        </button>

        <div className="ai-setup-meta-actions">
          <button
            type="button"
            className="ai-setup-ghost-btn"
            onClick={onOpenCliGuide}
          >
            <BookOpen size={11} />
            <span>{tr("ai.setup.cliGuide", "CLI guide")}</span>
          </button>
          <button
            type="button"
            className="ai-setup-ghost-btn"
            disabled={rescanning}
            onClick={() => void onRescan()}
          >
            <RefreshCw
              size={11}
              className={rescanning ? "ai-spin" : undefined}
            />
            <span>
              {rescanning
                ? tr("ai.setup.rescanning", "Scanning...")
                : tr("ai.setup.rescanCli", "Rescan CLIs")}
            </span>
          </button>
        </div>
      </div>

      {rescanFeedback && (
        <div
          className={`ai-setup-scan-status ${rescanFeedback.kind}`}
          role="status"
        >
          {rescanFeedback.kind === "found" ? (
            <CheckCircle2 size={12} aria-hidden="true" />
          ) : (
            <AlertCircle size={12} aria-hidden="true" />
          )}
          <span className="ai-setup-scan-text">{rescanFeedback.text}</span>
          {rescanFeedback.kind !== "found" && (
            <button
              type="button"
              className="ai-setup-scan-link"
              onClick={onOpenCliGuide}
            >
              <span>{tr("ai.setup.cliGuide", "CLI guide")}</span>
              <ExternalLink size={10} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
