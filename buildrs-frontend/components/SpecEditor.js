import { useState, useEffect, useRef } from 'react';
import { AlertTriangle, CheckCircle, XCircle } from 'lucide-react';
import dynamic from 'next/dynamic';
import { SpecContractGlyph } from './DashboardIcons';
const MonacoEditor = dynamic(() => import('@monaco-editor/react'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full min-h-[320px] items-center justify-center bg-[#0a0d15] p-6">
      <div className="w-full max-w-md space-y-2.5">
        <div className="h-3.5 w-2/3 animate-pulse rounded bg-white/[0.08]" />
        <div className="h-3 w-full animate-pulse rounded bg-white/[0.05]" />
        <div className="h-3 w-5/6 animate-pulse rounded bg-white/[0.05]" />
      </div>
    </div>
  ),
});
import { apiFetch } from '../lib/api';

export default function SpecEditor({ specId, workspaceId, projectId: projectIdProp, onDriftDetected }) {
  const [spec, setSpec] = useState(null);
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [driftWarnings, setDriftWarnings] = useState([]);
  const [activeTab, setActiveTab] = useState('spec');
  const [codeContent, setCodeContent] = useState('');
  const [codePath, setCodePath] = useState('');
  const [targetFile, setTargetFile] = useState('');
  const [projectId, setProjectId] = useState(projectIdProp || '');
  const editorRef = useRef(null);

  useEffect(() => {
    if (projectIdProp) setProjectId(projectIdProp);
  }, [projectIdProp]);

  useEffect(() => {
    if (specId) {
      loadSpec();
    }
  }, [specId]);

  const loadSpec = async () => {
    try {
      const result = await apiFetch(`/api/v1/specs/${specId}`);
      if (result.success && result.spec) {
        setSpec(result.spec);
        setContent(result.spec.content);
        if (result.spec.projectId) setProjectId(result.spec.projectId);
      }
    } catch (err) {
      console.error('Failed to load spec:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await apiFetch('/api/v1/specs', {
        method: 'POST',
        body: JSON.stringify({
          projectId: projectId || spec?.projectId,
          title: spec?.title || 'New Spec',
          content,
          targetFiles: spec?.targetFiles || [],
          targetModules: spec?.targetModules || [],
          assertions: spec?.assertions || [],
          description: spec?.description || '',
          architecturalRules: spec?.architecturalRules || [],
          requirements: spec?.requirements || [],
          forbiddenImports: spec?.forbiddenImports || [],
          constraints: spec?.constraints || [],
          verificationCommand: spec?.verificationCommand || '',
          coverageThreshold: spec?.coverageThreshold ?? null,
          specId,
        }),
      });
    } catch (err) {
      console.error('Save error:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleRunVerification = async () => {
    try {
      const result = await apiFetch('/api/v1/specs/verify', {
        method: 'POST',
        body: JSON.stringify({ specId, projectId: projectId || spec?.projectId, workspaceId }),
      });
      if (result.success) {
        setDriftWarnings(result.failedAssertions > 0 ? result.results.filter(r => !r.passed) : []);
        onDriftDetected?.(result);
      }
    } catch (err) {
      console.error('Verification error:', err);
    }
  };

  const handleTargetFileChange = async (filePath) => {
    setTargetFile(filePath);
    try {
      const result = await apiFetch('/api/code-editor', {
        method: 'POST',
        body: JSON.stringify({ path: filePath, workspaceId }),
      });
      if (result.file) {
        setCodeContent(result.file.content);
        setCodePath(filePath);
      }
    } catch (err) {
      console.error('Failed to load file:', err);
    }
  };

  const runASTDriftCheck = async () => {
    try {
      const report = await apiFetch('/api/v1/specs/drift-report', {
        method: 'POST',
        body: JSON.stringify({ projectId: projectId || spec?.projectId, workspaceId }),
      });
      if (report.success && report.report) {
        setDriftWarnings(report.report.reports || []);
        onDriftDetected?.(report.report);
      }
    } catch (err) {
      console.error('Drift report error:', err);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 overflow-hidden" role="status" aria-label="Loading spec editor">
        <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#0a0d15] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="h-5 w-5 animate-pulse rounded bg-[#9a4ff8]/25" />
            <div className="h-4 w-36 animate-pulse rounded bg-white/[0.08]" />
          </div>
          <div className="flex gap-2">
            <div className="h-7 w-16 animate-pulse rounded-md bg-white/[0.06]" />
            <div className="h-7 w-20 animate-pulse rounded-md bg-white/[0.06]" />
            <div className="h-7 w-14 animate-pulse rounded-md bg-[#12dce5]/25" />
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-white/[0.08]">
          <div className="h-[340px] bg-[#0f131c] p-5 space-y-2.5">
            <div className="h-3.5 w-1/2 animate-pulse rounded bg-white/[0.07]" />
            <div className="h-3 w-5/6 animate-pulse rounded bg-white/[0.05]" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-white/[0.05]" />
          </div>
          <div className="h-[340px] bg-[#0f131c] p-5 space-y-3">
            <div className="h-3.5 w-24 animate-pulse rounded bg-white/[0.07]" />
            <div className="h-20 animate-pulse rounded-lg bg-[#0a0d15]" />
            <div className="h-16 animate-pulse rounded-lg bg-[#0a0d15]" />
          </div>
        </div>
      </div>
    );
  }

  const parseFrontmatter = (content) => {
    if (!content.startsWith('---')) return null;
    const endIdx = content.indexOf('---', 3);
    if (endIdx === -1) return null;
    const frontmatter = content.substring(3, endIdx).trim();
    const body = content.substring(endIdx + 3).trim();
    return { frontmatter, body };
  };

  const parsed = parseFrontmatter(content || '');

  return (
    <div className="flex flex-col h-full bg-[#101d2c]/90 rounded-xl border border-white/[0.08] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/[0.08] bg-[#0a0d15]">
        <div className="flex items-center gap-2.5">
          <SpecContractGlyph className="w-4 h-4" />
          <span className="text-[13px] font-semibold text-white">
            {spec?.title || 'Spec Editor'}
          </span>
          {spec?.specId && (
            <span className="rounded border border-[#9a4ff8]/30 bg-[#9a4ff8]/12 px-2 py-0.5 font-mono text-[11px] text-[#c795e8]">
              {spec.specId}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleRunVerification}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#56e5a9]/25 bg-[#56e5a9]/10 px-3 py-1.5 text-[11px] font-semibold text-[#56e5a9] transition hover:bg-[#56e5a9]/20"
          >
            <CheckCircle className="w-3.5 h-3.5" /> Verify
          </button>
          <button
            onClick={runASTDriftCheck}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#e5b84a]/25 bg-[#e5b84a]/10 px-3 py-1.5 text-[11px] font-semibold text-[#e5b84a] transition hover:bg-[#e5b84a]/20"
          >
            <AlertTriangle className="w-3.5 h-3.5" /> Drift Check
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="rounded-md bg-[#12dce5] px-3 py-1.5 text-[11px] font-bold text-[#0a0d15] transition hover:bg-[#68f7ff] disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>

      <div className="flex border-b border-white/[0.08] bg-[#0f131c]">
        <button
          onClick={() => setActiveTab('spec')}
          className={`px-4 py-2 text-[12px] font-semibold border-b-2 transition-colors ${
            activeTab === 'spec' ? 'border-[#12dce5] text-[#a4edf0]' : 'border-transparent text-[#909cad] hover:text-white'
          }`}
        >
          .spec.md
        </button>
        {targetFile && (
          <button
            onClick={() => setActiveTab('code')}
            className={`px-4 py-2 text-[12px] font-semibold border-b-2 transition-colors ${
              activeTab === 'code' ? 'border-[#54a4f2] text-[#b0c6ff]' : 'border-transparent text-[#909cad] hover:text-white'
            }`}
          >
            {targetFile.split('/').pop()}
          </button>
        )}
      </div>

      <div className="flex-1 overflow-hidden">
        {activeTab === 'spec' && (
          <div className="flex h-full">
            <div className="w-1/2 border-r border-white/[0.08]">
              <MonacoEditor
                height="100%"
                language="markdown"
                value={content}
                onChange={(value) => setContent(value || '')}
                options={{
                  minimap: { enabled: false },
                  fontSize: 13,
                  lineNumbers: 'on',
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  padding: { top: 10 },
                }}
                onMount={(editor) => { editorRef.current = editor; }}
                style={{ background: '#0f131c' }}
              />
            </div>
            <div className="w-1/2 p-4 overflow-auto bg-[#0f131c]">
              {parsed && (
                <div className="space-y-4">
                  <div>
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#909cad] mb-2">Frontmatter</h4>
                    <div className="text-[12px] text-[#dee2f6] bg-[#0a0d15] border border-white/[0.06] p-3 rounded-lg font-mono">
                      {parsed.frontmatter}
                    </div>
                  </div>
                  {spec?.assertions && spec.assertions.length > 0 && (
                    <div>
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#909cad] mb-2">Assertions</h4>
                      <div className="space-y-1.5">
                        {spec.assertions.map((a, i) => (
                          <div key={i} className="flex items-center gap-2 text-[12px]">
                            {a.passed !== false ? (
                              <CheckCircle className="w-3.5 h-3.5 text-[#56e5a9]" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-[#ec8f8f]" />
                            )}
                            <span className="text-[#dee2f6]">{a.rule}</span>
                            <span className="text-[#909cad] font-mono">→ {a.target}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {spec?.targetModules && spec.targetModules.length > 0 && (
                    <div>
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#909cad] mb-2">Target Modules</h4>
                      <div className="space-y-1.5">
                        {spec.targetModules.map((m, i) => (
                          <button
                            key={i}
                            onClick={() => handleTargetFileChange(m)}
                            className="w-full text-left font-mono text-[12px] text-[#a4edf0] hover:text-[#68f7ff] bg-[#0a0d15] border border-white/[0.06] px-3 py-2 rounded-lg transition hover:border-[#12dce5]/35"
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'code' && targetFile && (
          <MonacoEditor
            height="100%"
            language={targetFile.endsWith('.ts') || targetFile.endsWith('.tsx') ? 'typescript' : 'javascript'}
            value={codeContent}
            onChange={(value) => setCodeContent(value || '')}
            options={{
              minimap: { enabled: false },
              fontSize: 13,
              lineNumbers: 'on',
              scrollBeyondLastLine: false,
              automaticLayout: true,
              padding: { top: 10 },
            }}
            style={{ background: '#0f131c' }}
          />
        )}
      </div>

      {driftWarnings.length > 0 && (
        <div className="border-t border-white/[0.08] p-3 bg-[#ec1414]/[0.05]">
          <div className="flex items-center gap-2 mb-2">
            <AlertTriangle className="w-4 h-4 text-[#e5b84a]" />
            <span className="text-[12px] font-semibold text-[#e5b84a]">AST Drift Warnings</span>
          </div>
          {driftWarnings.map((w, i) => (
            <div key={i} className="text-[12px] text-[#dee2f6] bg-[#0a0d15] border border-white/[0.06] px-3 py-2 rounded-lg mb-1 flex items-center gap-2">
              <XCircle className="w-3.5 h-3.5 text-[#ec8f8f] flex-shrink-0" />
              <span>{w.message}</span>
              <span className="text-[#909cad] font-mono text-[11px] ml-auto">{w.file}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
