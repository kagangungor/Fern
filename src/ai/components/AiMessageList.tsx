import type { JSX, RefObject } from "react";
import { Check, Copy } from "lucide-react";
import { AiMarkdown } from "../AiMarkdown";
import type { AiChatMessage } from "../types";
import type { TipFn, TrFn } from "./AiHeader";

interface AiMessageListProps {
  messages: AiChatMessage[];
  imageCount: number;
  mascotSrc: string;
  copiedMsgId: string | null;
  containerRef: RefObject<HTMLDivElement | null>;
  tr: TrFn;
  tip: TipFn;
  onCopyMessage: (msgId: string, text: string) => void;
}

export function AiMessageList({
  messages,
  imageCount,
  mascotSrc,
  copiedMsgId,
  containerRef,
  tr,
  tip,
  onCopyMessage,
}: AiMessageListProps): JSX.Element {
  return (
    <div
      className={`ai-messages${messages.length === 0 && imageCount === 0 ? " is-empty" : ""}`}
      ref={containerRef}
    >
      {messages.length === 0 ? (
        imageCount === 0 ? (
          <div className="ai-empty">
            <img
              className="ai-empty-mascot"
              src={mascotSrc}
              alt=""
              draggable={false}
            />
            <span className="ai-empty-hint">
              {tr("ai.emptyHint", "Ask anything, paste an image, or capture your screen.")}
            </span>
          </div>
        ) : null
      ) : (
        messages.map((msg) => {
          const isUser = msg.role === "user";
          const isThinking = !isUser && msg.streaming && !msg.text.trim();
          const showCopy = !isUser && !msg.streaming && msg.text.trim().length > 0;
          return (
            <div
              key={msg.id}
              className={`ai-msg ${isUser ? "ai-msg-user" : "ai-msg-assistant"}`}
            >
              {isUser ? (
                <div className="ai-bubble-user">
                  {msg.images && msg.images.length > 0 && (
                    <div className="ai-msg-images">
                      {msg.images.map((img) => (
                        <img
                          key={img.id}
                          src={img.dataUrl}
                          alt={img.name}
                          className="ai-msg-thumb"
                          draggable={false}
                        />
                      ))}
                    </div>
                  )}
                  {msg.text && <div className="ai-msg-text">{msg.text}</div>}
                </div>
              ) : (
                <div className="ai-bubble-assistant">
                  {isThinking ? (
                    <div
                      className="ai-thinking"
                      aria-label={tr("ai.thinking", "Thinking...")}
                    >
                      <span />
                      <span />
                      <span />
                    </div>
                  ) : (
                    <AiMarkdown text={msg.text} />
                  )}
                  {showCopy && (
                    <div className="ai-msg-actions">
                      <button
                        type="button"
                        className="ai-msg-copy-btn"
                        onClick={() => onCopyMessage(msg.id, msg.text)}
                        {...tip(tr("ai.copy", "Copy"))}
                        aria-label={tr("ai.copy", "Copy")}
                      >
                        {copiedMsgId === msg.id ? (
                          <Check size={11} />
                        ) : (
                          <Copy size={11} />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
