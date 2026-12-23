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
const base = '3b32e78469485efe0dafc32a78e7e40d0835eb2e';
const repo = join(dir, 'checkout');
const backend = join(repo, 'backend');
const source = 'src/main/java/ch/unige/events/service/FileStorageService.java';
const oldLine = 'throw new InternalServerErrorException("Failed to save image: " + e.getMessage());';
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
  "$ErrorActionPreference='Stop'; $a = ConvertFrom-Json $env:FPR_MAVEN_ARGS; & .\\mvnw.cmd @a; exit $LASTEXITCODE"
], backend, { ...await withJavaMajor(env, 21), FPR_MAVEN_ARGS: JSON.stringify(args), ...(scan ? { SONAR_TOKEN: token } : {}) });
async function scan(sha, stage) {
  if (await git('rev-parse', 'HEAD') !== sha || await git('status', '--porcelain')) throw Error('Checkout changed before scan');
  const report = join(dir, stage + '-task.txt');
  await maven(['-B', 'compile', 'org.sonarsource.scanner.maven:sonar-maven-plugin:5.5.0.6356:sonar',
    '-Dsonar.host.url=https://sonarcloud.io', '-Dsonar.organization=' + org, '-Dsonar.projectKey=' + project,
    '-Dsonar.scanner.metadataFilePath=' + report], true);
  const taskId = /^ceTaskId=(.+)$/m.exec(await readFile(report,'utf8'))?.[1].trim();
  if (!taskId) throw Error('Scanner returned no task ID');
  for (let i = 0; i < 90; i++) {
    const { task } = await api('ce/task', { id: taskId });
    if (task.componentKey !== project) throw Error('Unexpected task project');
    if (task.status === 'SUCCESS') {
      const analysis = await latest();
      if (task.id !== taskId) throw Error('Unexpected Sonar task ID');
      return checkAnalysis(analysis, task, project, sha);
    }
    if (!['PENDING','IN_PROGRESS'].includes(task.status)) throw Error('Sonar task ' + task.status);
    await new Promise(done => setTimeout(done, 2000));
  }
  throw Error('Sonar processing timed out');
}
async function findings(analysis) {
  const component = project + ':' + source;
  const found = await api('issues/search', { organization: org, componentKeys: component, rules: 'java:S1166', resolved: 'false', ps: '500' });
  if (!Array.isArray(found.issues) || found.paging?.total !== found.issues.length) throw Error('Incomplete issue response');
  const current = await latest();
  if (current?.key !== analysis.analysisId || current.revision !== analysis.sha) throw Error('Issue snapshot superseded');
  return found.issues.filter(i => i.component === component && i.rule === 'java:S1166' && i.line >= lineNumber - 1 && i.line <= lineNumber);
}
const phases = {
  async discover() {
    if (!org || !project || !token) throw Error('Set FPR_SONAR_ORG, FPR_SONAR_PROJECT and SONAR_TOKEN for a dedicated team-owned EU Cloud project.');
    if (project === 'unige-pinfo6-2026_unige-events-backend') throw Error('Use a dedicated project for these scans');
    if (!env.FPR_UNIGE_REPO) throw Error('Set FPR_UNIGE_REPO to the test-only UNIGE checkout');
    await run('git', ['clone','--local','--no-hardlinks','--no-checkout',resolve(env.FPR_UNIGE_REPO),repo]);
    await git('sparse-checkout','set','backend');
    await git('checkout','--detach',base);
    const lines = (await readFile(join(backend,source),'utf8')).split(/\r?\n/);
    lineNumber = lines.findIndex(s => s.trim() === oldLine) + 1;
    if (!lineNumber) throw Error('Pinned failure path missing');
    const analysis = await scan(base, 'baseline');
    const matches = await findings(analysis);
    if (matches.length !== 1) throw Error('Expected one active S1166 finding at the pinned catch block');
    issueKey = matches[0].key;
    return { ...analysis, issueKey, lineNumber };
  },
  async repair() {
    const prompt = 'Sonar java:S1166 ' + issueKey + ': fix this statement to retain the caught Exception e. Preserve the entire existing message expression verbatim. Output one Java statement only. Original: ' + oldLine;
    const draft = await run('tirion', ['--mode','build','--access','manual','--deny-tool','*','--no-memory-auto-save','--prompt-permission-mode','fail-on-ask','--reasoning-effort','off','--timeout','300','--max-output-tokens','350','--prompt',prompt], dir, { ...env, TIRION_OFFLINE:'1', TIRION_BUILD_PROVIDER_PROFILE:'ollama', TIRION_BUILD_BASE_MODEL:env.TIRION_BUILD_BASE_MODEL || 'qwen3.5:2b', OLLAMA_NUM_CTX:'4096' });
    await writeFile(join(dir,'tirion.txt'),draft);
    const statement = extractSingleStatement(draft);
    if (statement !== oldLine.replace('getMessage());','getMessage(), e);')) throw Error('Tirion candidate did not preserve the exception and its message');
    const path = join(backend,source);
    await writeFile(path,(await readFile(path,'utf8')).replace(oldLine,statement));
    await git('add','--','backend/' + source);
    await git('-c','user.name=NightWatch','-c','user.email=fpr@example.invalid','-c','commit.gpgSign=false','commit','-m','fix(storage): preserve upload failure cause');
    candidate = await git('rev-parse','HEAD');
    return { candidate };
  },
  async replay() {
    const log = await maven(['-B','clean','test','-Dtest=FileStorageServiceTest']);
    await writeFile(join(dir,'maven.log'),log);
    const xml = await readFile(join(backend,'target/surefire-reports/TEST-ch.unige.events.service.FileStorageServiceTest.xml'),'utf8');
    for (const name of ['saveImage_s3PutFails_preservesCause','saveImage_deleteOldFails_uploadSucceeds']) {
      if (!xml.includes('name="' + name + '(Path)"')) throw Error('Missing test: ' + name);
    }
    if (!/Tests run: 22, Failures: 0, Errors: 0, Skipped: 0/.test(log) || await git('rev-parse','HEAD') !== candidate || await git('status','--porcelain')) throw Error('Unverified replay');
    return { testedSha: candidate, passed: 22 };
  },
  async verify() {
    const analysis = await scan(candidate, 'candidate');
    if ((await findings(analysis)).length) throw Error('S1166 remains active');
    const gate = await api('qualitygates/project_status', { analysisId: analysis.analysisId });
    checkGate(gate.projectStatus?.status);
    return { ...analysis, gate: 'OK' };
  },
};
await runRepairWorkflow({ id: 'unige_repair', name: 'NightWatch UNIGE repair', runId, dir, receipt, phases });
console.log(receipt.status, receipt.error, join(dir,'repair.json'));
process.exit(receipt.status === 'verified' ? 0 : 2);
