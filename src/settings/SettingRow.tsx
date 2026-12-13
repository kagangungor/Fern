import type { SettingRowProps } from "./types";

export function SettingRow({
  id,
  icon: Icon,
  showIcon = false,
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
  const renderIcon = Boolean(Icon && (showIcon || action || danger));

  const className = [
    "setting-item",
    action ? "action" : "",
    danger ? "danger" : "",
    stacked ? "stacked" : "",
    nested ? "nested" : "",
    renderIcon ? "has-icon" : "no-icon",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <div id={id} className={className} onClick={onClick}>
        {renderIcon && Icon && (
          <div className={`setting-icon-bg${danger ? " setting-icon-bg--danger" : ""}`}>
            <Icon size={15} strokeWidth={1.75} />
          </div>
        )}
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
