import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AI_MAX_IMAGES,
  imageFilesFromDataTransfer,
} from "../ai/aiImage";
import { AiComposer } from "../ai/components/AiComposer";
import { AiHeader } from "../ai/components/AiHeader";
import { AiMessageList } from "../ai/components/AiMessageList";
import { AiSetupPanel, type RescanFeedback } from "../ai/components/AiSetupPanel";
import {
  AI_DEFAULT_MODELS,
  AI_MODEL_SETTINGS,
  aiProviderLabel,
  type AiProviderId,
} from "../ai/types";
import { resolveAiSizeMode, useAiChat, type AiSizeMode } from "../ai/useAiChat";
import { resolveModelLabel, useAiModels } from "../ai/useAiModels";
import { useT } from "../i18n";
import "./NotchAiChat.css";

export interface NotchAiChatProps {
  autoFocusToken: number;
  onFocusChange: (focused: boolean) => void;
  onBusyChange: (busy: boolean) => void;
  onSizeModeChange: (mode: AiSizeMode) => void;
  onTooltip?: (text: string | null) => void;
  onEscape: () => void;
}

export const AI_TEXTAREA_MAX_HEIGHT = 76;

export function resolveTextareaHeight(
  prompt: string,
  scrollHeight: number,
  maxHeight = AI_TEXTAREA_MAX_HEIGHT
): string {
  if (prompt.length === 0) return "";
  return `${Math.min(scrollHeight, maxHeight)}px`;
}

const CONFIG_ERROR_CODES = new Set([
  "ai-not-configured",
  "api-key-missing",
  "cli-not-found",
  "cli-auth-required",
]);

const CLI_ERROR_CODES = new Set([
  "cli-not-found",
  "cli-auth-required",
]);

function readStoredModel(provider: AiProviderId): string {
  try {
    const saved = localStorage.getItem(AI_MODEL_SETTINGS[provider])?.trim();
    if (saved) return saved;
  } catch {
    /* storage unavailable */
  }
  return AI_DEFAULT_MODELS[provider];
}

function interpolate(
  template: string,
  params?: Record<string, string | number>
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    name in params ? String(params[name]) : match
  );
}

export function NotchAiChat({
  autoFocusToken,
  onFocusChange,
  onBusyChange,
  onSizeModeChange,
  onTooltip,
  onEscape,
}: NotchAiChatProps): JSX.Element {
  const tip = useCallback(
    (text: string) =>
      onTooltip
        ? {
            onMouseEnter: () => onTooltip(text),
            onMouseLeave: () => onTooltip(null),
          }
        : {},
    [onTooltip]
  );
  const t = useT();
  const tr = useCallback(
    (
      key: string,
      fallback: string,
      params?: Record<string, string | number>
    ): string => {
      const value = t(key, params);
      return value === key ? interpolate(fallback, params) : value;
    },
    [t]
  );

  const {
    messages,
    prompt,
    setPrompt,
    images,
    imageBusy,
    addImages,
    removeImage,
    captureScreen,
    snipRegion,
    capturing,
    busy,
    provider,
    selectProvider,
    status,
    refreshStatus,
    notice,
    error,
    send,
    retry,
    cancel,
    clear,
    saveKey,
    deleteKey,
    openConsole,
  } = useAiChat();

  const [setupManual, setSetupManual] = useState<boolean | null>(null);
  const [keyDraft, setKeyDraft] = useState("");
  const [sessionOnly, setSessionOnly] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [deletingKey, setDeletingKey] = useState(false);
  const [rescanning, setRescanning] = useState(false);
  const [rescanFeedback, setRescanFeedback] = useState<RescanFeedback | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [model, setModel] = useState<string>(() => readStoredModel(provider));
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const modelMenuRef = useRef<HTMLDivElement | null>(null);
  const keyboardFocusActiveRef = useRef(autoFocusToken > 0);
  const lastSizeModeRef = useRef<AiSizeMode | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragDepthRef = useRef(0);
  const onFocusChangeRef = useRef(onFocusChange);
  onFocusChangeRef.current = onFocusChange;
  const prevSetupOpenRef = useRef(false);

  const activeStatus = useMemo(
    () => status?.providers.find((p) => p.id === provider) ?? null,
    [status, provider]
  );
  const hasApiKey = activeStatus?.has_api_key ?? false;
  const { models: modelEntries, refreshModels } = useAiModels(
    provider,
    hasApiKey,
    model
  );
  const activeModelLabel = useMemo(
    () => resolveModelLabel(model, modelEntries),
    [model, modelEntries]
  );
  const setupModelEntries = useMemo(() => {
    if (modelEntries.length <= 4) return modelEntries;
    const top = modelEntries.slice(0, 4);
    if (top.some((entry) => entry.id === model)) return top;
    const current = modelEntries.find((entry) => entry.id === model);
    return current ? [current, ...modelEntries.slice(0, 3)] : top;
  }, [modelEntries, model]);

  const isUnconfigured =
    status !== null && activeStatus?.active_backend === "none";
  const autoSetup = isUnconfigured && messages.length === 0;
  const setupOpen = setupManual ?? autoSetup;

  useEffect(() => {
    setModel(readStoredModel(provider));
    setModelMenuOpen(false);
    setKeyDraft("");
    setSetupError(null);
    setRescanFeedback(null);
    setSetupManual(null);
  }, [provider]);

  useEffect(() => {
    if (setupOpen) {
      setModelMenuOpen(false);
    } else {
      setRescanFeedback(null);
    }
  }, [setupOpen]);

  useEffect(() => {
    if (!modelMenuOpen) return;
    const onPointerDown = (e: globalThis.MouseEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node)) {
        setModelMenuOpen(false);
      }
    };
    const onDocKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setModelMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onDocKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onDocKeyDown);
    };
  }, [modelMenuOpen]);

  useEffect(() => {
    if (prevSetupOpenRef.current && !setupOpen) {
      onFocusChangeRef.current(false);
    }
    prevSetupOpenRef.current = setupOpen;
  }, [setupOpen]);

  const enableKeyboardFocus = useCallback(() => {
    keyboardFocusActiveRef.current = true;
    invoke("set_window_keyboard_focus", { enabled: true }).catch(() => {});
  }, []);

  const disableKeyboardFocus = useCallback(() => {
    if (!keyboardFocusActiveRef.current) return;
    keyboardFocusActiveRef.current = false;
    invoke("set_window_keyboard_focus", { enabled: false }).catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      setKeyDraft("");
      onFocusChangeRef.current(false);
      if (keyboardFocusActiveRef.current) {
        keyboardFocusActiveRef.current = false;
        invoke("set_window_keyboard_focus", { enabled: false }).catch(() => {});
      }
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);

  useLayoutEffect(() => {
    const nextMode = resolveAiSizeMode({
      setupOpen,
      messageCount: messages.length,
      imageCount: images.length,
    });
    if (lastSizeModeRef.current === nextMode) return;
    lastSizeModeRef.current = nextMode;
    onSizeModeChange(nextMode);
  }, [setupOpen, messages.length, images.length, onSizeModeChange]);

  useEffect(() => {
    if (autoFocusToken > 0) {
      keyboardFocusActiveRef.current = true;
      if (!setupOpen) {
        textareaRef.current?.focus();
      }
    }
  }, [autoFocusToken, setupOpen]);

  useLayoutEffect(() => {
    if (setupOpen || messages.length === 0) return;
    const container = messagesContainerRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [messages, setupOpen]);

  const hasPrompt = prompt.length > 0;

  useLayoutEffect(() => {
    if (setupOpen) return;
    const el = textareaRef.current;
    if (!el) return;
    if (prompt.length === 0) {
      el.style.height = "";
      return;
    }
    el.style.height = "auto";
    el.style.height = resolveTextareaHeight(prompt, el.scrollHeight);
  }, [prompt, setupOpen]);

  useEffect(() => {
    if (setupOpen || !hasPrompt || typeof ResizeObserver === "undefined") {
      return;
    }
    const el = textareaRef.current;
    if (!el) return;
    let lastWidth = Math.round(el.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const nextWidth = Math.round(entries[0]?.contentRect.width ?? lastWidth);
      if (nextWidth === lastWidth) return;
      lastWidth = nextWidth;
      if (el.value.length === 0) {
        el.style.height = "";
        return;
      }
      el.style.height = "auto";
      el.style.height = resolveTextareaHeight(el.value, el.scrollHeight);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [setupOpen, hasPrompt]);

  const mascotSrc = busy
    ? "/mascot/working.svg"
    : error
      ? "/mascot/error.svg"
      : "/mascot/idle.svg";

  const providerTooltip = useCallback(
    (id: AiProviderId): string => {
      const label = aiProviderLabel(id);
      const pStatus = status?.providers.find((p) => p.id === id);
      if (!pStatus) return label;
      if (pStatus.active_backend === "api") {
        return `${label} (${tr("ai.backend.api", "API")})`;
      }
      if (pStatus.active_backend === "cli") {
        return `${label} (${tr("ai.backend.cli", "CLI")})`;
      }
      return `${label} (${tr("ai.backend.none", "Not configured")})`;
    },
    [status, tr]
  );

  const translateError = useCallback(
    (code: string): string => {
      const providerName = aiProviderLabel(provider);
      switch (code) {
        case "ai-not-configured":
          return tr(
            "ai.error.notConfigured",
            "{provider} is not configured. Add an API key or install its CLI.",
            { provider: providerName }
          );
        case "api-key-missing":
          return tr(
            "ai.error.apiKeyMissing",
            "Missing API key for {provider}.",
            { provider: providerName }
          );
        case "cli-not-found":
          return tr(
            "ai.error.cliNotFound",
            "{provider} CLI was not found on your PATH.",
            { provider: providerName }
          );
        case "cli-auth-required":
          return tr(
            "ai.error.cliAuthRequired",
            "{provider} CLI requires sign-in before use.",
            { provider: providerName }
          );
        case "cli-timeout":
          return tr(
            "ai.error.cliTimeout",
            "Request timed out. Please try again."
          );
        case "image-limit":
          return tr(
            "ai.error.imageLimit",
            "You can attach up to {max} images per message.",
            { max: AI_MAX_IMAGES }
          );
        case "image-unsupported":
          return tr("ai.error.imageUnsupported", "Unsupported image format.");
        case "image-too-large":
          return tr("ai.error.imageTooLarge", "Image file is too large.");
        case "image-decode-failed":
          return tr(
            "ai.error.imageDecodeFailed",
            "Could not read the selected image."
          );
        default:
          return code;
      }
    },
    [provider, tr]
  );

  const handleToggleSetup = () => {
    setSetupError(null);
    setSetupManual((prev) => !(prev ?? autoSetup));
  };

  const handleSaveKey = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = keyDraft.trim();
    if (!trimmed || savingKey) return;
    setSavingKey(true);
    setSetupError(null);
    try {
      await saveKey(provider, trimmed, sessionOnly);
      void refreshModels(true);
      setKeyDraft("");
      setSessionOnly(false);
      setSetupManual(false);
      onFocusChangeRef.current(false);
    } catch (err) {
      setSetupError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingKey(false);
    }
  };

  const handleDeleteKey = async () => {
    if (deletingKey) return;
    setDeletingKey(true);
    setSetupError(null);
    try {
      await deleteKey(provider);
      setKeyDraft("");
    } catch (err) {
      setSetupError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingKey(false);
    }
  };

  const handleModelChange = (nextModel: string) => {
    setModel(nextModel);
    const settingKey = AI_MODEL_SETTINGS[provider];
    try {
      localStorage.setItem(settingKey, nextModel);
    } catch {
      /* storage unavailable */
    }
    invoke("save_setting", { key: settingKey, value: nextModel }).catch(
      () => {}
    );
  };

  const handleRescan = async () => {
    if (rescanning) return;
    setRescanning(true);
    setRescanFeedback(null);
    const startedAt = Date.now();
    try {
      const snap = await refreshStatus(true);
      const elapsed = Date.now() - startedAt;
      if (elapsed < 380) {
        await new Promise((resolve) => setTimeout(resolve, 380 - elapsed));
      }
      if (!snap) {
        setRescanFeedback({
          kind: "error",
          text: tr("ai.setup.cliScanFailed", "Could not scan CLIs"),
        });
        return;
      }
      const found = snap.providers.find((p) => p.id === provider)?.cli_installed ?? false;
      const providerName = aiProviderLabel(provider);
      setRescanFeedback(
        found
          ? {
              kind: "found",
              text: tr("ai.setup.cliFound", "{provider} CLI found", {
                provider: providerName,
              }),
            }
          : {
              kind: "missing",
              text: tr("ai.setup.cliNotFound", "{provider} CLI not found", {
                provider: providerName,
              }),
            }
      );
    } catch {
      setRescanFeedback({
        kind: "error",
        text: tr("ai.setup.cliScanFailed", "Could not scan CLIs"),
      });
    } finally {
      setRescanning(false);
    }
  };

  const handleOpenCliGuide = () => {
    disableKeyboardFocus();
    onTooltip?.(null);
    invoke("open_settings_window", { page: "ai-cli-guide" }).catch(() => {});
  };

  const handleCopyMessage = (msgId: string, text: string) => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedMsgId(msgId);
        if (copyTimerRef.current !== null) {
          clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = setTimeout(() => {
          setCopiedMsgId(null);
          copyTimerRef.current = null;
        }, 1500);
      })
      .catch(() => {});
  };

  const handleSend = () => {
    if (busy || (prompt.trim().length === 0 && images.length === 0)) return;
    setSetupManual(false);
    void send();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (modelMenuOpen) {
        setModelMenuOpen(false);
        return;
      }
      e.currentTarget.blur();
      disableKeyboardFocus();
      onEscape();
      return;
    }
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing
    ) {
      e.preventDefault();
      handleSend();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedImages = imageFilesFromDataTransfer(e.clipboardData);
    if (pastedImages.length > 0) {
      e.preventDefault();
      void addImages(pastedImages);
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragActive(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    const droppedImages = imageFilesFromDataTransfer(e.dataTransfer);
    if (droppedImages.length > 0) {
      void addImages(droppedImages);
    }
  };

  const handleCaptureContextMenu = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (!busy && !capturing && images.length < AI_MAX_IMAGES) {
      void captureScreen("window");
    }
  };

  const canSend =
    !busy && (prompt.trim().length > 0 || images.length > 0);
  const canRetry =
    !busy && messages.some((m) => m.role === "user");
  const isConfigError = error !== null && CONFIG_ERROR_CODES.has(error);
  const isCliError = error !== null && CLI_ERROR_CODES.has(error);
  const atImageLimit = images.length >= AI_MAX_IMAGES;
  const showNewChat = messages.length > 0 || busy;

  return (
    <div className="ai-chat-panel">
      {/* Shared SVG gradient for Gemini mark so multiple instances never duplicate IDs */}
      <svg className="ai-svg-defs" width="0" height="0" aria-hidden="true">
        <defs>
          <linearGradient id="fern-gemini-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#4E86F7" />
            <stop offset="52%" stopColor="#9B72CB" />
            <stop offset="100%" stopColor="#D96570" />
          </linearGradient>
        </defs>
      </svg>

      <AiHeader
        provider={provider}
        status={status}
        setupOpen={setupOpen}
        isUnconfigured={isUnconfigured}
        showNewChat={showNewChat}
        model={model}
        activeModelLabel={activeModelLabel}
        modelEntries={modelEntries}
        modelMenuOpen={modelMenuOpen}
        modelMenuRef={modelMenuRef}
        tr={tr}
        tip={tip}
        providerTooltip={providerTooltip}
        onTooltip={onTooltip}
        onToggleModelMenu={() => setModelMenuOpen((v) => !v)}
        onSelectModel={(modelId) => {
          handleModelChange(modelId);
          setModelMenuOpen(false);
        }}
        onSelectProvider={selectProvider}
        onNewChat={() => {
          onTooltip?.(null);
          clear();
        }}
        onToggleSetup={handleToggleSetup}
        onClose={() => {
          disableKeyboardFocus();
          onTooltip?.(null);
          onEscape();
        }}
      />

      {/* Notice pill (chat view only) */}
      {!setupOpen && notice && (
        <div className="ai-notice" role="status">
          {notice}
        </div>
      )}

      {/* Error banner (chat view only; setup has its own inline error) */}
      {!setupOpen && error && (
        <div className="ai-error" role="alert">
          <span className="ai-error-text">{translateError(error)}</span>
          <div className="ai-error-actions">
            {isCliError && (
              <button
                type="button"
                className="ai-pill-btn"
                onClick={handleOpenCliGuide}
              >
                {tr("ai.guide", "Guide")}
              </button>
            )}
            {isConfigError && (
              <button
                type="button"
                className="ai-pill-btn"
                onClick={() => setSetupManual(true)}
              >
                {tr("ai.configure", "Configure")}
              </button>
            )}
            {canRetry && (
              <button
                type="button"
                className="ai-pill-btn primary"
                onClick={() => void retry()}
              >
                {tr("ai.retry", "Retry")}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main body: Compact Inline Setup OR Message Stream */}
      {setupOpen ? (
        <AiSetupPanel
          provider={provider}
          activeStatus={activeStatus}
          keyDraft={keyDraft}
          sessionOnly={sessionOnly}
          savingKey={savingKey}
          deletingKey={deletingKey}
          rescanning={rescanning}
          rescanFeedback={rescanFeedback}
          setupError={setupError}
          model={model}
          setupModelEntries={setupModelEntries}
          tr={tr}
          tip={tip}
          onKeyDraftChange={setKeyDraft}
          onToggleSessionOnly={() => setSessionOnly((v) => !v)}
          onSaveKey={handleSaveKey}
          onDeleteKey={handleDeleteKey}
          onOpenConsole={() => void openConsole(provider)}
          onSelectModel={handleModelChange}
          onOpenCliGuide={handleOpenCliGuide}
          onRescan={handleRescan}
          onEnableKeyboardFocus={enableKeyboardFocus}
          onDisableKeyboardFocus={disableKeyboardFocus}
          onFocusChange={onFocusChange}
        />
      ) : (
        <AiMessageList
          messages={messages}
          imageCount={images.length}
          mascotSrc={mascotSrc}
          copiedMsgId={copiedMsgId}
          containerRef={messagesContainerRef}
          tr={tr}
          tip={tip}
          onCopyMessage={handleCopyMessage}
        />
      )}

      {/* Composer (hidden while inline setup is open to avoid visual clutter) */}
      {!setupOpen && (
        <AiComposer
          provider={provider}
          prompt={prompt}
          images={images}
          busy={busy}
          imageBusy={imageBusy}
          capturing={capturing}
          atImageLimit={atImageLimit}
          canSend={canSend}
          dragActive={dragActive}
          textareaRef={textareaRef}
          fileInputRef={fileInputRef}
          tr={tr}
          tip={tip}
          onTooltip={onTooltip}
          onPromptChange={setPrompt}
          onAddImages={(files) => void addImages(files)}
          onRemoveImage={removeImage}
          onCaptureScreen={() => void captureScreen("screen")}
          onCaptureContextMenu={handleCaptureContextMenu}
          onSnipRegion={() => void snipRegion()}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onEnableKeyboardFocus={enableKeyboardFocus}
          onDisableKeyboardFocus={disableKeyboardFocus}
          onFocusChange={onFocusChange}
          onSend={handleSend}
          onCancel={cancel}
        />
      )}
    </div>
  );
}
