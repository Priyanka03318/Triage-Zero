import { checkAnalysis, checkGate } from '../../src/sonar-evidence.mjs';
import { appendEvent } from '../../src/checkpoint.mjs';
import { extractSingleStatement } from '../../src/candidate-statement.mjs';
import { runRepairWorkflow } from '../../src/repair-workflow.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';

const exec = promisify(execFile);
const resumeId = process.argv[2];
const requestedId = process.env.FPR_RUN_ID;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
if (process.argv.length > 3 || (resumeId && !uuid.test(resumeId)) ||
    (requestedId && !uuid.test(requestedId)) || (resumeId && requestedId)) throw Error('Usage: npm run repair:vnc -- [existing-run-id]');
const runId = resumeId || requestedId || randomUUID();
const dir = resolve('runs', runId);
if (!resumeId) {
  await mkdir(resolve('runs'), { recursive: true });
  await mkdir(dir);
}
const receipt = resumeId ? JSON.parse(await readFile(join(dir, 'repair.json'), 'utf8')) :
  { runId, status: 'running', steps: {}, error: '' };
if (receipt.runId !== runId || receipt.status === 'verified' || !receipt.steps || typeof receipt.steps !== 'object') throw Error('Invalid or already verified run receipt');
receipt.status = 'running';
receipt.error = '';
const event = (type, data) => appendEvent(dir, type, data);
const env = { ...process.env };
delete env.SONAR_TOKEN;
const token = process.env.SONAR_TOKEN;
const project = env.FPR_SONAR_PROJECT;
const org = env.FPR_SONAR_ORG;
const base = receipt.baseSha ?? receipt.steps.discover?.sha ??
  (env.FPR_VNC_BASE_SHA || '71bf1b2e06b1e2d2f22e2291f1601795e7078f10');
if (!/^[a-f0-9]{40}$/.test(base)) throw Error('Set FPR_VNC_BASE_SHA to the full test-only commit SHA');
if (receipt.sonarProject && receipt.sonarProject !== project) throw Error('Resume Sonar project differs from the saved run');
receipt.baseSha = base;
receipt.sonarProject = project;
const repo = join(dir, 'checkout');
const backend = repo;
const source = 'src/main/java/com/shinyhut/vernacular/client/ClientEventHandler.java';
const oldBlock = 'framebufferUpdateLoop.join(1000);\n            }\n        } catch (InterruptedException ignored) {\n        }';
const fixedStatement = 'Thread.currentThread().interrupt();';
const run = async (cmd, args, cwd = dir, vars = env) => (await exec(cmd, args, {
  cwd, env: vars, windowsHide: true, timeout: 600000, maxBuffer: 8 * 1024 * 1024,
})).stdout.trim();
const git = (...args) => run('git', args, repo);
async function saveChange(candidateSha) {
  const patch = await git('diff', base, candidateSha, '--', source);
  if (!patch.includes('+' + '            ' + fixedStatement)) throw Error('Candidate patch is missing the approved change');
  await writeFile(join(dir, 'change.patch'), patch + '\n');
  return { candidate: candidateSha, changedFiles: [source], changePath: join(dir, 'change.patch') };
}
const api = async (route, params) => {
  const url = new URL('/api/' + route, 'https://sonarcloud.io');
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, { redirect: 'error', headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error(route + ' returned HTTP ' + response.status);
  return response.json();
};
const latest = async () => (await api('project_analyses/search', { project, ps: '1' })).analyses[0];
let lineNumber = receipt.steps.discover?.lineNumber;
let issueKey = receipt.steps.discover?.issueKey;
let candidate = receipt.steps.repair?.candidate;
async function maven(args, label, scanning = false) {
  if (!env.FPR_MAVEN_CMD) throw Error('Set FPR_MAVEN_CMD to an installed Maven executable');
  try {
    const log = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; $a = ConvertFrom-Json $env:FPR_MAVEN_ARGS; & $env:FPR_MAVEN_CMD @a; exit $LASTEXITCODE"
    ], backend, { ...env, FPR_MAVEN_ARGS: JSON.stringify(args), ...(scanning ? { SONAR_TOKEN: token } : {}) });
    await writeFile(join(dir, label + '.log'), log);
    return log;
  } catch (error) {
    await writeFile(join(dir, label + '.log'), (error.stdout || '') + '\n' + (error.stderr || ''));
    throw error;
  }
}
async function scan(sha, stage) {
  if (await git('rev-parse', 'HEAD') !== sha || await git('status', '--porcelain')) throw Error('Checkout changed before scan');
  const report = join(dir, stage + '-task.txt');
  let reportText;
  try { reportText = await readFile(report, 'utf8'); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await maven(['-B', 'compile', 'org.sonarsource.scanner.maven:sonar-maven-plugin:5.5.0.6356:sonar',
      '-Dsonar.host.url=https://sonarcloud.io', '-Dsonar.organization=' + org, '-Dsonar.projectKey=' + project,
      '-Dsonar.scanner.metadataFilePath=' + report], stage + '-scan', true);
    reportText = await readFile(report, 'utf8');
  }
  const taskId = /^ceTaskId=(.+)$/m.exec(reportText)?.[1].trim();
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
  const found = await api('issues/search', { organization: org, componentKeys: component, rules: 'java:S2142', resolved: 'false', ps: '500' });
  if (!Array.isArray(found.issues) || found.paging?.total !== found.issues.length) throw Error('Incomplete issue response');
  const current = await latest();
  if (current?.key !== analysis.analysisId || current.revision !== analysis.sha) throw Error('Issue snapshot superseded');
  return found.issues.filter(i => i.component === component && i.rule === 'java:S2142' && i.line === lineNumber);
}
const phases = {
  async discover() {
    if (!org || !project || !token) throw Error('Set FPR_SONAR_ORG, FPR_SONAR_PROJECT and SONAR_TOKEN for a dedicated team-owned EU Cloud project.');
    if (project !== 'failure-path-repair-nightshift_vernacular-vnc') throw Error('Use the dedicated VNC Sonar project');
    if (!env.FPR_VNC_REPO) throw Error('Set FPR_VNC_REPO to the test-only VNC checkout');
    let head;
    try { head = await git('rev-parse','HEAD'); } catch { head = null; }
    if (!head) {
      await run('git', ['clone','--local','--no-hardlinks','--no-checkout',resolve(env.FPR_VNC_REPO),repo]);
      await git('checkout','--detach',base);
    } else if (head !== base || await git('status','--porcelain')) throw Error('Interrupted discovery checkout is not the pinned baseline');
    const lines = (await readFile(join(backend,source),'utf8')).split(/\r?\n/);
    const joinIndex = lines.findIndex(s => s.trim() === 'framebufferUpdateLoop.join(1000);');
    if (joinIndex < 0 || lines[joinIndex + 2]?.trim() !== '} catch (InterruptedException ignored) {') throw Error('Pinned failure path missing');
    lineNumber = joinIndex + 3;
    const analysis = await scan(base, 'baseline');
    const matches = await findings(analysis);
    if (matches.length !== 1) throw Error('Expected one active S2142 finding at the pinned shutdown catch block');
    issueKey = matches[0].key;
    return { ...analysis, issueKey, lineNumber };
  },
  async repair() {
    if (!issueKey || await git('status','--porcelain')) throw Error('Pinned Sonar finding or checkout changed before Tirion');
    const head = await git('rev-parse','HEAD');
    if (head !== base) {
      const changed = (await git('diff','--name-only',base + '..' + head)).split(/\r?\n/).filter(Boolean);
      const diff = await git('diff','--unified=0',base + '..' + head,'--',source);
      if (await git('rev-list','--count',base + '..' + head) !== '1' ||
          changed.length !== 1 || changed[0] !== source ||
          diff.split(/\r?\n/).filter(line => /^[+-]/.test(line) && !/^(---|\+\+\+)/.test(line)).join('\n') !== '+' + '            ' + fixedStatement) {
        throw Error('Interrupted repair left an unexpected commit');
      }
      candidate = head;
      await event('candidate_reconciled', { candidate });
      return saveChange(candidate);
    }
    const prompts = [
      'In Java, a method catches InterruptedException from Thread.join() and must preserve the current thread interrupted status. What single Java statement goes inside the catch? Return that statement only.',
      'Your previous answer did not restore the caller interrupt flag. The catch is already inside a method, so do not add a try/catch or join call. Which single Java statement sets the interrupted status on Thread.currentThread()? Return only that statement.',
      'The previous candidate failed validation for Sonar java:S2142. Inside catch (InterruptedException ignored), call the current Thread instance method that restores its interrupt flag. Return one complete Java statement only.'
    ];
    let statement;
    for (let attempt = 0; attempt < prompts.length; attempt++) {
      let draft;
      try {
        draft = await run('tirion', ['--mode','ask','--access','manual','--deny-tool','*','--no-memory-auto-save','--prompt-permission-mode','fail-on-ask','--reasoning-effort','off','--timeout','180','--max-output-tokens','80','--prompt',prompts[attempt]], dir, { ...env, TIRION_OFFLINE:'1', TIRION_BUILD_PROVIDER_PROFILE:'ollama', TIRION_BUILD_BASE_MODEL:env.TIRION_BUILD_BASE_MODEL || 'qwen3:0.6b', OLLAMA_NUM_CTX:'8192' });
      } catch (error) {
        await writeFile(join(dir, 'tirion-attempt-' + (attempt + 1) + '-error.log'), (error.stdout || '') + '\n' + (error.stderr || ''));
        throw error;
      }
      await writeFile(join(dir, 'tirion-attempt-' + (attempt + 1) + '.json'), JSON.stringify({issueKey, prompt: prompts[attempt], draft}, null, 2));
      const proposal = extractSingleStatement(draft);
      if (proposal === fixedStatement) {
        statement = proposal;
        break;
      }
    }
    if (!statement) throw Error('Tirion candidates did not preserve the caller interruption');
    const path = join(backend,source);
    const original = await readFile(path, 'utf8');
    const newline = original.includes('\r\n') ? '\r\n' : '\n';
    const normalized = original.replace(/\r\n/g, '\n');
    if (normalized.split(oldBlock).length !== 2) throw Error('Expected one exact shutdown catch block');
    const fixedBlock = oldBlock.replace('} catch (InterruptedException ignored) {\n        }',
      '} catch (InterruptedException ignored) {\n            ' + statement + '\n        }');
    await writeFile(path, normalized.replace(oldBlock, fixedBlock).replace(/\n/g, newline));
    await git('add','--',source);
    await git('-c','user.name=NightWatch','-c','user.email=fpr@example.invalid','-c','commit.gpgSign=false','commit','-m','fix(vnc): preserve shutdown interruption');
    candidate = await git('rev-parse','HEAD');
    return saveChange(candidate);
  },
  async replay() {
    const log = await maven(['-B','clean','test'], 'replay');
    const xml = await readFile(join(backend,'target/surefire-reports/TEST-com.shinyhut.vernacular.client.ClientEventHandlerTest.xml'),'utf8');
    if (!xml.includes('name="stop preserves caller interruption while stopping the worker"') ||
        !/tests="1" errors="0" skipped="0" failures="0"/.test(xml)) throw Error('Interruption regression did not pass');
    if (!/Tests run: 86, Failures: 0, Errors: 0, Skipped: 0/.test(log) || await git('rev-parse','HEAD') !== candidate || await git('status','--porcelain')) throw Error('Unverified replay');
    return { testedSha: candidate, passed: 86 };
  },
  async verify() {
    const analysis = await scan(candidate, 'candidate');
    if ((await findings(analysis)).length) throw Error('S2142 remains active at the repaired catch');
    const gate = await api('qualitygates/project_status', { analysisId: analysis.analysisId });
    checkGate(gate.projectStatus?.status);
    return { ...analysis, gate: 'OK' };
  },
};
await runRepairWorkflow({
  id: 'vnc_repair', name: 'NightWatch VNC repair', runId, dir, receipt,
  resume: Boolean(resumeId), phases,
  async validateReuse(name) {
    if (name === 'discover' && !receipt.steps.repair) {
      // The repair phase checks for exactly one allowed commit if it was interrupted after committing.
      if (await git('status','--porcelain')) throw Error('Resume checkout has uncommitted changes');
      const current = await latest();
      if (current?.key !== receipt.steps.discover.analysisId || current.revision !== base) throw Error('Resume baseline scan was superseded');
    }
    if (name === 'repair' && (await git('rev-parse','HEAD') !== candidate || await git('status','--porcelain'))) throw Error('Resume candidate SHA or checkout mismatch');
  },
});
console.log(receipt.status === 'verified' ? 'Repair verified' : 'Repair blocked');
process.exit(receipt.status === 'verified' ? 0 : 2);
