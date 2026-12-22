import type {
  ClipboardEvent,
  DragEvent,
  JSX,
  KeyboardEvent,
  MouseEvent,
  RefObject,
} from "react";
import { ArrowUp, Camera, Crop, ImagePlus, Square, X } from "lucide-react";
import { imageFilesFrom } from "../aiImage";
import { aiProviderLabel, type AiImage, type AiProviderId } from "../types";
import type { TipFn, TrFn } from "./AiHeader";

interface AiComposerProps {
  provider: AiProviderId;
  prompt: string;
  images: AiImage[];
  busy: boolean;
  imageBusy: boolean;
  capturing: boolean;
  atImageLimit: boolean;
  canSend: boolean;
  dragActive: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  fileInputRef: RefObject<HTMLInputElement | null>;
  tr: TrFn;
  tip: TipFn;
  onTooltip?: (text: string | null) => void;
  onPromptChange: (value: string) => void;
  onAddImages: (files: File[]) => void;
  onRemoveImage: (id: string) => void;
  onCaptureScreen: () => void;
  onCaptureContextMenu: (e: MouseEvent<HTMLButtonElement>) => void;
  onSnipRegion: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  onDragEnter: (e: DragEvent<HTMLDivElement>) => void;
  onDragOver: (e: DragEvent<HTMLDivElement>) => void;
  onDragLeave: (e: DragEvent<HTMLDivElement>) => void;
  onDrop: (e: DragEvent<HTMLDivElement>) => void;
  onEnableKeyboardFocus: () => void;
  onDisableKeyboardFocus: () => void;
  onFocusChange: (focused: boolean) => void;
  onSend: () => void;
  onCancel: () => void;
}

export function AiComposer({
  provider,
  prompt,
  images,
  busy,
  imageBusy,
  capturing,
  atImageLimit,
  canSend,
  dragActive,
  textareaRef,
  fileInputRef,
  tr,
  tip,
  onTooltip,
  onPromptChange,
  onAddImages,
  onRemoveImage,
  onCaptureScreen,
  onCaptureContextMenu,
  onSnipRegion,
  onKeyDown,
  onPaste,
  onDragEnter,
  onDragOver,
  onDragLeave,
  onDrop,
  onEnableKeyboardFocus,
  onDisableKeyboardFocus,
  onFocusChange,
  onSend,
  onCancel,
}: AiComposerProps): JSX.Element {
  return (
    <div
      className={`ai-composer${dragActive ? " drag-active" : ""}`}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {images.length > 0 && (
        <div className="ai-attach-strip">
          {images.map((img) => (
            <div key={img.id} className="ai-attach-item">
              <img
                src={img.dataUrl}
                alt={img.name}
                className="ai-attach-thumb"
                draggable={false}
              />
              <button
                type="button"
                className="ai-attach-remove"
                onClick={() => {
                  onTooltip?.(null);
                  onRemoveImage(img.id);
                }}
                {...tip(tr("ai.removeImage", "Remove image"))}
                aria-label={tr("ai.removeImage", "Remove image")}
              >
                <X size={9} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="ai-composer-row">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="ai-file-input"
          onChange={(e) => {
            const picked = imageFilesFrom(e.target.files);
            if (picked.length > 0) {
              onAddImages(picked);
            }
            e.target.value = "";
          }}
        />

        <div className="ai-composer-tools">
          <button
            type="button"
            className="ai-composer-btn"
            disabled={busy || imageBusy || atImageLimit}
            onClick={() => fileInputRef.current?.click()}
            {...tip(tr("ai.attachImage", "Attach image"))}
            aria-label={tr("ai.attachImage", "Attach image")}
          >
            <ImagePlus size={14} />
          </button>
          <button
            type="button"
            className={`ai-composer-btn${capturing ? " capturing" : ""}`}
            disabled={busy || capturing || atImageLimit}
            onClick={onCaptureScreen}
            onContextMenu={onCaptureContextMenu}
            {...tip(
              tr(
                "ai.captureTooltip",
                "Click to capture screen · Right-click for active window"
              )
            )}
            aria-label={tr("ai.captureScreen", "Capture screen")}
          >
            <Camera size={14} />
          </button>
          <button
            type="button"
            className={`ai-composer-btn${capturing ? " capturing" : ""}`}
            disabled={busy || capturing || atImageLimit}
            onClick={onSnipRegion}
            {...tip(tr("ai.snipTooltip", "Select screen region"))}
            aria-label={tr("ai.snipRegion", "Select screen region")}
          >
            <Crop size={14} />
          </button>
        </div>

        <textarea
          ref={textareaRef}
          rows={1}
          className="ai-textarea"
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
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
          placeholder={tr("ai.placeholder", "Ask {provider}...", {
            provider: aiProviderLabel(provider),
          })}
          aria-label={tr("ai.inputLabel", "Message input")}
        />

        {busy ? (
          <button
            type="button"
            className="ai-send-btn stop"
            onClick={onCancel}
            {...tip(tr("ai.stop", "Stop generating"))}
            aria-label={tr("ai.stop", "Stop generating")}
          >
            <Square size={11} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            className="ai-send-btn"
            disabled={!canSend}
            onClick={onSend}
            {...tip(tr("ai.send", "Send message"))}
            aria-label={tr("ai.send", "Send message")}
          >
            <ArrowUp size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
