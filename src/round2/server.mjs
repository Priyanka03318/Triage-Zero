import { createServer } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, open, readFile, readdir, rename, truncate } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { digest, fail, mask, normalizeInput, scrub } from './inputs.mjs';
import { geminiProvider, sonarConnector } from './providers.mjs';
import { investigate } from './workflow.mjs';

const activeStatuses = new Set(['queued', 'running']);
const now = () => new Date().toISOString();
const identifier = /^(?:inc|run)-[a-f0-9-]{36}$/;
const sanitizerModule = new URL('../../node_modules/dompurify/dist/purify.es.mjs', import.meta.url);
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2' };

async function atomic(file, data) {
  const temp = file + '.' + randomUUID() + '.tmp';
  const handle = await open(temp, 'wx', 0o600);
  try {
    await handle.writeFile(JSON.stringify(data));
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temp, file);
}

function write(res, status, data, type = 'application/json') {
  const payload = type === 'application/json' ? JSON.stringify(data) : data;
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(payload);
}

async function json(req) {
  if (!String(req.headers['content-type']).toLowerCase().startsWith('application/json')) {
    throw fail('BAD_REQUEST', 'Send a JSON request body.');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 10 * 1024 * 1024) {
      req.resume();
      throw fail('TOO_LARGE', 'Request exceeds 10 MB.', 413);
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
    return value;
  } catch {
    throw fail('BAD_REQUEST', 'Expected a JSON object.');
  }
}

function sameSecret(input, expected) {
  if (typeof input !== 'string' || !expected) return false;
  const actual = Buffer.from(input);
  const desired = Buffer.from(expected);
  return actual.length === desired.length && timingSafeEqual(actual, desired);
}

function markdown(pkg) {
  const safe = value => String(value ?? '').replace(/[<>&]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[char]);
  const list = values => values.length ? values.map(value => '- ' + safe(value)).join('\n') : '- None recorded';
  const refs = claim => (claim?.citations ?? []).map(ref => ref.evidenceId).join(', ');
  const r = pkg.recommendation;
  return [
    '# ' + safe(pkg.diagnosis.headline),
    `Run: ${pkg.runId} · Package: ${pkg.packageVersion} · Source: ${pkg.sourceMode}`,
    '## Detection', `${pkg.detection.verdict} / ${pkg.detection.domain} / ${pkg.detection.severity}`,
    safe(pkg.detection.rationale?.statement), '## Diagnosis', safe(pkg.diagnosis.mechanism?.statement),
    'Evidence: ' + refs(pkg.diagnosis.mechanism), 'Confidence rubric: ' + pkg.diagnosis.confidence.score + '/100',
    '### Causal chain', list(pkg.diagnosis.causalChain.map(link => link.statement + ' [' + refs(link) + ']')),
    '### Missing evidence', list(pkg.diagnosis.missingEvidence),
    '### Hypotheses tested', list(pkg.hypotheses.map(item => `${item.status}: ${item.statement} ${item.rationale}`)),
    '### Instructions found in incident data and ignored', list((pkg.safety.ignoredInstructions ?? []).map(item => `${item.quote} [${item.evidenceId}]`)), '## Recommendation',
    ...(r ? [safe(r.summary.statement), 'Evidence: ' + refs(r.summary), r.action === 'none' ? '### Workaround' : '### Proposed change', safe(r.proposedChange),
      '### Impact', safe(r.impact), '### Risks', list(r.risks), '### Validation', list(r.validation),
      '### Rollback', list(r.rollback), '### Alternatives', list(r.alternatives)] : ['No remediation proposed.']),
    '## Retrieved evidence', list(pkg.evidence.map(item =>
      `${item.id} · ${item.source} · ${item.locator} · ${item.excerpt}`)),
    '## Human review', 'This is the immutable proposal. Review decisions are stored separately.',
    'Read-only · 0 changes applied', '',
  ].join('\n\n');
}

export async function createRound2Server({ dataDir, dashboardDir, provider = geminiProvider(),
  sonar = sonarConnector(), intakeToken = process.env.TRIAGE_INTAKE_TOKEN,
  publicOrigin = process.env.RENDER_EXTERNAL_URL, judgePassword = process.env.TRIAGE_JUDGE_PASSWORD,
  maxConcurrentRuns = Number(process.env.TRIAGE_MAX_CONCURRENT_RUNS ?? 2),
  maxDailyRuns = Number(process.env.TRIAGE_MAX_DAILY_RUNS ?? 30) } = {}) {
  if (![maxConcurrentRuns, maxDailyRuns].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw Error('Investigation limits must be positive integers.');
  }
  const hosted = publicOrigin ? new URL(publicOrigin) : null;
  if (hosted && (hosted.protocol !== 'https:' || hosted.pathname !== '/' || hosted.search || hosted.hash || hosted.username || hosted.password)) {
    throw Error('The hosted origin must be an HTTPS origin.');
  }
  if (hosted && (!judgePassword || judgePassword.length < 16)) throw Error('Set a judge password of at least 16 characters.');
  const root = resolve(dataDir ?? 'runs/round2');
  const dashboard = resolve(dashboardDir ?? 'dashboard/round2');
  const incidents = new Map();
  const runs = new Map();
  const histories = new Map();
  const stream = new EventEmitter();
  stream.setMaxListeners(0);
  const reviewing = new Set();
  const ingesting = new Set();
  const journalWrites = new Map();
  const session = randomUUID();
  const incidentPath = id => join(root, 'incidents', id + '.json');
  const runDir = id => join(root, 'runs', id);
  const runPath = id => join(runDir(id), 'run.json');

  await mkdir(join(root, 'incidents'), { recursive: true });
  await mkdir(join(root, 'runs'), { recursive: true });
  for (const file of await readdir(join(root, 'incidents'), { withFileTypes: true })) {
    if (!file.isFile() || !identifier.test(file.name.slice(0, -5)) || !file.name.endsWith('.json')) continue;
    const row = JSON.parse(await readFile(join(root, 'incidents', file.name), 'utf8'));
    incidents.set(row.incidentId, row);
  }
  for (const file of await readdir(join(root, 'runs'), { withFileTypes: true })) {
    if (!file.isDirectory() || !identifier.test(file.name)) continue;
    const run = await readFile(runPath(file.name), 'utf8').then(JSON.parse).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!run) continue;
    runs.set(run.runId, run);
    const journalPath = join(runDir(run.runId), 'trace.jsonl');
    const journal = await readFile(journalPath, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    const complete = journal.slice(0, journal.lastIndexOf('\n') + 1);
    if (complete !== journal) await truncate(journalPath, Buffer.byteLength(complete));
    const lines = complete.split('\n');
    histories.set(run.runId, lines.filter(Boolean).map(JSON.parse));
    if (activeStatuses.has(run.status)) {
      run.status = 'failed';
      run.finishedAt = now();
      run.error = { code: 'RUN_INTERRUPTED', message: 'The server restarted during this run.', retryable: true };
      await atomic(runPath(run.runId), run);
      await event(run, 'run_failed', run.error);
    }
  }

  function event(run, type, data) {
    const previous = journalWrites.get(run.runId) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(() => appendEvent(run, type, data));
    journalWrites.set(run.runId, next);
    const clear = () => {
      if (journalWrites.get(run.runId) === next) journalWrites.delete(run.runId);
    };
    void next.then(clear, clear);
    return next;
  }

  async function appendEvent(run, type, data) {
    const records = histories.get(run.runId);
    const entry = { seq: records.length + 1, at: now(), runId: run.runId, type, data: scrub(data) };
    const fd = await open(join(runDir(run.runId), 'trace.jsonl'), 'a', 0o600);
    try {
      await fd.writeFile(JSON.stringify(entry) + '\n');
      await fd.sync();
    } finally {
      await fd.close();
    }
    records.push(entry);
    stream.emit(run.runId, entry);
  }

  function freshness(run) {
    const current = incidents.get(run.incidentId);
    if (!current || !run.package) return 'unknown';
    return current.revision === run.sourceRevision ? 'fresh' : 'stale';
  }

  const canApprove = pkg => Boolean(pkg?.reviewEligible) || pkg?.diagnosis?.outcome === 'false_alarm';
  const reviewState = run => run?.decision?.decision ?? (run?.package ? 'pending' : 'unavailable');

  function view(run) {
    return { ...(run.package ?? {}), schemaVersion: '2.0', runId: run.runId, incidentId: run.incidentId,
      sourceMode: run.sourceMode, runMode: run.runMode ?? 'fresh', parentRunId: run.parentRunId,
      status: run.decision ? 'decided' : run.status, stage: run.stage, startedAt: run.startedAt,
      finishedAt: run.finishedAt, error: run.error, usage: run.usage,
      review: { packageVersion: run.package?.packageVersion ?? null, fingerprint: run.package?.fingerprint ?? null,
        freshness: freshness(run), reviewState: reviewState(run),
        eligible: canApprove(run.package) && freshness(run) === 'fresh' && !run.decision,
        decision: run.decision ?? null } };
  }

  async function execute(run, incident) {
    try {
      run.status = 'running';
      await atomic(runPath(run.runId), run);
      await event(run, 'run_started', { sourceMode: run.sourceMode });
      const content = await investigate({ incident, run, provider, sonar, emit: async (type, data) => {
        if (type === 'stage_changed') run.stage = data.stage;
        await event(run, type, data);
      } });
      const published = { schemaVersion: '2.0', runId: run.runId, incidentId: run.incidentId,
        packageVersion: 1, sourceMode: run.sourceMode, runMode: 'fresh', ...content, usage: run.usage };
      const fingerprint = digest({ sourceRevision: run.sourceRevision, package: published });
      const finished = { ...run, finishedAt: now(), stage: 'review', status: 'awaiting_review',
        package: { ...published, fingerprint } };
      await atomic(runPath(run.runId), finished);
      Object.assign(run, finished);
      await event(run, 'package_ready', { packageVersion: 1, fingerprint });
    } catch (error) {
      if (run.package) return;
      run.status = 'failed';
      run.finishedAt = now();
      const expected = typeof error.code === 'string' && /^(MODEL_|WORKFLOW_|RUN_)/.test(error.code);
      run.error = { code: expected ? error.code : 'RUN_FAILED',
        message: expected ? mask(error.message) : 'The investigation could not be completed.',
        retryable: true };
      await atomic(runPath(run.runId), run);
      await event(run, 'run_failed', run.error);
    }
  }

  function lookup(map, id) {
    if (!identifier.test(id) || !map.has(id)) throw fail('NOT_FOUND', 'The requested record does not exist.', 404);
    return map.get(id);
  }

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
    try {
      const port = server.address().port;
      const address = '127.0.0.1:' + port;
      const alias = 'localhost:' + port;
      if (req.headers.host !== address && req.headers.host !== alias && req.headers.host !== hosted?.host) {
        throw fail('BAD_ORIGIN', 'Use the local server address.', 403);
      }
      const origin = hosted?.origin ?? (req.headers.host === address ? `http://127.0.0.1:${port}` : `http://localhost:${port}`);
      const url = new URL(req.url, origin);
      const path = url.pathname;
      const parts = path.split('/').slice(1);
      const post = req.method === 'POST';
      if (hosted && path !== '/api/health' && path !== '/api/intake') {
        const authorization = 'Basic ' + Buffer.from('judge:' + judgePassword).toString('base64');
        if (!sameSecret(req.headers.authorization, authorization)) {
          res.setHeader('WWW-Authenticate', 'Basic realm="Triage Zero judges", charset="UTF-8"');
          return write(res, 401, { error: { code: 'JUDGE_LOGIN', message: 'Sign in with the supplied judge credentials.' } });
        }
      }
      if (post && path !== '/api/intake' &&
          (req.headers.origin !== origin || req.headers['x-triage-zero'] !== '1')) {
        throw fail('BAD_ORIGIN', 'Use the same-origin dashboard request.', 403);
      }
      if (post && path === '/api/review-session') {
        res.setHeader('Set-Cookie', 'triage_reviewer=' + session + '; Path=/api; HttpOnly; SameSite=Strict' + (hosted ? '; Secure' : ''));
        return write(res, 200, { reviewerMode: 'device-local' });
      }
      if (!post && req.method !== 'GET') throw fail('METHOD_NOT_ALLOWED', 'Use GET or POST.', 405);
      if (!post && path === '/vendor/dompurify.mjs') {
        return write(res, 200, await readFile(sanitizerModule), mime['.mjs']);
      }
      if (!post && path === '/api/health') return write(res, 200, { ok: true, provider: provider.name,
        model: provider.model, modelReady: provider.ready, modelReadiness: provider.ready ? 'configured' : 'unconfigured',
        connectors: { sonarqube: sonar.ready ? 'configured' : 'unconfigured', liveIntake: Boolean(intakeToken) },
        appliedChanges: 0 });
      if (post && (path === '/api/incidents' || path === '/api/intake')) {
        const live = path === '/api/intake';
        if (live && !sameSecret(req.headers.authorization, intakeToken ? 'Bearer ' + intakeToken : null)) {
          throw fail('INTAKE_FORBIDDEN', 'The live intake credential is invalid or disabled.', 403);
        }
        const input = normalizeInput(await json(req), live);
        const key = live ? input.alert.resourceId + ':' + input.alert.alertId : randomUUID();
        if (ingesting.has(key)) throw fail('INTAKE_ACTIVE', 'An update for this alert is already being saved.', 409);
        ingesting.add(key);
        try {
          const existing = live && [...incidents.values()].find(item => item.intakeKey === key);
          if (existing && [...reviewing].some(id => runs.get(id)?.incidentId === existing.incidentId)) {
            throw fail('REVIEW_ACTIVE', 'Retry the source update after the current review.', 409);
          }
          const revision = digest(input);
          const incident = { ...input, incidentId: existing?.incidentId ?? 'inc-' + randomUUID(), revision,
            intakeKey: live ? key : null, createdAt: existing?.createdAt ?? now() };
          await atomic(incidentPath(incident.incidentId), incident);
          incidents.set(incident.incidentId, incident);
          return write(res, existing ? 200 : 201, { incident: publicIncident(incident) });
        } finally {
          ingesting.delete(key);
        }
      }
      if (!post && path === '/api/incidents') {
        const offset = Number(url.searchParams.get('offset') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 50);
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
          throw fail('BAD_REQUEST', 'Specify a nonnegative offset and a limit between 1 and 100.');
        }
        const query = url.searchParams.get('query')?.trim().toLowerCase();
        const source = url.searchParams.get('source');
        const severity = url.searchParams.get('severity');
        const domain = url.searchParams.get('domain');
        const review = url.searchParams.get('review');
        const latestRuns = new Map();
        for (const run of runs.values()) {
          const previous = latestRuns.get(run.incidentId);
          if (!previous || run.startedAt > previous.startedAt) latestRuns.set(run.incidentId, run);
        }
        const rows = [...incidents.values()].filter(incident => {
          const latest = latestRuns.get(incident.incidentId);
          return (!source || incident.sourceMode === source) &&
            (!severity || latest?.package?.detection.severity === severity) &&
            (!domain || latest?.package?.detection.domain === domain) &&
            (!review || reviewState(latest) === review) &&
            (!query || [incident.title, incident.alert?.resourceId, incident.alert?.signal].join(' ').toLowerCase().includes(query));
        }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return write(res, 200, { incidents: rows.slice(offset, offset + limit)
          .map(incident => publicIncident(incident, latestRuns.get(incident.incidentId) ?? null)),
        total: rows.length, incidentCount: incidents.size });
      }
      if (!post && parts.length === 3 && parts[0] === 'api' && parts[1] === 'incidents') {
        return write(res, 200, { incident: publicIncident(lookup(incidents, parts[2])) });
      }
      if (!post && parts.length === 4 && parts[0] === 'api' && parts[1] === 'incidents' && parts[3] === 'runs') {
        const incident = lookup(incidents, parts[2]);
        const records = [...runs.values()].filter(run => run.incidentId === incident.incidentId)
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
        return write(res, 200, { runs: records.map(run => ({
          runId: run.runId, startedAt: run.startedAt, runMode: run.runMode ?? 'fresh',
          status: run.decision ? 'decided' : run.status, outcome: run.package?.diagnosis.outcome ?? null,
        })) });
      }
      if (post && parts.length === 4 && parts[0] === 'api' && parts[1] === 'incidents' && parts[3] === 'runs') {
        const incident = lookup(incidents, parts[2]);
        const body = await json(req);
        if (!provider.ready) throw fail('MODEL_UNAVAILABLE', 'Configure Gemini before starting a fresh run.', 503);
        if ([...runs.values()].some(run => run.incidentId === incident.incidentId && activeStatuses.has(run.status))) {
          throw fail('RUN_ACTIVE', 'An investigation is already active for this incident.', 409);
        }
        if ([...runs.values()].filter(run => activeStatuses.has(run.status)).length >= maxConcurrentRuns) {
          throw fail('RUN_CAPACITY', 'The shared investigation slots are busy. Retry after a run finishes.', 429);
        }
        const day = now().slice(0, 10);
        if ([...runs.values()].filter(run => run.startedAt.slice(0, 10) === day).length >= maxDailyRuns) {
          throw fail('RUN_DAILY_LIMIT', 'The shared daily investigation limit has been reached. Retry tomorrow UTC.', 429);
        }
        const parent = body.parentRunId ? lookup(runs, body.parentRunId) : null;
        if (parent && (parent.incidentId !== incident.incidentId || parent.decision?.decision !== 'sent_back')) {
          throw fail('INVALID_PARENT', 'Follow-ups require a sent-back run from this incident.', 409);
        }
        const run = { runId: 'run-' + randomUUID(), incidentId: incident.incidentId,
          sourceMode: incident.sourceMode, sourceRevision: incident.revision, parentRunId: parent?.runId ?? null,
          reviewerNote: parent?.decision.note ?? null, status: 'queued', stage: 'observe', startedAt: now() };
        runs.set(run.runId, run);
        histories.set(run.runId, []);
        try {
          await mkdir(runDir(run.runId));
          await atomic(runPath(run.runId), run);
        } catch (error) {
          runs.delete(run.runId);
          histories.delete(run.runId);
          throw error;
        }
        write(res, 202, { runId: run.runId });
        void execute(run, incident).catch(() => {
          run.status = 'failed';
          run.error = { code: 'RUN_STORAGE', message: 'The run could not be saved.', retryable: true };
        });
        return;
      }
      if (!post && path === '/api/report') {
        const sourceMode = url.searchParams.get('sourceMode');
        const from = url.searchParams.get('from');
        const to = url.searchParams.get('to');
        const start = from === null ? -Infinity : Date.parse(from);
        const end = to === null ? Infinity : Date.parse(to);
        if ((sourceMode && !['live', 'replay'].includes(sourceMode)) ||
            Number.isNaN(start) || Number.isNaN(end) || start > end) {
          throw fail('BAD_REQUEST', 'Use a valid source mode and an ordered date range.');
        }
        const included = (mode, timestamp) => (!sourceMode || mode === sourceMode) &&
          Date.parse(timestamp) >= start && Date.parse(timestamp) <= end;
        const rows = [...runs.values()].filter(run => included(run.sourceMode, run.startedAt)).map(view);
        const counts = field => rows.reduce((result, row) => {
          const key = field(row) ?? 'unknown';
          result[key] = (result[key] ?? 0) + 1;
          return result;
        }, {});
        const sum = field => {
          const measured = rows.map(row => row.usage?.[field]).filter(Number.isFinite);
          return measured.length ? measured.reduce((total, value) => total + value, 0) : null;
        };
        const duration = sum('durationMs');
        return write(res, 200, { filters: { sourceMode, from, to },
          incidents: [...incidents.values()].filter(incident => included(incident.sourceMode, incident.createdAt)).length,
          runs: rows.length, averageDurationMs: duration === null ? null : Math.round(duration / rows.filter(row => Number.isFinite(row.usage?.durationMs)).length),
          status: counts(row => row.status),
          verdicts: counts(row => row.detection?.verdict), outcomes: counts(row => row.diagnosis?.outcome),
          review: counts(row => row.review.reviewState), sourceMode: counts(row => row.sourceMode),
          usage: Object.fromEntries(['inputTokens', 'outputTokens', 'totalTokens', 'modelCalls', 'callsWithoutUsage', 'toolCalls'].map(field =>
            [field, sum(field)])) });
      }
      if (parts[0] === 'api' && parts[1] === 'runs' && parts.length >= 3) {
        const run = lookup(runs, parts[2]);
        if (!post && parts.length === 3) return write(res, 200, view(run));
        if (!post && parts[3] === 'freshness' && parts.length === 4) {
          return write(res, 200, { freshness: freshness(run), fingerprint: run.package?.fingerprint ?? null });
        }
        if (!post && parts[3] === 'events' && parts.length === 4) {
          const last = Number(req.headers['last-event-id'] ?? 0);
          if (!Number.isSafeInteger(last) || last < 0) throw fail('BAD_REQUEST', 'Invalid event cursor.');
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store',
            connection: 'keep-alive', 'x-accel-buffering': 'no' });
          const send = entry => {
            if (!res.write('id: ' + entry.seq + '\ndata: ' + JSON.stringify(entry) + '\n\n')) res.end();
          };
          for (const entry of histories.get(run.runId)) {
            if (res.writableEnded) return;
            if (entry.seq > last) send(entry);
          }
          if (res.writableEnded) return;
          stream.on(run.runId, send);
          const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15_000);
          res.on('close', () => {
            clearInterval(heartbeat);
            stream.off(run.runId, send);
          });
          return;
        }
        if (!post && parts[3] === 'evidence' && parts.length === 5) {
          const evidence = run.package?.evidence.find(item => item.id === parts[4]) ??
            histories.get(run.runId).find(entry => entry.type === 'evidence_added' && entry.data.id === parts[4])?.data;
          if (!evidence) throw fail('NOT_FOUND', 'Evidence is not available in this run.', 404);
          return write(res, 200, evidence);
        }
        if (!post && parts[3] === 'exports' && parts.length === 5) {
          const filename = parts[4];
          if (!['package.json', 'package.md', 'trace.jsonl'].includes(filename)) throw fail('NOT_FOUND', 'Unknown export.', 404);
          if (filename !== 'trace.jsonl' && !run.package) throw fail('NOT_FOUND', 'The review package is not ready.', 404);
          res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
          if (filename === 'package.json') return write(res, 200, run.package);
          if (filename === 'package.md') return write(res, 200, markdown(run.package), 'text/markdown; charset=utf-8');
          return write(res, 200, histories.get(run.runId).map(row => JSON.stringify(row) + '\n').join(''), 'application/x-ndjson');
        }
        if (post && parts[3] === 'decision' && parts.length === 4) {
          const cookie = String(req.headers.cookie ?? '').match(/(?:^|;\s*)triage_reviewer=([^;]+)/)?.[1];
          if (!sameSecret(cookie, session)) throw fail('REVIEW_SESSION_REQUIRED', 'Start a local reviewer session.', 403);
          const body = await json(req);
          if (!['approved', 'rejected', 'sent_back'].includes(body.decision) ||
              typeof body.reviewer !== 'string' || !body.reviewer.trim() || body.reviewer.length > 120 ||
              (body.decision !== 'approved' && (typeof body.note !== 'string' || !body.note.trim())) ||
              (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 2000))) {
            throw fail('BAD_REQUEST', 'Provide a reviewer, a valid decision, and a reason when required.');
          }
          if (reviewing.has(run.runId) || run.decision) throw fail('ALREADY_DECIDED', 'This package already has a decision in progress or recorded.', 409);
          if (!run.package || run.status !== 'awaiting_review') throw fail('NOT_REVIEWABLE', 'The package is not awaiting review.', 409);
          if (ingesting.has(incidents.get(run.incidentId)?.intakeKey)) {
            throw fail('INTAKE_ACTIVE', 'Wait for the current source update before recording a decision.', 409);
          }
          if (body.packageVersion !== run.package.packageVersion || body.fingerprint !== run.package.fingerprint ||
              freshness(run) !== 'fresh') throw fail('STALE_PACKAGE', 'Refresh the package or investigate again.', 409);
          if (body.decision === 'approved' && !canApprove(run.package)) {
            throw fail('NOT_APPROVABLE', 'Approval requires a grounded remediation proposal or an evidence-backed false alarm.', 409);
          }
          const decision = { decision: body.decision, reviewer: mask(body.reviewer.trim()), reviewerMode: 'device-local',
            note: mask(body.note ?? ''), at: now(), packageVersion: body.packageVersion, fingerprint: body.fingerprint,
            appliedChanges: 0 };
          reviewing.add(run.runId);
          try {
            await atomic(runPath(run.runId), { ...run, decision });
            run.decision = decision;
            await event(run, 'decision_recorded', decision).catch(() => {});
            return write(res, 200, { review: view(run).review });
          } finally {
            reviewing.delete(run.runId);
          }
        }
      }
      if (!post && !path.startsWith('/api/')) {
        const local = resolve(dashboard, '.' + (path === '/' ? '/index.html' : path));
        if (local.startsWith(dashboard + sep) && mime[extname(local)]) {
          const asset = await readFile(local).catch(() => null);
          if (asset) return write(res, 200, asset, mime[extname(local)]);
        }
      }
      throw fail('NOT_FOUND', 'Unknown route.', 404);
    } catch (error) {
      if (res.headersSent) return res.end();
      return write(res, error.status ?? 500, { error: { code: error.status ? error.code : 'INTERNAL',
        message: error.status ? mask(error.message) : 'The request could not be completed.',
        retryable: !error.status || error.status === 503 } });
    }
  });

  function publicIncident(incident, latest = [...runs.values()].filter(run => run.incidentId === incident.incidentId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]) {
    return { incidentId: incident.incidentId, title: incident.title, sourceMode: incident.sourceMode,
      alert: incident.alert, createdAt: incident.createdAt, latestRun: latest ? {
        runId: latest.runId, status: view(latest).status, severity: latest.package?.detection.severity,
        verdict: latest.package?.detection.verdict, domain: latest.package?.detection.domain,
        reviewState: view(latest).review.reviewState,
      } : null };
  }
  return server;
}
