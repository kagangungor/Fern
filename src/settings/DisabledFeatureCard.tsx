interface DisabledFeatureCardProps {
  title: string;
  desc: string;
  buttonLabel: string;
  onEnable: () => void;
}

export function DisabledFeatureCard({ title, desc, buttonLabel, onEnable }: DisabledFeatureCardProps) {
  return (
    <div className="disabled-feature-card">
      <h2 className="disabled-feature-title">{title}</h2>
      <p className="disabled-feature-desc">{desc}</p>
      <button type="button" className="disabled-feature-btn" onClick={onEnable}>
        {buttonLabel}
      </button>
    </div>
  );
}
