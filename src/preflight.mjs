import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export const PINNED_VNC_SHA = '71bf1b2e06b1e2d2f22e2291f1601795e7078f10';
export const DEFAULT_VNC_PROJECT = 'failure-path-repair-nightshift_vernacular-vnc';

async function checkJdkHome(label, expectedMajor, home) {
  if (!home) {
    return { ok: false, blocker: { target: label, error: `JDK ${expectedMajor} home env var is not set.` } };
  }
  try {
    const release = await readFile(join(home, 'release'), 'utf8');
    const match = /^JAVA_VERSION="([^"]+)"/m.exec(release);
    const version = match?.[1] ?? 'unknown';
    if (!new RegExp(`^${expectedMajor}(?:\\.|$)`).test(version)) {
      return { ok: false, blocker: { target: label, error: `Expected JDK ${expectedMajor} at ${home}, found ${version}.` } };
    }
    return { ok: true, check: { target: label, javaMajor: expectedMajor, version, status: 'ok' } };
  } catch (err) {
    return { ok: false, blocker: { target: label, error: `Cannot read JDK ${expectedMajor} release file at ${home}: ${err.code ?? err.message}` } };
  }
}

async function checkRepoCommit(target, repoPath, expectedSha) {
  if (!repoPath) {
    return { ok: false, blocker: { target, error: `${target.toUpperCase()} repo path is not set.` } };
  }
  try {
    const resolved = resolve(repoPath);
    const { stdout } = await exec('git', ['-C', resolved, 'rev-parse', 'HEAD'], { windowsHide: true, timeout: 10000 });
    const sha = stdout.trim();
    const { stdout: statusOut } = await exec('git', ['-C', resolved, 'status', '--porcelain'], { windowsHide: true, timeout: 10000 });
    const dirty = statusOut.trim().length > 0;
    if (expectedSha && sha !== expectedSha) {
      return { ok: false, blocker: { target, error: `HEAD is ${sha}, expected pinned commit ${expectedSha}.` } };
    }
    if (dirty) {
      return { ok: false, blocker: { target, error: `Checkout has uncommitted changes.` } };
    }
    return { ok: true, check: { target, repo: resolved, commit: sha, clean: true, status: 'ok' } };
  } catch (err) {
    return { ok: false, blocker: { target, error: `Git check failed for ${repoPath}: ${err.message}` } };
  }
}

export async function runPreflight(env = process.env, options = {}) {
  const blockers = [];
  const checks = [];
  const requireUnige = Boolean(options.includeUnige || env.FPR_UNIGE_REPO);

  // 1. VNC checkout & pinned commit
  const vncRepo = env.FPR_VNC_REPO;
  const vncResult = await checkRepoCommit('vnc', vncRepo, env.FPR_VNC_BASE_SHA || PINNED_VNC_SHA);
  if (vncResult.ok) checks.push(vncResult.check);
  else blockers.push(vncResult.blocker);

  // 2. JDK 17 & Maven
  const jdk17 = await checkJdkHome('jdk17', 17, env.FPR_JAVA_17_HOME);
  if (jdk17.ok) checks.push(jdk17.check);
  else blockers.push(jdk17.blocker);

  if (env.FPR_MAVEN_CMD) {
    try {
      const mvnEnv = { ...env, ...(env.FPR_JAVA_17_HOME ? { JAVA_HOME: env.FPR_JAVA_17_HOME } : {}) };
      const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        '& $env:FPR_MAVEN_CMD -version; exit $LASTEXITCODE'], { env: mvnEnv, windowsHide: true, timeout: 20000 });
      const javaMatch = /Java version:\s*([^\r\n]+)/.exec(stdout);
      const mavenMatch = /Apache Maven\s+([^\s]+)/.exec(stdout);
      if (!/Java version:\s*17(?:\.|\b)/.test(stdout)) {
        blockers.push({ target: 'maven', error: `Maven is not running on JDK 17 (detected: ${javaMatch?.[1] ?? 'unknown'}).` });
      } else {
        checks.push({ target: 'maven', maven: mavenMatch?.[1] ?? 'ok', java: javaMatch?.[1] ?? '17', status: 'ok' });
      }
    } catch (err) {
      blockers.push({ target: 'maven', error: `Maven check failed: ${err.message}` });
    }
  } else {
    blockers.push({ target: 'maven', error: 'FPR_MAVEN_CMD is not set.' });
  }

  // 3. Optional UNIGE checkout & JDK 21
  if (requireUnige) {
    const unigeResult = await checkRepoCommit('unige', env.FPR_UNIGE_REPO, env.FPR_UNIGE_BASE_SHA || null);
    if (unigeResult.ok) checks.push(unigeResult.check);
    else blockers.push(unigeResult.blocker);
    const jdk21 = await checkJdkHome('jdk21', 21, env.FPR_JAVA_21_HOME);
    if (jdk21.ok) checks.push(jdk21.check);
    else blockers.push(jdk21.blocker);
  }

  // 4. Tirion CLI
  try {
    const { stdout } = await exec('tirion', ['--version'], { windowsHide: true, timeout: 10000 });
    checks.push({ target: 'tirion', version: stdout.trim(), status: 'ok' });
  } catch (err) {
    blockers.push({ target: 'tirion', error: `Tirion CLI not available: ${err.message}` });
  }

  // 5. Ollama model provider
  const model = env.TIRION_BUILD_BASE_MODEL || 'qwen3:0.6b';
  try {
    const res = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw Error(`HTTP ${res.status}`);
    const data = await res.json();
    const models = (data.models ?? []).map(m => m.name);
    if (models.includes(model)) {
      checks.push({ target: 'ollama', model, availableModels: models, status: 'ok' });
    } else {
      blockers.push({ target: 'ollama', error: `Ollama is running but model "${model}" is missing. Available: ${models.join(', ') || 'none'}.` });
    }
  } catch (err) {
    blockers.push({ target: 'ollama', error: `Ollama API unreachable at http://127.0.0.1:11434: ${err.message}` });
  }

  // 6. SonarQube Cloud credentials & project access (never print or return the token)
  if (!env.SONAR_TOKEN || !env.FPR_SONAR_ORG) {
    blockers.push({ target: 'sonar', error: 'Missing SONAR_TOKEN or FPR_SONAR_ORG environment variables.' });
  } else {
    const project = env.FPR_SONAR_PROJECT || DEFAULT_VNC_PROJECT;
    try {
      const url = new URL('/api/project_analyses/search', 'https://sonarcloud.io');
      url.search = new URLSearchParams({ project, ps: '1' }).toString();
      const res = await fetch(url, {
        redirect: 'error',
        headers: { Authorization: `Bearer ${env.SONAR_TOKEN}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw Error(`HTTP ${res.status}`);
      const payload = await res.json();
      checks.push({ target: 'sonar', project, latestRevision: payload.analyses?.[0]?.revision ?? null, status: 'ok' });
    } catch (err) {
      blockers.push({ target: 'sonar', error: `SonarQube Cloud access check failed for ${project}: ${err.message}` });
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    passed: blockers.length === 0,
    checks,
    blockers,
  };
}
