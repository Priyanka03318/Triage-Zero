import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createRound2Server } from '../src/round2/server.mjs';
import { mask } from '../src/round2/inputs.mjs';
import { geminiProvider, sonarConnector } from '../src/round2/providers.mjs';

const alert = { alertId: 'test-live-alert', title: 'Loader failure', observedAt: '2026-12-28T03:05:00Z',
  resourceId: 'loader', message: 'Loader failed after a shipment event changed' };
const input = { alert, files: [
  { name: 'schema.json', content: '2026-12-28T03:00:00Z source changed status from string to object' },
  { name: 'loader.log', content: '2026-12-28T03:04:00Z loader rejected object in status field' },
  { name: 'metrics.csv', content: '2026-12-28T03:05:00Z 1 rejected warehouse event' },
] };

function provider({ weak = false } = {}) {
  return { ready: true, name: 'test-double', model: 'deterministic-test',
    async complete({ input }) {
      const source = kind => input.evidence.find(record => record.kind === kind);
      const ref = record => ({ evidenceId: record.id, quote: record.excerpt });
      const change = ref(source('schema'));
      const log = ref(source('log'));
      const metric = ref(source('metric'));
      const claim = (statement, ...citations) => ({ statement, citations });
      const detection = { verdict: 'real_incident', domain: 'schema_change', severity: 'SEV2',
        rationale: claim('The loader rejected an event.', log), impact: claim('One event rejected.', metric) };
      const outputs = {
        detect: detection,
        investigate: input.completedReads?.length ? { action: 'conclude', tool: 'none', query: '', hypotheses: [] } :
          { action: 'read', tool: 'get_schema_versions', query: 'status', hypotheses: [] },
        diagnose: { detection, outcome: 'root_cause_found', component: 'loader',
          mechanism: claim('The loader cannot consume the object-valued field.', change,
            weak ? { evidenceId: 'E999', quote: 'invented evidence' } : log),
          causalChain: [claim('The schema changed.', change), claim('The loader rejected the field.', log)],
          missingEvidence: [] },
        recommend: { summary: claim('Adapt the loader to accept the field.', change, log),
          proposedChange: 'Accept both supported shapes in the loader.', impact: 'Restore ingestion after engineer release.',
          risks: ['Duplicate events on replay'], validation: ['Validate both shapes on a copy.'],
          rollback: ['Revert the loader mapping.'], alternatives: [] },
      };
      return { value: outputs[input.purpose], usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 } };
    } };
}

async function fixture(t, options) {
  const dataDir = await mkdtemp(join(tmpdir(), 'triage-round2-'));
  const server = await createRound2Server({ dataDir, intakeToken: 'demo-test-token', ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  const get = path => fetch(origin + path);
  const post = (path, data, headers = {}) => fetch(origin + path, { method: 'POST',
    headers: { origin, 'x-triage-zero': '1', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(data) });
  return { get, post, dataDir };
}

async function finish(http, incident) {
  const started = await http.post('/api/incidents/' + incident.incidentId + '/runs', {});
  assert.equal(started.status, 202);
  const { runId } = await started.json();
  const path = '/api/runs/' + runId;
  for (let attempt = 0; attempt < 100; attempt++) {
    const run = await (await http.get(path)).json();
    if (run.status === 'failed') assert.fail(JSON.stringify(run.error));
    if (run.status === 'awaiting_review') return { path, run };
    await delay(20);
  }
  assert.fail('Run timed out.');
}

test('Omega delivers a cited package and a human records a decision', async t => {
  const http = await fixture(t, { provider: provider() });
  const response = await http.post('/api/intake', input, { authorization: 'Bearer demo-test-token' });
  assert.equal(response.status, 201);
  const { incident } = await response.json();
  const sourcePath = join(http.dataDir, 'incidents', incident.incidentId + '.json');
  const original = await readFile(sourcePath, 'utf8');
  const { run, path } = await finish(http, incident);
  assert.ok(run.omegaRunId);
  assert.equal(run.sourceMode, 'live');
  assert.equal(run.diagnosis.outcome, 'root_cause_found');
  assert.equal(run.safety.appliedChanges, 0);
  assert.equal(run.review.eligible, true);
  assert.ok(run.usage.totalTokens > 0);
  const session = await http.post('/api/review-session', {});
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const body = { decision: 'approved', reviewer: 'Engineer', packageVersion: run.review.packageVersion,
    fingerprint: run.review.fingerprint };
  assert.equal((await http.post(path + '/decision', body)).status, 403);
  const decisions = await Promise.all([http.post(path + '/decision', body, { cookie }),
    http.post(path + '/decision', body, { cookie })]);
  assert.deepEqual(decisions.map(result => result.status).sort(), [200, 409]);
  const reviewed = await (await http.get(path)).json();
  assert.equal(reviewed.review.reviewState, 'approved');
  assert.equal(reviewed.review.decision.appliedChanges, 0);
  assert.equal(await readFile(sourcePath, 'utf8'), original);
  const [json, md, trace] = await Promise.all(['package.json', 'package.md', 'trace.jsonl']
    .map(name => http.get(path + '/exports/' + name).then(result => result.text())));
  assert.equal(JSON.parse(json).fingerprint, body.fingerprint);
  assert.match(md, /Rollback/);
  assert.match(trace, /decision_recorded/);
  const eventResponse = await http.get(path + '/events');
  const reader = eventResponse.body.getReader();
  assert.match(Buffer.from((await reader.read()).value).toString(), /run_started/);
  await reader.cancel();
});

test('invented evidence blocks approval and Send back preserves the original decision', async t => {
  const http = await fixture(t, { provider: provider({ weak: true }) });
  const { incident } = await (await http.post('/api/incidents', input)).json();
  const { run, path } = await finish(http, incident);
  assert.equal(run.diagnosis.outcome, 'inconclusive');
  assert.equal(run.recommendation, null);
  const cookie = (await http.post('/api/review-session', {})).headers.get('set-cookie').split(';')[0];
  const data = { reviewer: 'Engineer', note: 'Check job history.', packageVersion: 1, fingerprint: run.review.fingerprint };
  assert.equal((await http.post(path + '/decision', { ...data, decision: 'approved' }, { cookie })).status, 409);
  assert.equal((await http.post(path + '/decision', { ...data, decision: 'sent_back' }, { cookie })).status, 200);
  const followup = await http.post('/api/incidents/' + incident.incidentId + '/runs', { parentRunId: run.runId });
  assert.equal(followup.status, 202);
  const { runId } = await followup.json();
  for (let i = 0; i < 100; i++) {
    const child = await (await http.get('/api/runs/' + runId)).json();
    if (child.status === 'awaiting_review') {
      assert.equal(child.parentRunId, run.runId);
      return;
    }
    await delay(20);
  }
  assert.fail('Follow-up did not finish.');
});

test('a live source revision invalidates approval eligibility', async t => {
  const http = await fixture(t, { provider: provider() });
  const auth = { authorization: 'Bearer demo-test-token' };
  const { incident } = await (await http.post('/api/intake', input, auth)).json();
  const { path, run } = await finish(http, incident);
  const updated = { ...input, files: [...input.files, { name: 'extra-config.txt', content: 'new observed settings' }] };
  assert.equal((await http.post('/api/intake', updated, auth)).status, 200);
  const fresh = await (await http.get(path + '/freshness')).json();
  assert.equal(fresh.freshness, 'stale');
  const cookie = (await http.post('/api/review-session', {})).headers.get('set-cookie').split(';')[0];
  const decision = await http.post(path + '/decision', { reviewer: 'Engineer', decision: 'approved',
    packageVersion: 1, fingerprint: run.review.fingerprint }, { cookie });
  assert.equal(decision.status, 409);
  assert.equal((await decision.json()).error.code, 'STALE_PACKAGE');
});

test('a completed package can reopen after a partially written journal entry', async t => {
  const http = await fixture(t, { provider: provider() });
  const { incident } = await (await http.post('/api/incidents', input)).json();
  const { path, run } = await finish(http, incident);
  const tracePath = join(http.dataDir, 'runs', run.runId, 'trace.jsonl');
  let trace = '';
  for (let attempt = 0; attempt < 50; attempt++) {
    trace = await readFile(tracePath, 'utf8');
    if (trace.includes('"package_ready"') && trace.endsWith('\n')) break;
    await delay(10);
  }
  assert.match(trace, /package_ready/);
  await appendFile(tracePath, '{"interrupted":');
  const recovered = await createRound2Server({ dataDir: http.dataDir, provider: provider() });
  await new Promise(resolve => recovered.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch('http://127.0.0.1:' + recovered.address().port + path);
    assert.equal((await response.json()).review.fingerprint, run.review.fingerprint);
    assert.equal(await readFile(tracePath, 'utf8'), trace);
  } finally {
    recovered.closeAllConnections();
    await new Promise(resolve => recovered.close(resolve));
  }
});

test('provider adapters use fixed destinations and mask evidence before returning it', async () => {
  const sonar = sonarConnector({ TRIAGE_SONAR_TOKEN: 'read-token', TRIAGE_SONAR_PROJECT: 'demo' }, async (url, request) => {
    assert.equal(url.origin, 'https://sonarcloud.io');
    assert.equal(request.method, 'GET');
    assert.equal(url.searchParams.get('componentKeys'), 'demo');
    return Response.json({ issues: [{ key: 'issue', component: 'loader', rule: 'example',
      message: 'Contact demo@example.test' }] });
  });
  const result = await sonar.read('loader', AbortSignal.timeout(2000));
  assert.equal(result.status, 'ok');
  assert.match(result.observations[0].excerpt, /MASKED:email/);
  const gemini = geminiProvider({ GEMINI_API_KEY: 'test-key', GEMINI_MODEL: 'test-model' }, async (url, request) => {
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    assert.equal(request.headers['x-goog-api-key'], 'test-key');
    assert.equal(JSON.parse(request.body).generationConfig.responseMimeType, 'application/json');
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
      usageMetadata: { totalTokenCount: 4 } });
  });
  assert.equal((await gemini.complete({ instruction: 'Test', input: {}, schema: {},
    signal: AbortSignal.timeout(2000) })).usage.totalTokens, 4);
  assert.doesNotMatch(mask('password="test-value" \n user@example.test \n Bearer demo-credential'), /test-value|example.test|demo-credential/);
});
