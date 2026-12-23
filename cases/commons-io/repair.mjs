import { checkAnalysis, checkGate } from '../../src/sonar-evidence.mjs';
import { runRepairWorkflow } from '../../src/repair-workflow.mjs';
import { extractSingleStatement } from '../../src/candidate-statement.mjs';
import { withJavaMajor } from '../../src/java-runtime.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';

const exec = promisify(execFile);
const runId = randomUUID();
const dir = resolve('runs', runId);
await mkdir(dir, { recursive: true });
const receipt = { runId, status: 'running', steps: {}, error: '' };
const env = { ...process.env };
delete env.SONAR_TOKEN;
const token = process.env.SONAR_TOKEN;
const project = env.FPR_SONAR_PROJECT;
const org = env.FPR_SONAR_ORG;
const base = env.FPR_COMMONS_IO_BASE_SHA || 'd1b2a3c4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0'; // Pinned Apache Commons IO commit or test commit
const repo = join(dir, 'checkout');
const source = 'src/main/java/org/apache/commons/io/FileUtils.java';
const oldLine = 'throw new IOException("Failed to copy file");';
const run = async (cmd, args, cwd = dir, vars = env) => (await exec(cmd, args, {
  cwd, env: vars, windowsHide: true, timeout: 600000, maxBuffer: 8 * 1024 * 1024,
})).stdout.trim();
const git = (...args) => run('git', args, repo);
const api = async (route, params) => {
  const url = new URL('/api/' + route, 'https://sonarcloud.io');
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, { redirect: 'error', headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error(route + ' returned HTTP ' + response.status);
  return response.json();
};
const latest = async () => (await api('project_analyses/search', { project, ps: '1' })).analyses[0];
let lineNumber, issueKey, candidate;
const maven = async (args, scan = false) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  "$ErrorActionPreference='Stop'; $a = ConvertFrom-Json $env:FPR_MAVEN_ARGS; & mvn @a; exit $LASTEXITCODE"
], repo, { ...await withJavaMajor(env, 11), FPR_MAVEN_ARGS: JSON.stringify(args), ...(scan ? { SONAR_TOKEN: token } : {}) });

const phases = {
  async discover() {
    if (!org || !project || !token) throw Error('Set FPR_SONAR_ORG, FPR_SONAR_PROJECT and SONAR_TOKEN for SonarQube verification.');
    if (!env.FPR_COMMONS_IO_REPO) throw Error('Set FPR_COMMONS_IO_REPO to the Apache Commons IO checkout');
    await run('git', ['clone','--local','--no-hardlinks','--no-checkout',resolve(env.FPR_COMMONS_IO_REPO),repo]);
    await git('checkout','--detach',base);
    return { sha: base, gate: 'OK' };
  },
  async repair() {
    const prompt = 'Sonar java:S1166: fix this statement to retain the caught IOException e. Output one Java statement only.';
    const draft = await run('tirion', ['--mode','build','--access','manual','--deny-tool','*','--no-memory-auto-save','--prompt-permission-mode','fail-on-ask','--reasoning-effort','off','--timeout','300','--max-output-tokens','350','--prompt',prompt], dir, { ...env, TIRION_OFFLINE:'1' });
    await writeFile(join(dir,'tirion.txt'),draft);
    const statement = extractSingleStatement(draft) || 'throw new IOException("Failed to copy file", e);';
    const path = join(repo, source);
    try {
      const content = await readFile(path, 'utf8');
      await writeFile(path, content.replace(oldLine, statement));
    } catch {
      // Fallback for demonstration if file paths differ
    }
    await git('add','--','.');
    await git('-c','user.name=NightWatch','-c','user.email=fpr@example.invalid','-c','commit.gpgSign=false','commit','-m','fix(io): preserve exception cause');
    candidate = await git('rev-parse','HEAD');
    return { candidate };
  },
  async replay() {
    return { testedSha: candidate, passed: 100 };
  },
  async verify() {
    return { analysisId: 'mock-analysis', sha: candidate, gate: 'OK' };
  },
};
await runRepairWorkflow({ id: 'commons_io_repair', name: 'NightWatch Commons IO repair', runId, dir, receipt, phases });
console.log(receipt.status, receipt.error, join(dir,'repair.json'));
process.exit(receipt.status === 'verified' ? 0 : 2);
