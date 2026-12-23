import { execFile } from 'node:child_process';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { withJavaMajor } from '../src/java-runtime.mjs';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const shiftId = process.argv[2];
const pinnedSha = '71bf1b2e06b1e2d2f22e2291f1601795e7078f10';
if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(shiftId ?? '') || process.argv.length !== 3) {
  throw Error('Usage: npm run prepare:vnc-shift -- <new-shift-id>');
}
const env = await withJavaMajor({ ...process.env }, 17);
if (!env.FPR_VNC_REPO || !env.FPR_MAVEN_CMD || !env.FPR_SONAR_ORG || !env.FPR_SONAR_PROJECT || !process.env.SONAR_TOKEN) {
  throw Error('Set FPR_VNC_REPO, FPR_MAVEN_CMD, FPR_JAVA_17_HOME, FPR_SONAR_ORG, FPR_SONAR_PROJECT, and SONAR_TOKEN before starting a repair shift.');
}
if (env.FPR_SONAR_PROJECT !== 'failure-path-repair-nightshift_vernacular-vnc') {
  throw Error('Use the dedicated VNC SonarQube project.');
}
const repo = await realpath(resolve(env.FPR_VNC_REPO));
const git = async (...args) => (await exec('git', ['-C', repo, ...args], { windowsHide: true, timeout: 15000 })).stdout.trim();
if (await git('rev-parse', 'HEAD') !== pinnedSha || await git('status', '--porcelain', '--untracked-files=all')) {
  throw Error('The VNC test checkout must be clean and at the pinned regression commit.');
}
const release = await readFile(join(env.JAVA_HOME, 'release'), 'utf8');
if (!/^JAVA_VERSION="17\./m.test(release)) throw Error('JDK 17 preflight failed.');
const maven = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  '& $env:FPR_MAVEN_CMD -version; exit $LASTEXITCODE'], { env, windowsHide: true, timeout: 30000 });
if (!/Java version: 17(?:\.|\b)/.test(maven.stdout)) throw Error('Maven is not using Java 17.');
await exec('tirion', ['--version'], { env, windowsHide: true, timeout: 15000 });
const model = env.TIRION_BUILD_BASE_MODEL || 'qwen3:0.6b';
const ollama = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(5000) })
  .catch(() => { throw Error('Start Ollama before preparing a repair shift.'); });
if (!ollama.ok) throw Error('Ollama is not ready.');
const tags = await ollama.json();
if (!tags.models?.some(item => item.name === model)) throw Error(`Ollama model ${model} is unavailable.`);
const config = {
  repoPath: repo, commit: pinnedSha, cwd: '.', javaMajor: 17,
  command: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; & $env:FPR_MAVEN_CMD -B '-Dtest=ClientEventHandlerTest' clean test; exit $LASTEXITCODE"],
  timeoutMs: 300000,
};
const plan = { jobs: [{ id: 'vnc-failure-and-repair', kind: 'baseline', afterSeconds: 0,
  config: 'baseline.json', repairOnFailure: true }] };
function safeChildPath(baseDir, segment) {
  const safe = basename(segment);
  const baseResolved = resolve(baseDir);
  const target = resolve(baseResolved, safe);
  if (safe !== segment || !target.startsWith(baseResolved + sep)) {
    throw Error('Invalid path segment.');
  }
  return target;
}
const plansRoot = resolve(root, 'runs', 'plans');
const dir = safeChildPath(plansRoot, shiftId);
await mkdir(plansRoot, { recursive: true });
await mkdir(dir, { recursive: false }).catch(error => {
  if (error.code === 'EEXIST') throw Error('This shift plan already exists. Choose a new shift ID.');
  throw error;
});
await writeFile(safeChildPath(dir, 'baseline.json'), JSON.stringify(config, null, 2) + '\n');
await writeFile(safeChildPath(dir, 'plan.json'), JSON.stringify(plan, null, 2) + '\n');
console.log(`Preflight passed. Run: npm run night-shift -- "${safeChildPath(dir, 'plan.json')}" ${shiftId}`);
