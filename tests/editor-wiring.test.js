/**
 * Editor wiring tests — Run button/SSE client, real terminal socket wiring,
 * permission matrix adjustments, and server mounts (source-level assertions).
 */

const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

describe('Run wiring (Phase 3)', () => {
  const src = () => read('buildrs-frontend/pages/editor.js');

  test('editor calls the run engine and streams SSE', () => {
    expect(src()).toContain("import { startRun, streamRun, runLanguageFor } from '../lib/ideRun'");
    expect(src()).toContain('await startRun(');
    expect(src()).toContain('streamRun(started.runId');
  });

  test('Run button and ⌘R are wired', () => {
    expect(src()).toContain('runRef.current = handleRun');
    expect(src()).toMatch(/k === 'r'/);
    expect(src()).toContain('runRef.current?.()');
    expect(src()).toContain('Run: Run File');
  });

  test('save shortcut uses the current handler and refreshes a static preview after save', () => {
    expect(src()).toContain('saveHandlerRef.current?.()');
    expect(src()).toContain('refreshStaticPreviewAfterSave();');
    expect(src()).toContain('Ctrl/⌘S Save');
  });

  test('Run Tests executes the package test script and streams output instead of previewing', () => {
    const source = src();
    const runtime = read('buildrs-frontend/lib/runtime/projectPreview.js');
    expect(source).toContain('onClick={handleRunTests}');
    expect(source).toContain('await runProjectTests(testFiles, {');
    expect(source).toContain('onOutput: appendTestOutput');
    expect(runtime).toContain("container.spawn(packageManager, ['run', 'test']");
    expect(runtime).toContain('Available scripts: ${availableScripts.join');
    expect(source).toContain('Checking project test setup');
    expect(source).toContain('const activeFile = selectedFileRef.current || selectedFile;');
    expect(source).toContain('add(safePath(fileFullPath(activeFile)), activeContent);');
    expect(source).toContain('async function collectProjectTestFiles(activeContent, signal)');
    expect(source).toContain('/api/code-editor/files?projectId=${encodeURIComponent(projectId)}');
    expect(source).toContain('filesByPath.has(path)');
    expect(source).toContain('completeFiles.unshift(completeFiles.splice(packageIndex, 1)[0])');
  });

  test('static preview refreshes the same tab and preserves nested entry paths', () => {
    expect(src()).toContain('previewWindowRef.current.location.replace(readyUrl)');
    expect(src()).toContain('new URL(data.sandboxPath, window.location.origin).toString()');
    expect(src()).toContain('replaceSandboxKey: previewSandboxKeyRef.current');
    const sandbox = read('routes/sandbox.js');
    expect(sandbox).toContain("entryRel.split('/').map(encodeURIComponent).join('/')");
    expect(sandbox).toContain('await fs.rm(previousDir, { recursive: true, force: true })');
    expect(sandbox).toContain("res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')");
    expect(sandbox).toContain("res.setHeader('X-Frame-Options', 'SAMEORIGIN')");
  });

  test('project preview falls back to static HTML when cross-origin isolation is unavailable', () => {
    expect(src()).toContain('const usingStaticFallback = hasProjectStartScript && !canRunProject');
    expect(src()).toContain('Static HTML preview is ready. Project scripts need a cross-origin isolated browser.');
    expect(read('buildrs-frontend/lib/runtime/projectPreview.js')).toContain('COOP/COEP headers enabled');
  });

  test('WebContainer boot promise is shared across preview module reloads', () => {
    const runtime = read('buildrs-frontend/lib/runtime/projectPreview.js');
    expect(runtime).toContain("Symbol.for('buildrs.projectPreview.webContainerPromise')");
    expect(runtime).toContain('browserGlobal[webContainerPromiseKey] = loadSandboxRuntime()');
  });

  test('run results feed the Problems panel', () => {
    expect(src()).toContain('setRunProblems(monacoRef.current');
    expect(src()).toContain('setExternalProblems(problems)');
  });

  test('ideRun client exists and targets the SSE endpoint', () => {
    const lib = read('buildrs-frontend/lib/ideRun.js');
    expect(lib).toContain('/api/ide/run');
    expect(lib).toContain('text/event-stream');
  });
});

describe('Terminal wiring (Phase 4)', () => {
  const src = () => read('buildrs-frontend/pages/editor.js');

  test('editor connects to the /terminal socket namespace', () => {
    expect(src()).toContain("io(`${SOCKET_URL}/terminal`");
    expect(src()).toContain("socket.emit('terminal:create'");
    expect(src()).toContain("socket.emit('terminal:input'");
    expect(src()).toContain("socket.emit('terminal:resize'");
    expect(src()).toContain("socket.emit('terminal:destroy'");
    expect(src()).toContain("socket.on('terminal:data'");
  });

  test('terminal create sends a resolvable workspace scope, never the legacy default', () => {
    const source = src();
    expect(source).toContain('const scopeId = workspaceId || selectedProject?.workspaceId || userId;');
    expect(source).toContain('workspaceId: scopeId,');
    expect(source).not.toContain("workspaceId: workspaceId || user?._id || 'default'");
  });

  test('fake command shell is gone', () => {
    expect(src()).not.toContain('handleTerminalCommand');
    expect(src()).not.toContain('BuildrsHQ Terminal');
  });

  test('terminal chrome reflects the real session state', () => {
    expect(src()).toContain('termInfo');
    expect(src()).toContain('Workspace Shell · PTY');
  });

  test('developer tier gets one terminal', () => {
    const permissionMatrix = require('../middleware/permissionMatrix');
    expect(permissionMatrix.limits.developer.maxTerminals).toBe(1);
    expect(permissionMatrix.scopes['terminal:access']).toEqual([
      'developer', 'pro', 'pro_plus', 'team_standard', 'team_premium', 'enterprise',
    ]);
    expect(permissionMatrix.scopes['terminal:create']).toEqual([
      'developer', 'pro', 'pro_plus', 'team_standard', 'team_premium', 'enterprise',
    ]);
  });

  test('server exposes the /terminal namespace', () => {
    expect(read('server.js')).toContain("io.of('/terminal')");
    expect(read('server.js')).toContain("terminalService.createTerminal");
  });
});

describe('Binary preview', () => {
  const src = () => read('buildrs-frontend/pages/editor.js');

  test('editor renders image files from a data URI instead of Monaco text', () => {
    expect(src()).toContain('function imageMimeFor(file)');
    expect(src()).toContain('const selectedImageSrc = useMemo(');
    expect(src()).toContain('imageMimeFor(selectedFile) ? (');
  });

  test('github contents API keeps binary files base64', () => {
    const gh = read('routes/github-api.js');
    expect(gh).toContain('const isBinary =');
    expect(gh).toContain("encoding: isBinary ? 'base64'");
  });
});

describe('Server mounts', () => {
  const src = () => read('server.js');

  test('/api/ide and /api/sandbox are mounted', () => {
    expect(src()).toContain("app.use('/api/ide', ideRoutes)");
    expect(src()).toContain("app.use('/api/sandbox', gateSandboxPreviewPaths, sandboxRoutes)");
  });
});

describe('Output polish (Phase 6)', () => {
  const src = () => read('buildrs-frontend/pages/editor.js');

  test('ANSI color codes are parsed and rendered as styled segments', () => {
    expect(src()).toContain('function ansiSegments(text)');
    expect(src()).toContain('function stripAnsi(text)');
    expect(src()).toContain('ansiSegments(l.text)');
  });

  test('Output panel can copy and clear', () => {
    expect(src()).toContain('function copyOutput()');
    expect(src()).toContain('navigator.clipboard');
    expect(src()).toContain('onClick={copyOutput}');
    expect(src()).toContain('onClick={clearOutput}');
  });

  test('lua and groovy are runnable from the editor', () => {
    const run = read('buildrs-frontend/lib/ideRun.js');
    expect(run).toContain("'lua'");
    expect(run).toContain("'groovy'");
    expect(src()).toContain("lua: 'lua'");
    expect(src()).toContain("groovy: 'groovy'");
  });
});
