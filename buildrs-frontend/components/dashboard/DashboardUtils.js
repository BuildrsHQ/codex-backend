export function formatGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function relativeTime(date) {
  if (!date) return '';
  const diff = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(date).toLocaleDateString();
}

export function attentionMeta(item = {}) {
  if (item.type === 'validation') {
    return {
      badge: 'bg-[#ff6b72]/12 text-[#ff9aa0] border-[#ff6b72]/25',
      dot: 'bg-[#ff6b72]',
      label: 'Validation',
      actionLabel: item.actionLabel || 'Inspect failures',
    };
  }
  if (item.type === 'deployment') {
    return {
      badge: 'bg-[#e5b84a]/12 text-[#f0cb75] border-[#e5b84a]/25',
      dot: 'bg-[#e5b84a]',
      label: 'Deploy',
      actionLabel: item.actionLabel || 'Review deploy',
    };
  }
  return {
    badge: 'bg-[#12dce5]/12 text-[#8cf0f5] border-[#12dce5]/25',
    dot: 'bg-[#12dce5]',
    label: 'Approval',
    actionLabel: item.actionLabel || 'Review diff',
  };
}
