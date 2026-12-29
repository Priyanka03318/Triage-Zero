import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createRound2Server } from '../src/round2/server.mjs';
import { mask, normalizeInput, readObservations } from '../src/round2/inputs.mjs';
import { geminiProvider, sonarConnector } from '../src/round2/providers.mjs';
import { investigate } from '../src/round2/workflow.mjs';
import { incidentView } from '../dashboard/round2/views.js';
import { evaluateRound2 } from '../scripts/evaluate-round2.mjs';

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

test('the default dashboard serves the Round 2 workspace assets', async t => {
  const http = await fixture(t, { provider: provider() });
  const home = await http.get('/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Incident intelligence/);
  for (const path of ['/app.js', '/views.js', '/api.js', '/style.css']) {
    assert.equal((await http.get(path)).status, 200);
  }
});

test('inbox search and filters apply before pagination and return matching totals', async t => {
  const http = await fixture(t, { provider: provider() });
  const older = await http.post('/api/incidents', { alert: { ...alert,
    title: 'Older delivery alert', resourceId: 'shipment-loader', signal: 'rare & specific' } });
  assert.equal(older.status, 201);
  const { incident } = await older.json();
  for (let index = 0; index < 51; index++) {
    assert.equal((await http.post('/api/incidents', { title: 'Recent delivery ' + index, text: 'New shipment' })).status, 201);
  }
  const list = async params => (await http.get('/api/incidents?' + new URLSearchParams(params))).json();
  const first = await list({ limit: 50 });
  assert.equal(first.incidents.length, 50);
  assert.equal(first.total, 52);
  assert.ok(!first.incidents.some(item => item.incidentId === incident.incidentId));
  const found = await list({ query: '  RARE & SPECIFIC  ', source: 'replay', limit: 50 });
  assert.deepEqual(found.incidents.map(item => item.incidentId), [incident.incidentId]);
  assert.equal(found.total, 1);
  assert.equal(found.incidentCount, 52);
  assert.deepEqual((await list({ query: 'shipment-loader', source: 'live' })).incidents, []);
  const second = await list({ query: 'DELIVERY', offset: 50, limit: 50 });
  assert.equal(second.total, 52);
  assert.equal(second.incidents.length, 2);
  assert.ok(second.incidents.some(item => item.incidentId === incident.incidentId));
});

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

test('a conclusion with one cause gets a competing-hypothesis pass and keeps both records', async t => {
  const model = provider();
  const original = model.complete;
  let passes = 0;
  model.complete = async request => {
    if (request.input.purpose !== 'investigate') return original(request);
    passes++;
    const competing = request.input.alternativePass;
    const record = request.input.evidence.find(row => row.kind === (competing ? 'schema' : 'log'));
    const citation = { evidenceId: record.id, quote: record.excerpt };
    return { value: { action: 'conclude', tool: 'none', query: '', hypotheses: [{
      id: competing ? 'H2' : 'H1', statement: competing ? 'The input type did not change.' : 'The loader rejected the object type.',
      status: competing ? 'ruled_out' : 'supported',
      supporting: competing ? [] : [citation], contradicting: competing ? [citation] : [],
      rationale: competing ? 'Schema history records the change in type.' : 'The loader log identifies the rejected type.',
    }] } };
  };
  const http = await fixture(t, { provider: model });
  const { incident } = await (await http.post('/api/incidents', input)).json();
  const { run } = await finish(http, incident);
  assert.equal(passes, 2);
  assert.deepEqual(run.hypotheses.map(item => [item.id, item.status]), [['H1', 'supported'], ['H2', 'ruled_out']]);
  assert.equal(run.hypotheses[1].contradicting.length, 1);
});

test('an evidence-backed false alarm can be confirmed without a remediation or applied change', async t => {
  const mock = provider();
  const http = await fixture(t, { provider: { ...mock, async complete(args) {
    const response = await mock.complete(args);
    if (args.input.purpose === 'detect') return { ...response, value: { ...response.value, verdict: 'false_alarm' } };
    if (args.input.purpose === 'diagnose') {
      const value = response.value;
      return { ...response, value: { ...value, detection: { ...value.detection, verdict: 'false_alarm' }, outcome: 'false_alarm' } };
    }
    assert.notEqual(args.input.purpose, 'recommend');
    return response;
  } } });
  const { incident } = await (await http.post('/api/incidents', input)).json();
  const { run, path } = await finish(http, incident);
  assert.equal(run.diagnosis.outcome, 'false_alarm');
  assert.equal(run.recommendation, null);
  assert.equal(run.review.eligible, true);
  const route = { tab: 'review', incidentId: incident.incidentId };
  assert.match(incidentView(route, incident, run, [], [], '', ''), />Confirm false alarm</);
  const session = await http.post('/api/review-session', {});
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const decision = await http.post(path + '/decision', { decision: 'approved', reviewer: 'Engineer',
    packageVersion: run.review.packageVersion, fingerprint: run.review.fingerprint }, { cookie });
  assert.equal(decision.status, 200);
  const saved = await (await http.get(path)).json();
  assert.equal(saved.review.decision.appliedChanges, 0);
  assert.match(incidentView(route, incident, saved, [], [], '', ''), />False alarm confirmed</);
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

test('Gemini distinguishes transient service failures from quota and model errors', async () => {
  for (const [status, code, retryable] of [
    [503, 'MODEL_UNAVAILABLE', true], [429, 'MODEL_QUOTA', true], [404, 'MODEL_UNAVAILABLE', false],
  ]) {
    const gemini = geminiProvider({ GEMINI_API_KEY: 'test-key', GEMINI_MODEL: 'test-model' }, async () =>
      Response.json({ error: { message: 'upstream details' } }, { status }));
    await assert.rejects(gemini.complete({ instruction: 'Test', input: {}, schema: {}, signal: AbortSignal.timeout(2000) }), error => {
      assert.equal(error.code, code);
      assert.equal(error.retryable, retryable);
      assert.match(error.message, new RegExp('HTTP ' + status));
      assert.doesNotMatch(error.message, /upstream details/);
      return true;
    });
  }
});

test('Gemini retries a rate-limited phase and stops if Retry-After exceeds the run budget', async () => {
  for (const retryAfter of ['0', '600']) {
    const events = [];
    const purposes = [];
    const mock = provider();
    const gemini = geminiProvider({ GEMINI_API_KEY: 'test', GEMINI_MODEL: 'test-model' }, async (_, request) => {
      const payload = JSON.parse(JSON.parse(request.body).contents[0].parts[0].text);
      purposes.push(payload.purpose);
      if (purposes.length === 1) return Response.json({}, { status: 429, headers: { 'retry-after': retryAfter } });
      assert.equal(payload.retry, undefined);
      const { value } = await mock.complete({ input: payload });
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] });
    });
    const pending = investigate({ incident: normalizeInput(input, false), run: { runId: 'retry-test' }, provider: gemini,
      sonar: { ready: false }, timeout: 5000, emit: async (type, data) => events.push({ type, data }) });
    if (retryAfter === '0') {
      assert.equal((await pending).reviewEligible, true);
      assert.deepEqual(purposes.slice(0, 2), ['detect', 'detect']);
      assert.ok(events.some(event => event.type === 'model_waiting' && event.data.waitMs === 0));
    } else {
      await assert.rejects(pending, { code: 'MODEL_QUOTA' });
      assert.deepEqual(purposes, ['detect']);
      assert.ok(!events.some(event => event.type === 'model_waiting'));
    }
  }
});

test('redacts secrets in logs, structured files and outbound Gemini payloads while retaining numeric evidence', async () => {
  const secrets = ['db-example', 'aws-example', 'url-example', 'xoxb-example-fake', 'json"example'];
  const log = 'DB_PASSWORD=db-example aws_secret_access_key=aws-example https://example.test/?token=url-example&next=1 xoxb-example-fake at=1766887450000 rows=123456789012';
  const json = JSON.stringify([{ at: '2026-12-28T02:04:10Z', DB_PASSWORD: secrets[4], rows: 123456789012 }], null, 2);
  const incident = normalizeInput({ alert, files: [{ name: 'loader.log', content: log }, { name: 'changes.json', content: json }] }, false);
  const masked = incident.files[0].content;
  for (const secret of secrets.slice(0, 4)) assert.ok(!masked.includes(secret));
  assert.match(masked, /at=1766887450000 rows=123456789012/);
  assert.equal(mask(masked), masked);
  assert.deepEqual(JSON.parse(incident.files[1].content), [{ at: '2026-12-28T02:04:10Z', DB_PASSWORD: '[MASKED:secret]', rows: 123456789012 }]);
  const legacy = readObservations({ ...incident, files: [{ name: 'loader.log', kind: 'log', content: log }] }, 'search_logs');
  assert.equal(legacy.observations[0].excerpt, masked);

  const provider = geminiProvider({ GEMINI_API_KEY: 'test', GEMINI_MODEL: 'test-model' }, async (_, request) => {
    const payload = JSON.parse(JSON.parse(request.body).contents[0].parts[0].text);
    assert.equal(payload.log, masked);
    assert.equal(payload.credentials.DB_PASSWORD, '[MASKED:secret]');
    return Response.json({ candidates: [{ content: { parts: [{ text: '{}' }] } }] });
  });
  await provider.complete({ instruction: 'Test', input: { log, credentials: { DB_PASSWORD: secrets[4] } },
    schema: {}, signal: AbortSignal.timeout(2000) });
});

test('late errors, warnings and nearby log entries outrank older noise even for broad searches', async () => {
  const lines = Array.from({ length: 400 }, () => '2026-12-28T01:00:00Z INFO shipment healthy');
  lines[299] = '2026-12-28T03:04:10Z ERROR shipment rejected';
  lines[300] = '2026-12-28T03:04:11Z WARN shipment retry scheduled';
  lines[301] = '2026-12-28T03:04:12Z INFO shipment failed validation';
  const incident = normalizeInput({ ...input, files: input.files.map(file => file.name === 'loader.log'
    ? { ...file, content: lines.join('\n') } : file) }, false);
  for (const query of ['', 'shipment rejected']) {
    const { status, observations } = readObservations(incident, 'search_logs', query);
    assert.equal(status, 'truncated');
    assert.equal(observations.length, 20);
    assert.deepEqual(observations.slice(0, 3).map(item => item.locator), ['L300', 'L301', 'L302']);
  }
  const mock = provider();
  const complete = async args => {
    if (args.input.purpose === 'detect') {
      assert.equal(args.input.evidence.find(record => record.kind === 'log').locator, 'L300');
    }
    return mock.complete(args);
  };
  await investigate({ incident, run: { runId: 'rank-test' }, provider: { ...mock, complete },
    sonar: { ready: false }, emit: async () => {} });
});

test('common log timestamps are normalized to UTC and appear on the timeline', async () => {
  const source = [
    '2026-12-28 02:04:10 loader rejected',
    '[2026-12-28 02:04:11,123] loader restarted',
    '2026-12-28,02:04:12, loader validated',
    '[2026-12-28T07:34:13+0530] loader retried',
    '2026-12-28T02:04:14 loader finished',
    '2026-02-30 02:04:15 malformed date',
  ];
  const started = normalizeInput({ alert: { ...alert, observedAt: '[2026-12-28 02:04:10]' }, files: [
    ...input.files.filter(file => file.name !== 'loader.log'), { name: 'loader.log', content: source.join('\n') },
  ] }, true);
  assert.equal(started.alert.observedAt, '2026-12-28T02:04:10.000Z');
  const timestamps = source.slice(0, 5).map((_, index) => '2026-12-28T02:04:' + (10 + index) + (index === 1 ? '.123Z' : '.000Z'));
  const result = await investigate({ incident: started, run: { runId: 'timestamp-test' }, provider: provider(),
    sonar: { ready: false }, emit: async () => {} });
  assert.deepEqual(result.timeline.filter(item => item.kind === 'log').map(item => item.at), timestamps);
  assert.equal(result.evidence.find(item => item.locator === 'L6').at, null);
});

test('CSV evidence separates row counts from timestamps while preserving quoted comma fractions', () => {
  const rows = [
    '2026-12-28 02:04:10,123',
    '2026-12-28 02:04:11,123456',
    '"warehouse,west","2026-12-28 02:04:12,345",20',
    'warehouse,2026-12-28T07:34:13.500+0530,50',
  ];
  const incident = normalizeInput({ alert, files: [{ name: 'metrics.csv', content: rows.join('\n') }] }, false);
  const { observations } = readObservations(incident, 'get_metrics');
  assert.deepEqual(observations.map(item => item.at), ['2026-12-28T02:04:10.000Z', '2026-12-28T02:04:11.000Z',
    '2026-12-28T02:04:12.345Z', '2026-12-28T02:04:13.500Z']);
  assert.deepEqual(observations.map(item => item.excerpt), rows);
});

test('numeric Unix timestamps in JSON and JSONL appear on the timeline in UTC', async () => {
  const start = Date.parse('2026-12-28T02:04:10Z');
  const incident = normalizeInput({ ...input, files: [
    ...input.files,
    { name: 'changes.json', content: JSON.stringify([
      { timestamp: start, change: 'started deploy' },
      { at: (start + 1000) / 1000, change: 'validated deploy' },
      { rows: start, change: 'row count only' },
    ], null, 2) },
    { name: 'deploy.jsonl', content: JSON.stringify({ timestamp: (start + 2000) / 1000, change: 'retry started' }) +
      '\n' + JSON.stringify({ timestamp: start + 3000, change: 'retry ended' }) },
  ] }, false);
  const result = await investigate({ incident, run: { runId: 'epoch-timestamp-test' },
    provider: provider(), sonar: { ready: false }, emit: async () => {} });
  assert.deepEqual(result.timeline.filter(item => item.kind === 'change').map(item => item.at),
    ['2026-12-28T02:04:10.000Z', '2026-12-28T02:04:11.000Z', '2026-12-28T02:04:12.000Z', '2026-12-28T02:04:13.000Z']);
  assert.equal(result.evidence.find(item => item.locator === '$[2]').at, null);
  assert.deepEqual(result.evidence.filter(item => item.source === 'deploy.jsonl').map(item => item.locator), ['L1', 'L2']);
});

test('pretty-printed JSON keeps changes with their own timestamps and JSONL keeps line locators', () => {
  const changes = [
    { previous: '2026-12-27T01:00:00Z', change: 'deployed mapping', at: '2026-12-28 02:04:10' },
    { timestamp: '2026-12-28T02:05:00Z', change: 'reverted mapping', token: 'fake-credential' },
  ];
  const incident = normalizeInput({ alert, files: [
    { name: 'changes.json', content: JSON.stringify(changes, null, 2) },
    { name: 'deploy.jsonl', content: changes.map(item => JSON.stringify(item)).join('\n') },
  ] }, false);
  const { observations } = readObservations(incident, 'list_changes');
  assert.deepEqual(observations.map(item => item.locator), ['$[0]', '$[1]', 'L1', 'L2']);
  assert.deepEqual(observations.slice(0, 2).map(item => item.at), ['2026-12-28T02:04:10.000Z', '2026-12-28T02:05:00.000Z']);
  assert.equal(JSON.parse(observations[0].excerpt).change, changes[0].change);
  assert.equal(JSON.parse(observations[1].excerpt).token, '[MASKED:secret]');
  assert.deepEqual(readObservations(incident, 'list_changes', 'reverted').observations.map(item => item.locator), ['$[1]', 'L2']);
});

test('evaluation preserves a failed trace and continues to export a real review package from the backend', async t => {
  const root = await mkdtemp(join(tmpdir(), 'triage-evaluation-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const outputDir = join(root, 'outputs');
  const mock = provider();
  const model = { ...mock, async complete(args) {
    if (args.input.alert.resourceId === 'unavailable') throw Object.assign(Error('Gemini unavailable.'), { code: 'MODEL_UNAVAILABLE' });
    return mock.complete(args);
  } };
  const expected = { verdict: 'real_incident', domain: 'schema_change', outcome: 'root_cause_found' };
  const report = await evaluateRound2({ outputDir, provider: model, selected: [
    { id: 'failure', input: { ...input, alert: { ...input.alert, resourceId: 'unavailable' } }, expected },
    { id: 'success', input, expected },
  ] });
  assert.equal(report.executedCases, 2);
  assert.equal(report.matchedLabels, 1);
  assert.equal(report.failedRuns, 1);
  const artifact = (id, name) => readFile(join(outputDir, id, name), 'utf8');
  assert.match(await artifact('failure', 'trace.jsonl'), /"type":"run_failed"/);
  assert.equal(JSON.parse(await artifact('failure', 'failure.json')).failure.code, 'MODEL_UNAVAILABLE');
  await assert.rejects(artifact('failure', 'package.json'), { code: 'ENOENT' });
  assert.match(await artifact('success', 'trace.jsonl'), /"type":"package_ready"/);
  const pkg = JSON.parse(await artifact('success', 'package.json'));
  assert.equal(pkg.safety.appliedChanges, 0);
  assert.match(pkg.fingerprint, /^[a-f0-9]{64}$/);
  assert.match(await artifact('success', 'package.md'), /Rollback/);
  assert.deepEqual(JSON.parse(await readFile(join(outputDir, 'scores.json'), 'utf8')), report);
});
