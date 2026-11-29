// Ephemeral cloud sandbox provisioner for Instant Bug Handoff.
// Provisions a real, viewable workspace that restores the exact codebase state
// (repository + branch + commit), environment variables and the buggy file, then
// exposes a live preview URL. Emits realtime status over Socket.IO.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');
const sandboxSecurity = require('./sandboxSecurity');
const EphemeralSandbox = require('../models/EphemeralSandbox');

let io = null;
const SANDBOX_ROOT = path.join(__dirname, '..', 'sandboxes');
const PORT_POOL = [];
for (let p = 4100; p <= 4900; p++) PORT_POOL.push(p);
const activeServers = new Map(); // sandboxKey -> http.Server
const usedPorts = new Set();

function init(socketIO) {
    io = socketIO;
    if (!fs.existsSync(SANDBOX_ROOT)) fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
    startExpirySweeper();
}

function emit(sandboxKey, event, payload) {
    if (io) io.of('/collab').to(`sandbox:${sandboxKey}`).emit(event, payload);
}

function generateKey() {
    return 'sb_' + crypto.randomBytes(10).toString('hex');
}

function escapeHtml(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

// Validate repository URLs — block dangerous protocols that execute arbitrary commands
const SAFE_REPO_PROTOCOLS = ['https:', 'http:', 'git:', 'ssh:'];
function validateRepoUrl(url) {
    if (!url || typeof url !== 'string') return false;
    // Block shell metacharacters
    if (/[;&|`$(){}!<>]/.test(url)) return false;
    // Block ext:: protocol (arbitrary command execution)
    if (url.startsWith('ext::')) return false;
    // Block file:// protocol (local filesystem access)
    if (url.startsWith('file://')) return false;
    // Allow SCP-style (git@github.com:user/repo.git) or proper URLs
    if (/^git@[\w.-]+:/.test(url)) return true;
    try {
        const parsed = new URL(url);
        return SAFE_REPO_PROTOCOLS.includes(parsed.protocol);
    } catch {
        return false;
    }
}

function getFreePort() {
    const port = PORT_POOL.find(p => !usedPorts.has(p));
    if (!port) throw new Error('No free sandbox ports available');
    usedPorts.add(port);
    return port;
}

// Repo clone/checkout and dependency install run inside an ephemeral Docker
// container with the workdir bind-mounted at /workspace — never on the API
// host. There is no host-execution fallback: if Docker is unavailable the
// steps are skipped and the preview serves the captured snapshot only.
function runInContainer(cmd, workdir, timeoutMs) {
    return sandboxSecurity.runEphemeral({ hostDir: workdir, cmd, network: 'bridge', timeoutMs });
}

let dockerWarned = false;
async function dockerAvailable() {
    const ok = await sandboxSecurity.isDockerAvailable();
    if (!ok && !dockerWarned) {
        dockerWarned = true;
        console.warn('Sandbox provisioner: Docker unavailable — clone/install steps will be skipped (no host execution fallback).');
    }
    return ok;
}

// Build a self-contained, viewable preview server for a provisioned sandbox.
function startPreviewServer(sandbox, workdir) {
    const port = getFreePort();
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, `http://localhost:${port}`);
        if (url.pathname === '/' || url.pathname === '/preview') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(renderPreviewPage(sandbox, workdir));
            return;
        }
        if (url.pathname === '/files') {
            const rel = url.searchParams.get('path') || '';
            const filePath = path.join(workdir, rel);
            if (!filePath.startsWith(workdir + path.sep) || !fs.existsSync(filePath)) {
                res.writeHead(404); res.end('Not found'); return;
            }
            try {
                if (fs.statSync(filePath).isDirectory()) { res.writeHead(404); res.end('Not found'); return; }
                const realPath = fs.realpathSync(filePath);
                if (!realPath.startsWith(workdir + path.sep)) { res.writeHead(404); res.end('Not found'); return; }
            } catch (_) { res.writeHead(404); res.end('Not found'); return; }
            const ext = path.extname(filePath).toLowerCase();
            if (ext === '.html' || ext === '.htm') {
                // Serve HTML live so the UI preview actually renders.
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' });
                fs.createReadStream(filePath).pipe(res);
                return;
            }
            let fileSize = 0;
            try { fileSize = fs.statSync(filePath).size; } catch (_) { res.writeHead(404); res.end('Not found'); return; }
            if (fileSize > 2 * 1024 * 1024) { res.writeHead(413); res.end('File too large'); return; }
            const content = fs.readFileSync(filePath, 'utf8');
            res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' });
            res.end(content);
            return;
        }
        res.writeHead(404); res.end('Not found');
    });

    return new Promise((resolve, reject) => {
        server.on('error', (err) => {
            // Release the reservation made by getFreePort(): a failed bind must
            // not permanently shrink the pool (leaked ports surface much later
            // as "No free sandbox ports available" until the next restart).
            usedPorts.delete(port);
            reject(err);
        });
        server.listen(port, '127.0.0.1', () => {
            activeServers.set(sandbox.sandboxKey, server);
            resolve(port);
        });
    });
}

function renderPreviewPage(sandbox, workdir) {
    const envKeys = Object.keys(sandbox.envVars || {});
    const files = [];
    const walk = (dir, base = '') => {
        fs.readdirSync(dir).forEach(name => {
            const full = path.join(dir, name);
            const rel = path.join(base, name);
            if (fs.statSync(full).isDirectory()) walk(full, rel);
            else files.push(rel);
        });
    };
    try { walk(workdir); } catch (_) {}

    const fileRows = files.map(f => {
        const isHtml = f.toLowerCase().endsWith('.html');
        const view = isHtml
            ? `<a href="/files?path=${encodeURIComponent(f)}" target="_blank">Live preview</a> | <a href="/files?path=${encodeURIComponent(f)}">Source</a>`
            : `<a href="/files?path=${encodeURIComponent(f)}" target="_blank">Source</a>`;
        return `<tr><td style="padding:4px 8px;border-bottom:1px solid #333;">${escapeHtml(f)}</td><td style="padding:4px 8px;border-bottom:1px solid #333;">${view}</td></tr>`;
    }).join('');

    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Sandbox ${sandbox.sandboxKey}</title>
<style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:24px;}h1{font-size:18px;} .card{background:#1e293b;border:1px solid #334155;border-radius:8px;padding:16px;margin-bottom:16px;} code{background:#0f172a;padding:2px 6px;border-radius:4px;} table{width:100%;border-collapse:collapse;font-size:13px;} a{color:#60a5fa;}</style></head>
<body>
<h1>🧪 Ephemeral Bug-Handoff Sandbox</h1>
<div class="card">
  <div><strong>Repository:</strong> <code>${escapeHtml(sandbox.repository || 'local snapshot')}</code></div>
  <div><strong>Branch:</strong> <code>${escapeHtml(sandbox.branch)}</code></div>
  <div><strong>Commit:</strong> <code>${escapeHtml(sandbox.commitSha || 'n/a')}</code></div>
  <div><strong>Status:</strong> <code>${escapeHtml(sandbox.status)}</code></div>
</div>
<div class="card">
  <div style="font-weight:600;margin-bottom:8px;">Environment variables (${envKeys.length})</div>
  ${envKeys.length ? envKeys.map(k => `<div><code>${escapeHtml(k)}</code></div>`).join('') : '<div style="color:#94a3b8;">None captured</div>'}
</div>
<div class="card">
  <div style="font-weight:600;margin-bottom:8px;">Files</div>
  <table>${fileRows || '<tr><td>No files</td></tr>'}</table>
</div>
</body></html>`;
}

async function writeSnapshot(sandbox, workdir) {
    fs.mkdirSync(workdir, { recursive: true });

    // Validate that a path stays within the workdir (prevents ../ traversal and symlink escapes)
    const safePath = (filePath) => {
        const joined = path.resolve(workdir, filePath.replace(/^\/+/, ''));
        if (!joined.startsWith(workdir + path.sep)) {
            throw new Error(`Path traversal blocked: ${filePath}`);
        }
        // Resolve symlinks and re-check — prevents symlink-based escapes
        let realPath;
        try {
            realPath = fs.realpathSync(joined);
        } catch (_) {
            // Path doesn't exist yet, use resolved path
            realPath = joined;
        }
        if (!realPath.startsWith(workdir + path.sep)) {
            throw new Error(`Symlink escape blocked: ${filePath}`);
        }
        return realPath;
    };

    const files = Array.isArray(sandbox.files) ? sandbox.files : [];
    if (files.length > 100) throw new Error('Too many files (max 100)');
    for (const f of files) {
        if (f.content != null && Buffer.byteLength(String(f.content), 'utf8') > 500 * 1024) throw new Error(`File too large: ${f.path || 'unknown'} (max 500KB)`);
    }
    if (files.length === 0 && sandbox._codeSnapshot) {
        const cs = sandbox._codeSnapshot;
        if (cs.filePath && cs.content != null) {
            if (Buffer.byteLength(String(cs.content), 'utf8') > 500 * 1024) throw new Error(`File too large: ${cs.filePath} (max 500KB)`);
            const fp = safePath(cs.filePath);
            fs.mkdirSync(path.dirname(fp), { recursive: true });
            fs.writeFileSync(fp, cs.content);
        }
    }
    files.forEach(f => {
        if (!f.path) return;
        const fp = safePath(f.path);
        fs.mkdirSync(path.dirname(fp), { recursive: true });
        fs.writeFileSync(fp, f.content || '');
    });

    // Persist env vars — redact ALL values except safe non-sensitive keys
    // Never write secrets to disk (DATABASE_URL, JWT_SECRET, PAYSTACK_SECRET_KEY, etc.)
    const safeEnvKeys = /^(NODE_ENV|PORT|APP_ENV|LOG_LEVEL|TZ|LANG)$/i;
    const envContent = Object.entries(sandbox.envVars || {})
        .map(([k, v]) => {
            if (safeEnvKeys.test(k)) {
                return `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`;
            }
            // Redact all other values — prevents secret leakage to disk
            return `${k}=***REDACTED***`;
        }).join('\n');
    fs.writeFileSync(path.join(workdir, '.env.sandbox'), envContent);

    fs.writeFileSync(path.join(workdir, 'SANDBOX.md'), [
        '# Bug Handoff Sandbox',
        `Repository: ${sandbox.repository || 'n/a'}`,
        `Branch: ${sandbox.branch}`,
        `Commit: ${sandbox.commitSha || 'n/a'}`,
        '',
        'Environment variables are captured in .env.sandbox (secrets are redacted).'
    ].join('\n'));

    sandbox.snapshotReady = true;
}

// Provision a sandbox for a handoff. Persists a record, restores code state and
// starts a live preview. Runs asynchronously; status is updated as it progresses.
async function provision(handoff) {
    const sandboxKey = generateKey();
    const workdir = path.join(SANDBOX_ROOT, sandboxKey);

    const sandbox = await EphemeralSandbox.create({
        handoffId: handoff._id,
        sandboxKey,
        createdBy: handoff.createdBy,
        companyId: handoff.companyId || null,
        repository: handoff.codeSnapshot?.repository || null,
        branch: handoff.codeSnapshot?.branch || 'main',
        commitSha: handoff.codeSnapshot?.commitSha || null,
        envVars: handoff.runtimeState?.envSnapshot || {},
        files: handoff.codeSnapshot?.content != null
            ? [{ path: handoff.codeSnapshot.filePath || 'handoff-file', language: handoff.codeSnapshot.language, content: handoff.codeSnapshot.content }]
            : [],
        status: 'provisioning'
    });
    // Stash a lightweight copy for snapshot writing.
    sandbox._codeSnapshot = handoff.codeSnapshot || {};

    emit(sandboxKey, 'sandbox:status', { sandboxKey, status: 'provisioning' });

    // Do not block the HTTP response on the full pipeline.
    provisionPipeline(sandbox, workdir).catch(err => {
        console.error('Sandbox provision error:', err.message);
    });

    return sandbox;
}

async function provisionPipeline(sandbox, workdir) {
    try {
        fs.mkdirSync(workdir, { recursive: true });
        // The snapshot alone is viewable; the application is only ready when the
        // clone and install actually ran. Track both separately so callers do
        // not report a working app when only captured files are served.
        let cloneOk = false;
        let installOk = false;
        let hasManifest = false;

        if (sandbox.repository) {
            // Validate repository URL before cloning — prevents RCE via ext:: or shell metacharacters
            if (!validateRepoUrl(sandbox.repository)) {
                sandbox.status = 'failed';
                sandbox.error = 'Invalid or dangerous repository URL';
                sandbox.logs = (sandbox.logs || '') + '\n[security] Repository URL rejected: blocked protocol or shell metacharacters';
                await sandbox.save();
                return sandbox;
            }
            // Validate branch and commitSha before any git command — fail closed
            // (throw propagates to the outer catch, which marks the sandbox failed).
            if (sandbox.branch && (!/^[A-Za-z0-9._\/-]{1,128}$/.test(sandbox.branch) || sandbox.branch.startsWith('-') || sandbox.branch.includes('..'))) throw new Error('Invalid branch');
            if (sandbox.commitSha && !/^[0-9a-f]{4,40}$/i.test(sandbox.commitSha)) throw new Error('Invalid commitSha');
            sandbox.status = 'cloning';
            await sandbox.save();
            emit(sandbox.sandboxKey, 'sandbox:status', { sandboxKey: sandbox.sandboxKey, status: 'cloning' });

            if (!(await dockerAvailable())) {
                sandbox.logs = (sandbox.logs || '') + '\n[docker] Docker unavailable — clone and install skipped; preview serves the captured snapshot only';
                await writeSnapshot(sandbox, workdir);
            } else {
                try {
                    // Clone into the still-empty workdir via an ephemeral
                    // container; the host filesystem never executes the command.
                    const cloneArgs = ['git', 'clone', '--depth', '1'];
                    if (sandbox.branch && sandbox.branch !== 'main') cloneArgs.push('--branch', sandbox.branch);
                    cloneArgs.push(sandbox.repository, '/workspace');
                    await runInContainer(cloneArgs, workdir, 120000);
                    if (sandbox.commitSha) {
                        await runInContainer(['git', '-C', '/workspace', 'checkout', sandbox.commitSha], workdir, 60000);
                    }
                    cloneOk = true;
                    // Overlay the buggy file on top of the clone.
                    await writeSnapshot(sandbox, workdir);
                } catch (cloneErr) {
                    sandbox.logs = (sandbox.logs || '') + `\n[clone] ${cloneErr.message}`;
                    console.warn('Sandbox clone skipped:', cloneErr.message);
                    // Still produce a viewable snapshot so the handoff preview works.
                    await writeSnapshot(sandbox, workdir);
                }

                // Best-effort dependency install so the preview is live.
                hasManifest = fs.existsSync(path.join(workdir, 'package.json'));
                if (hasManifest) {
                    sandbox.status = 'installing';
                    await sandbox.save();
                    emit(sandbox.sandboxKey, 'sandbox:status', { sandboxKey: sandbox.sandboxKey, status: 'installing' });
                    try {
                        // --ignore-scripts: a cloned repo's preinstall/postinstall
                        // hooks would otherwise run arbitrary shell in a
                        // network-enabled container. Prefer the lockfile (npm ci)
                        // and fall back to install only when there is none.
                        const hasLock = fs.existsSync(path.join(workdir, 'package-lock.json'));
                        const npmArgs = hasLock
                            ? ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund']
                            : ['npm', 'install', '--ignore-scripts', '--no-audit', '--no-fund'];
                        await runInContainer(npmArgs, workdir, 180000);
                        installOk = true;
                    } catch (installErr) {
                        sandbox.logs = (sandbox.logs || '') + `\n[install] ${installErr.message}`;
                    }
                }
            }
        } else {
            await writeSnapshot(sandbox, workdir);
        }

        sandbox.status = 'starting';
        await sandbox.save();
        emit(sandbox.sandboxKey, 'sandbox:status', { sandboxKey: sandbox.sandboxKey, status: 'starting' });

        // A localhost preview URL is unreachable for anyone but this host, so
        // production must configure the public base instead of silently
        // handing out a dead link.
        if (process.env.NODE_ENV === 'production' && !process.env.SANDBOX_PUBLIC_URL) {
            throw new Error('Sandbox preview URL is not configured');
        }

        const appReady = Boolean(sandbox.repository) && cloneOk && (!hasManifest || installOk);
        if (!appReady) {
            sandbox.logs = (sandbox.logs || '') + '\n[readiness] The preview serves the captured snapshot; the application was not built or started';
        }

        const port = await startPreviewServer(sandbox, workdir);
        const base = process.env.SANDBOX_PUBLIC_URL || `http://localhost:${port}`;
        sandbox.previewUrl = `${base}/preview`;
        sandbox.ports = [port];
        sandbox.workdir = workdir;
        sandbox.appReady = appReady;
        sandbox.previewMode = appReady ? 'live' : 'snapshot';
        sandbox.status = 'ready';
        sandbox.readyAt = new Date();
        await sandbox.save();

        // Reflect ready status back onto the parent handoff.
        if (handoffModel()) {
            await handoffModel().updateOne(
                { _id: sandbox.handoffId },
                {
                    'sandbox.status': 'ready',
                    'sandbox.url': sandbox.previewUrl,
                    'sandbox.commitSha': sandbox.commitSha,
                    'sandbox.appReady': sandbox.appReady,
                    'sandbox.previewMode': sandbox.previewMode,
                }
            ).catch(() => {});
        }

        emit(sandbox.sandboxKey, 'sandbox:ready', {
            sandboxKey: sandbox.sandboxKey,
            previewUrl: sandbox.previewUrl,
            status: 'ready',
            appReady,
            previewMode: sandbox.previewMode
        });
    } catch (err) {
        sandbox.status = 'failed';
        sandbox.failedAt = new Date();
        sandbox.error = err.message;
        await sandbox.save();
        emit(sandbox.sandboxKey, 'sandbox:failed', { sandboxKey: sandbox.sandboxKey, error: err.message });
    }
}

let _handoffModel = null;
function handoffModel() {
    if (_handoffModel) return _handoffModel;
    try { _handoffModel = require('../models/DebugHandoff'); } catch (_) {}
    return _handoffModel;
}

async function getStatus(sandboxKey) {
    return EphemeralSandbox.findOne({ sandboxKey });
}

async function stopSandbox(sandboxKey) {
    const server = activeServers.get(sandboxKey);
    // Capture the port BEFORE close (address() returns null afterwards).
    let port = null;
    try {
        const addr = server ? server.address() : null;
        if (addr && typeof addr.port === 'number') port = addr.port;
    } catch (_) {}
    if (server) {
        server.close();
        activeServers.delete(sandboxKey);
    }
    // Clean up filesystem to prevent disk fill and secret leakage
    const sandbox = await EphemeralSandbox.findOne({ sandboxKey }).catch(() => null);
    if (sandbox && sandbox.workdir) {
        try {
            const resolved = path.resolve(sandbox.workdir);
            const root = path.resolve(SANDBOX_ROOT);
            if (resolved === root || !resolved.startsWith(root + path.sep)) throw new Error('Refusing to delete outside sandbox root');
            fs.rmSync(resolved, { recursive: true, force: true });
        } catch (_) {}
    }
    // Release the port back to the pool (fall back to the recorded ports).
    if (port == null && sandbox && Array.isArray(sandbox.ports) && sandbox.ports.length) port = sandbox.ports[0];
    if (port != null) usedPorts.delete(port);
    await EphemeralSandbox.updateOne({ sandboxKey }, { status: 'expired', expiresAt: new Date() }).catch(() => {});
}

function startExpirySweeper() {
    setInterval(async () => {
        try {
            const now = new Date();
            const expired = await EphemeralSandbox.find({ status: { $in: ['ready', 'failed'] }, expiresAt: { $lte: now } });
            // Stale non-terminal records (pipeline stalled or crashed): 30-minute age ceiling.
            const staleCutoff = new Date(Date.now() - 30 * 60 * 1000);
            const stale = await EphemeralSandbox.find({ status: { $in: ['provisioning', 'cloning', 'installing', 'starting'] }, createdAt: { $lt: staleCutoff } });
            for (const sb of [...expired, ...stale]) {
                await stopSandbox(sb.sandboxKey);
            }
        } catch (_) {}
    }, 60 * 1000).unref?.();
}

async function stopAll() {
    for (const [key, server] of activeServers) {
        try { server.close(); } catch (_) {}
        usedPorts.delete(server.address()?.port);
    }
    activeServers.clear();
}

module.exports = { init, provision, getStatus, stopSandbox, stopAll, provisionPipeline };
