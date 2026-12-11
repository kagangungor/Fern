import type { SettingRowProps } from "./types";

export function SettingRow({
  id,
  icon: Icon,
  label,
  desc,
  action,
  danger,
  divider = true,
  stacked,
  nested,
  onClick,
  children,
}: SettingRowProps) {
  const className = [
    "setting-item",
    action ? "action" : "",
    danger ? "danger" : "",
    stacked ? "stacked" : "",
    nested ? "nested" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <div id={id} className={className} onClick={onClick}>
        <div className="setting-icon-bg">
          <Icon size={14} strokeWidth={1.5} />
        </div>
        <div className="setting-info">
          <span className="setting-label">{label}</span>
          {desc && <span className="setting-desc">{desc}</span>}
        </div>
        {children}
      </div>
      {divider && <div className="setting-divider" />}
    </>
  );
}
