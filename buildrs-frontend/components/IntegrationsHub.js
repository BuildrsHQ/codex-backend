import { useRouter } from 'next/router';
import { IntegrationAppLogo } from './IntegrationLogos';

export default function IntegrationsHub({ integrations }) {
  const router = useRouter();

  if (integrations === null) {
    return <p className="text-muted text-sm">Loading integrations...</p>;
  }

  if (integrations.length === 0) {
    return (
      <div className="col-span-4 text-center py-8">
        <p className="text-muted text-sm">No integrations connected yet</p>
        <button
          type="button"
          onClick={() => router.push('/integrations')}
          className="text-sm text-[#12dce5] hover:text-[#68f7ff] mt-2 inline-block bg-transparent border-none cursor-pointer"
        >
          Connect Integrations →
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      {integrations.map((integration) => (
        <div
          key={integration.platform}
          className="integration-card p-4 rounded-xl border border-white/[0.08] bg-[#101d2c]/80 hover:border-white/20 cursor-pointer transition"
          onClick={() => router.push('/integrations')}
        >
          <div className="w-12 h-12 mb-3 flex items-center justify-center rounded-xl bg-white/[0.04] p-2 border border-white/[0.06]">
            <IntegrationAppLogo provider={integration.platform} className="w-7 h-7" />
          </div>
          <div className="font-semibold text-sm mb-1 text-white">{integration.name}</div>
          <span className={`badge ${integration.connected ? 'badge-green' : 'badge-gray'} px-2 py-0.5 rounded text-[11px]`}>
            {integration.connected ? 'Connected' : 'Not Connected'}
          </span>
        </div>
      ))}
    </div>
  );
}
