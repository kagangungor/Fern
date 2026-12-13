import { useState, useEffect, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export interface SettingGroupProps {
  id?: string;
  title?: ReactNode;
  children: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  collapsedSummary?: string;
  danger?: boolean;
}

export function SettingGroup({
  id,
  title,
  children,
  collapsible = false,
  defaultOpen = true,
  collapsedSummary,
  danger = false,
}: SettingGroupProps) {
  const [open, setOpen] = useState(collapsible ? defaultOpen : true);

  useEffect(() => {
    if (!collapsible || !id) return;
    const handleExpand = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail === id) setOpen(true);
    };
    window.addEventListener("fern-expand-section", handleExpand);
    return () => window.removeEventListener("fern-expand-section", handleExpand);
  }, [collapsible, id]);

  const useCollapsedCard = Boolean(collapsible && !open && collapsedSummary);

  return (
    <section
      id={id}
      className={`setting-section${danger ? " setting-section--danger" : ""}${collapsible && !open ? " collapsed" : ""}`}
    >
      {title &&
        (collapsible && !useCollapsedCard ? (
          <button
            type="button"
            className="setting-group-label setting-section-header"
            onClick={() => setOpen((prev) => !prev)}
            aria-expanded={open}
          >
            <span>{title}</span>
            <ChevronDown size={14} strokeWidth={2} className="setting-section-chevron" />
          </button>
        ) : (
          <div className="setting-group-label">{title}</div>
        ))}

      {open ? (
        <div className={`setting-group setting-group--menu${danger ? " setting-group--danger" : ""}`}>
          {children}
        </div>
      ) : (
        collapsedSummary && (
          <button
            type="button"
            className="setting-collapsed-card"
            onClick={() => setOpen(true)}
            aria-expanded={false}
          >
            <span>{collapsedSummary}</span>
            <ChevronDown size={14} strokeWidth={2} />
          </button>
        )
      )}
    </section>
  );
}
