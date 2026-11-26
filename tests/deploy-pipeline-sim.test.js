/**
 * End-to-end deploy pipeline against a simulated VPS.
 *
 * `ssh` is replaced by a small fake on PATH that keeps container and image
 * state in a JSON file and logs every remote command. The real pipeline runs
 * unchanged, so these tests check the command sequence it produces: the old
 * version stays up until the new one is verified, secrets travel only through
 * the env file, and failures clean up without touching live containers.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const fakeSsh = ({ stateFile, logFile, controlFile }) => `#!${process.execPath}
const fs = require('fs');
const STATE = ${JSON.stringify(stateFile)};
const LOG = ${JSON.stringify(logFile)};
const CONTROL = ${JSON.stringify(controlFile)};
function flag(name) {
  try { return JSON.parse(fs.readFileSync(CONTROL, 'utf8'))[name] === true; } catch (_) { return false; }
}
const argv = process.argv.slice(2);
const cmd = argv[argv.length - 1] || '';
let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => { stdin += c; });
process.stdin.on('end', main);
process.stdin.on('error', main);

function quoted(text) { return [...text.matchAll(/'([^']*)'/g)].map(m => m[1]); }

function main() {
  let state;
  try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); }
  catch (_) { state = { containers: {}, images: [], n: 0 }; }
  fs.appendFileSync(LOG, JSON.stringify({ cmd, stdin: stdin || undefined }) + '\\n');
  let out = '';
  let err = '';
  let code = 0;
  const head = cmd.split(' >/dev/null')[0].split(' 2>/dev/null')[0];

  if (/bash -s --/.test(cmd)) {
    const m = /bash -s -- '([^']+)'/.exec(cmd);
    const c = m && state.containers[m[1]];
    out = c && c.running && c.healthy ? 'STATE true false 0\\nOK / 200\\n' : 'STATE false false 0\\n';
  } else if (/^docker run --rm --entrypoint sh/.test(cmd)) {
    const m = /'([^']+)' -c '/.exec(cmd);
    if (!m || !state.images.includes(m[1])) { err = 'no such image'; code = 125; }
    else if (/FAIL_HOOK/.test(cmd)) { err = 'hook exited with status 1'; code = 1; }
    else out = 'hook ok\\n';
  } else if (/^docker run /.test(cmd)) {
    const name = /--name '([^']+)'/.exec(cmd)[1];
    const m = /'([^']+)'$/.exec(cmd);
    const image = m ? m[1] : '';
    if (!state.images.includes(image)) { err = 'Unable to find image'; code = 125; }
    else {
      state.n += 1;
      const id = 'cid' + state.n;
      const labels = [...cmd.matchAll(/--label '([^']+)'/g)].map(x => x[1]);
      state.containers[name] = {
        id, image, labels, running: true,
        healthy: !flag('unhealthy'),
      };
      out = id + '\\n';
    }
  } else if (/^docker ps -a/.test(cmd)) {
    out = Object.keys(state.containers).join('\\n');
  } else if (/^docker rename /.test(cmd)) {
    const [from, to] = quoted(cmd);
    if (!state.containers[from]) { err = 'No such container: ' + from; code = 1; }
    else { state.containers[to] = state.containers[from]; delete state.containers[from]; }
  } else if (/^docker rm -f /.test(cmd)) {
    for (const name of quoted(head)) delete state.containers[name];
  } else if (/^docker inspect -f '\\{\\{\\.Id\\}\\}'/.test(cmd)) {
    const [name] = quoted(cmd).slice(-1);
    out = state.containers[name] ? state.containers[name].id : '';
    if (!out) code = 1;
  } else if (/^docker logs/.test(cmd)) {
    out = 'app started\\n';
  } else if (/^docker build /.test(cmd)) {
    const m = /-t '([^']+)'/.exec(cmd);
    if (m && !state.images.includes(m[1])) state.images.push(m[1]);
    out = 'built\\n';
  } else if (/^docker image inspect/.test(cmd)) {
    const [tag] = quoted(cmd);
    code = state.images.includes(tag) ? 0 : 1;
  } else if (/^docker tag /.test(cmd)) {
    const [, target] = quoted(cmd);
    const [source] = quoted(cmd);
    if (!state.images.includes(source)) { err = 'no such image'; code = 1; }
    else if (!state.images.includes(target)) state.images.push(target);
  } else if (/^docker images /.test(cmd)) {
    const q = quoted(cmd);
    const repo = q[q.length - 1];
    out = state.images.filter(i => i.split(':')[0] === repo).join('\\n');
  } else if (/^docker rmi /.test(cmd)) {
    for (const ref of quoted(head)) state.images = state.images.filter(i => i !== ref);
  } else if (/^docker stats /.test(cmd)) {
    out = Object.keys(state.containers).map(n => n + ' 40.00%').join('\\n');
  } else if (/mktemp /.test(cmd)) {
    const [tpl] = quoted(cmd);
    state.m = (state.m || 0) + 1;
    out = String(tpl || '/dev/shm/buildrs-runenv/app-XXXX.env').replace(/X+/, 'm' + state.m) + '\\n';
  } else if (/^echo \\$HOME/.test(cmd)) {
    out = '/home/deployer';
  } else if (/wc -l/.test(cmd)) {
    out = '1';
  }
  state.lastError = err || null;
  fs.writeFileSync(STATE, JSON.stringify(state));
  if (err) process.stderr.write(err + '\\n');
  process.stdout.write(out, () => process.exit(code));
}
`;

// Every simulated ssh call starts a Node process, so a full deploy takes seconds.
jest.setTimeout(60000);

const files = [{ name: 'index.html', path: '/', content: '<h1>hello</h1>' }];

let dir;
let stateFile;
let logFile;
let controlFile;
let savedEnv;
let svc;

function readState() {
  return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
}

function writeState(state) {
  fs.writeFileSync(stateFile, JSON.stringify(state));
}

function commands() {
  if (!fs.existsSync(logFile)) return [];
  return fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
}

function indexOfCmd(pattern, from = 0) {
  const list = commands();
  for (let i = from; i < list.length; i++) {
    if (pattern.test(list[i].cmd)) return i;
  }
  return -1;
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-sim-'));
  stateFile = path.join(dir, 'state.json');
  logFile = path.join(dir, 'commands.log');
  controlFile = path.join(dir, 'control.json');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'ssh'), fakeSsh({ stateFile, logFile, controlFile }), { mode: 0o755 });
  savedEnv = { ...process.env };
  // Points the pipeline at the fake directly: child processes do not see
  // env changes made through Jest's sandboxed process.env.
  process.env.DEPLOY_SSH_BIN = path.join(bin, 'ssh');
  process.env.DEPLOY_SSH_HOST = '198.51.100.7';
  process.env.DEPLOY_SSH_KEY = 'fake-key';
  process.env.DEPLOY_BASE = '/srv/deploy';
  process.env.DEPLOY_DOMAIN = 'buildrshq.dev';
  process.env.DEPLOY_HEALTH_TIMEOUT_MS = '1';
  process.env.DEPLOY_CANARY_OBSERVE_MS = '1';
  jest.resetModules();
  svc = require('../utils/deploymentService');
});

afterAll(() => {
  for (const k of Object.keys(process.env)) {
    if (!(k in savedEnv)) delete process.env[k];
  }
  Object.assign(process.env, savedEnv);
  fs.rmSync(dir, { recursive: true, force: true });
});

function setFlags(flags) {
  fs.writeFileSync(controlFile, JSON.stringify(flags));
}

beforeEach(() => {
  writeState({ containers: {}, images: [], n: 0 });
  fs.rmSync(logFile, { force: true });
  setFlags({});
});

const resources = { memoryMb: 512, cpus: 1, pidsLimit: 100 };

describe('first deploy', () => {
    test('builds, starts, verifies and records the release; secrets only reach the env file', async () => {
        const steps = [];
        const result = await svc.deployProject('demo', files, {
            onStep: s => steps.push(`${s.name}:${s.status}`),
            env: { API_TOKEN: 'hunter2-secret' },
            config: { resources, scaling: { min: 1, max: 1, desired: 1 } },
        });

        expect(result.containerId).toMatch(/^cid/);
        expect(result.imageTag).toMatch(/^deploy-demo:\d+-[0-9a-f]{6}$/);
        expect(steps).toEqual(expect.arrayContaining(['build:done', 'deploy:done', 'verify:done']));

        const state = readState();
        expect(Object.keys(state.containers)).toEqual(['deploy-demo']);
        expect(state.containers['deploy-demo'].labels).toEqual(expect.arrayContaining([
            'buildrs.app=demo',
            'traefik.enable=true',
        ]));

        // Secret value never appears in a command, only in the env-file write.
        for (const entry of commands()) {
            expect(entry.cmd).not.toContain('hunter2-secret');
        }
        const envWrite = commands().find(e => e.stdin && e.stdin.includes('API_TOKEN=hunter2-secret'));
        expect(envWrite).toBeDefined();
        expect(envWrite.cmd).toContain('umask 077');
        expect(envWrite.cmd).toContain('/dev/shm/buildrs-runenv/');

        // The env file is removed once the container exists.
        const runAt = indexOfCmd(/^docker run -d/);
        const removeAt = indexOfCmd(/^rm -f '\/dev\/shm\/buildrs-runenv\//, runAt);
        expect(runAt).toBeGreaterThan(-1);
        expect(removeAt).toBeGreaterThan(runAt);
    });

    test('builds without --no-cache and without a cache source when none exists', async () => {
        await svc.deployProject('demo', files, { env: {}, config: { resources } });
        const build = commands().find(e => /^docker build /.test(e.cmd));
        expect(build).toBeDefined();
        expect(build.cmd).not.toContain('--no-cache');
        expect(build.cmd).not.toContain('--cache-from');
    });
});

describe('redeploy (blue-green swap)', () => {
    test('new replica is verified before the old one is removed, and nothing is left behind', async () => {
        const first = await svc.deployProject('demo', files, { env: {}, config: { resources } });
        const from = commands().length;
        const second = await svc.deployProject('demo', files, {
            env: {},
            config: { resources },
            previousImage: first.imageTag,
        });

        const state = readState();
        expect(Object.keys(state.containers)).toEqual(['deploy-demo']);
        expect(state.containers['deploy-demo'].id).toBe(second.containerId);
        expect(second.containerId).not.toBe(first.containerId);

        const probeAt = indexOfCmd(/bash -s --/, from);
        const retireAt = indexOfCmd(/^docker rename 'deploy-demo' 'deploy-demo\.old-/, from);
        const promoteAt = indexOfCmd(/^docker rename 'deploy-demo\.next-/, from);
        const deleteOldAt = indexOfCmd(/^docker rm -f 'deploy-demo\.old-/, from);
        expect(probeAt).toBeGreaterThan(-1);
        expect(retireAt).toBeGreaterThan(probeAt);
        expect(promoteAt).toBeGreaterThan(retireAt);
        expect(deleteOldAt).toBeGreaterThan(promoteAt);
    });

    test('an unhealthy new version fails the deploy and the live container keeps serving', async () => {
        await svc.deployProject('demo', files, { env: {}, config: { resources } });
        const before = readState().containers['deploy-demo'].id;

        setFlags({ unhealthy: true });
        const err = await svc.deployProject('demo', files, { env: {}, config: { resources } }).catch(e => e);

        expect(err).toBeInstanceOf(svc.DeployError);
        expect(err.stage).toBe('start');
        expect(err.fault).toBe('user');
        expect(err.message).toContain('previous deployment');
        const state = readState();
        expect(Object.keys(state.containers)).toEqual(['deploy-demo']);
        expect(state.containers['deploy-demo'].id).toBe(before);
        expect(commands().some(e => /^docker rename 'deploy-demo' /.test(e.cmd))).toBe(false);
    });

    test('a failing pre-deploy hook stops the rollout before any replica starts', async () => {
        const err = await svc.deployProject('demo', files, {
            env: {},
            config: { resources, hooks: { preDeploy: 'FAIL_HOOK migrate' } },
        }).catch(e => e);

        expect(err).toBeInstanceOf(svc.DeployError);
        expect(err.message).toContain('pre-deploy');
        expect(readState().containers).toEqual({});
        expect(indexOfCmd(/^docker run -d/)).toBe(-1);
    });

    test('a passing pre-deploy hook runs in a one-off container before the replica starts', async () => {
        await svc.deployProject('demo', files, {
            env: {},
            config: { resources, hooks: { preDeploy: 'npm run migrate' } },
        });
        const hookAt = indexOfCmd(/^docker run --rm --entrypoint sh/);
        const startAt = indexOfCmd(/^docker run -d/);
        expect(hookAt).toBeGreaterThan(-1);
        expect(startAt).toBeGreaterThan(hookAt);
    });
});

describe('canary rollout', () => {
    test('the second replica starts only after the canary passes its observation window', async () => {
        await svc.deployProject('demo', files, {
            env: {},
            config: { resources, strategy: 'canary', scaling: { min: 2, max: 2, desired: 2 } },
        });
        const state = readState();
        expect(Object.keys(state.containers).sort()).toEqual(['deploy-demo', 'deploy-demo.r1'].sort());

        const firstRun = indexOfCmd(/^docker run -d .*--name 'deploy-demo\.next-\d+'/);
        const probe = indexOfCmd(/bash -s --/, firstRun);
        const secondRun = indexOfCmd(/^docker run -d .*--name 'deploy-demo\.next-\d+\.r1'/);
        expect(firstRun).toBeGreaterThan(-1);
        expect(probe).toBeGreaterThan(firstRun);
        expect(secondRun).toBeGreaterThan(probe);
    }, 20000);
});

describe('release operations on existing images', () => {
    test('rollback reuses a local image and never rebuilds', async () => {
        const first = await svc.deployProject('demo', files, { env: {}, config: { resources } });
        await svc.deployProject('demo', files, { env: {}, config: { resources } });
        const buildsBefore = commands().filter(e => /^docker build /.test(e.cmd)).length;

        const result = await svc.deployExistingImage({
            sanitized: 'demo',
            imageTag: first.imageTag,
            exposePort: 80,
            env: {},
            resources,
            customDomains: [],
            hooks: {},
            strategy: 'bluegreen',
            replicas: 1,
        });

        expect(result.imageTag).toBe(first.imageTag);
        expect(commands().filter(e => /^docker build /.test(e.cmd)).length).toBe(buildsBefore);
        expect(readState().containers['deploy-demo'].image).toBe(first.imageTag);
    });

    test('rollback to an image the server no longer has fails with a platform error', async () => {
        const err = await svc.deployExistingImage({
            sanitized: 'demo',
            imageTag: 'deploy-demo:gone',
            exposePort: 80,
            env: {},
            resources,
            customDomains: [],
            hooks: {},
            strategy: 'bluegreen',
            replicas: 1,
        }).catch(e => e);
        expect(err).toBeInstanceOf(svc.DeployError);
        expect(err.fault).toBe('platform');
        expect(err.message).toMatch(/no longer available/);
    });

    test('promotion retags the image under the target repository', async () => {
        const source = await svc.deployProject('staging-app', files, { env: {}, config: { resources } });
        const tag = await svc.promoteImage(source.imageTag, 'prod-app');
        expect(tag).toMatch(/^deploy-prod-app:\d+-[0-9a-f]{6}$/);
        expect(readState().images).toEqual(expect.arrayContaining([source.imageTag, tag]));
    });
});

describe('stopping and cleanup', () => {
    test('stopDeployment removes every replica and the stale containers', async () => {
        writeState({
            containers: {
                'deploy-demo': { id: 'a', image: 'x', labels: [], running: true, healthy: true },
                'deploy-demo.r1': { id: 'b', image: 'x', labels: [], running: true, healthy: true },
                'deploy-demo.next-9': { id: 'c', image: 'x', labels: [], running: true, healthy: true },
                'deploy-demo-other': { id: 'd', image: 'x', labels: [], running: true, healthy: true },
            },
            images: [],
            n: 4,
        });
        await svc.stopDeployment('demo');
        expect(Object.keys(readState().containers)).toEqual(['deploy-demo-other']);
    });

    test('cleanupOldImages keeps the release tags it is given and removes the rest', async () => {
        writeState({
            containers: {},
            images: ['deploy-demo:1', 'deploy-demo:2', 'deploy-demo:3', 'deploy-other:1'],
            n: 0,
        });
        await svc.cleanupOldImages('demo', ['deploy-demo:2', 'deploy-demo:3']);
        expect(readState().images.sort()).toEqual(['deploy-demo:2', 'deploy-demo:3', 'deploy-other:1']);
    });
});
