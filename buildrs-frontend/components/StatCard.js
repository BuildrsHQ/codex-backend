import { BuildrsIcon } from './BuildrsSvg';

const DEFAULT_ICON_NAMES = {
  blue: 'projects',
  green: 'specs',
  orange: 'deploy',
  purple: 'teams',
};

const TINTS = {
  blue: '#12dce5',
  green: '#03ba03',
  orange: '#e5b84a',
  purple: '#8a38f5',
};

export default function StatCard({ value, label, color = 'blue', icon, trend, subtext, onClick }) {
  const Icon = icon || null;
  const iconName = DEFAULT_ICON_NAMES[color] || DEFAULT_ICON_NAMES.blue;
  const tint = TINTS[color] || TINTS.blue;

  return (
    <div
      className={`dash-kpi dash-kpi-${color} ${onClick ? 'dash-kpi-link' : ''}`}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') onClick(); } : undefined}
    >
      <div className="dash-kpi-head">
        <span className="dash-kpi-eyebrow">{label}</span>
        <span className="dash-kpi-ico">
          {Icon ? (
            <Icon className="w-4 h-4" style={{ color: tint }} />
          ) : (
            <BuildrsIcon name={iconName} className="w-4 h-4" />
          )}
        </span>
      </div>
      <div className="dash-kpi-value">{value ?? 0}</div>
      <div className="dash-kpi-meta-row">
        <div className="dash-kpi-meta">{subtext || '\u00A0'}</div>
        {trend && (
          <span className={`dash-kpi-trend ${trend === 'up' ? 'up' : trend === 'down' ? 'down' : ''}`}>
            {trend === 'up' ? '↑' : trend === 'down' ? '↓' : '•'}
          </span>
        )}
      </div>
    </div>
  );
}