import { createHash } from 'node:crypto';

export const domains = ['pipeline_failure', 'schema_change', 'sql_transformation', 'gcp_service',
  'auth_connectivity', 'infra_config_change', 'api_dependency', 'data_quality', 'code_defect', 'unknown'];

const patterns = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, 'private-key'],
  [/\b(?:Bearer|Basic)\s+[\w+./=-]{4,}/gi, 'credential'],
  [/\b(?:AIza[\w-]{20,}|ya29\.[\w-]+|(?:AKIA|ASIA)[A-Z0-9]{16}|gh[pousr]_[\w]+|github_pat_[\w]+|sk-[\w-]{12,})\b/g, 'key'],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, 'jwt'],
  [/\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|authorization)["']?\s*[:=]\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s,;}&]+)/gi, 'secret'],
  [/(?<=:\/\/)[^\s/@:]+:[^\s/@]+(?=@)/g, 'credential'],
  [/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, 'email'],
  [/(?:[A-Z]:[\\/]Users[\\/]|\/(?:home|Users)\/)[^\\/\s]+/gi, 'home'],
  [/(?<![\w:-])\+?\d(?:[ ().-]?\d){9,18}(?![\w:-])/g, 'number'],
];

export function mask(text) {
  let filtered = String(text ?? '');
  for (const [pattern, kind] of patterns) {
    filtered = filtered.replace(pattern, value => '[MASKED:' + kind + ']' + (value.match(/\n/g) ?? []).join(''));
  }
  return filtered;
}

export function scrub(value) {
  if (typeof value === 'string') return mask(value);
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key,
      /^(?:password|passwd|secret|api[_-]?key|token|authorization|private[_-]?key)$/i.test(key)
        ? '[MASKED:secret]' : scrub(entry)]));
  }
  return value;
}

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const fail = (code, message, status = 400) => Object.assign(new Error(message), { code, status });
const iso = value => typeof value === 'string' && !Number.isNaN(Date.parse(value))
  ? new Date(value).toISOString() : null;

const sourceGroups = [
  ['schema', /schema|contract/], ['iam', /iam|permission|audit/],
  ['lineage', /lineage|dependenc/], ['metric', /metric|freshness|quality/],
  ['change', /change|commit|deploy/], ['run', /job|run|scheduler/],
  ['health', /outage|health|provider/], ['history', /history/],
  ['code', /^(repo|code)\/|\.(?:js|mjs|py|java|ts)$/],
  ['config', /config|\.(?:sql|ya?ml)$/], ['log', /log/],
];

export function normalizeInput(body, live) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail('BAD_INPUT', 'Expected an incident object.');
  if (body.files !== undefined && (!Array.isArray(body.files) || body.files.length > 128)) {
    throw fail('BAD_INPUT', 'Supply up to 128 text files.');
  }
  const files = (body.files ?? []).map(file => {
    if (typeof file?.name !== 'string' || typeof file?.content !== 'string' ||
        !/^[a-z0-9_. -]+(?:\/[a-z0-9_. -]+)*$/i.test(file.name) ||
        file.name.split('/').some(part => part === '..' || part === '.') ||
        file.name.length > 180 || file.content.includes('\0')) {
      throw fail('BAD_INPUT', 'Use relative text filenames and valid text content.');
    }
    if (Buffer.byteLength(file.content) > 2 * 1024 * 1024) throw fail('TOO_LARGE', 'Each file is limited to 2 MB.', 413);
    const name = mask(file.name);
    return { name, kind: sourceGroups.find(([, pattern]) => pattern.test(name.toLowerCase()))?.[0] ?? 'text',
      content: mask(file.content) };
  });
  const alertFile = files.find(file => file.name === 'alert.json');
  let embeddedAlert;
  try {
    if (alertFile) embeddedAlert = JSON.parse(alertFile.content);
  } catch {
    // The original masked text remains available for inspection.
  }
  const input = body.alert ?? embeddedAlert ?? {};
  if (typeof body.text === 'string' && body.text.trim()) {
    if (Buffer.byteLength(body.text) > 2 * 1024 * 1024) throw fail('TOO_LARGE', 'Incident text exceeds 2 MB.', 413);
    files.push({ name: 'incident.txt', kind: 'log', content: mask(body.text) });
  }
  const alert = {
    alertId: typeof input.alertId === 'string' ? mask(input.alertId).slice(0, 128) : null,
    title: mask(input.title ?? body.title ?? 'Imported incident').slice(0, 200),
    observedAt: iso(input.observedAt ?? input.fired_at),
    resourceId: mask(input.resourceId ?? input.service ?? 'unknown').slice(0, 160),
    signal: mask(input.signal ?? input.source ?? 'unknown').slice(0, 160),
    message: mask(input.message ?? files.find(file => file.content.trim())?.content.split(/\r?\n/)[0]).slice(0, 1500),
    correlationId: input.correlationId ? mask(input.correlationId).slice(0, 128) : null,
  };
  if (!alert.message || (live && (!alert.alertId || !alert.observedAt || !body.alert))) {
    throw fail('BAD_INPUT', 'An incident needs an alert message. Live intake also needs a timestamp and alert ID.');
  }
  if (new Set(files.map(file => file.name.toLowerCase())).size !== files.length) {
    throw fail('BAD_INPUT', 'Incident filenames must be unique after masking.');
  }
  return { title: alert.title, alert, files, sourceMode: live ? 'live' : 'replay' };
}

export const toolGroups = {
  get_run_history: ['run', 'history'], search_logs: ['log', 'text'], get_metrics: ['metric'],
  list_changes: ['change', 'config'], get_schema_versions: ['schema'],
  get_access_and_health: ['iam', 'health'], trace_lineage: ['lineage'], inspect_code: ['code', 'config'],
};

export function readObservations(incident, tool, query = '') {
  const kinds = toolGroups[tool];
  if (!kinds) throw fail('INVALID_TOOL', 'Unknown evidence tool.');
  const classified = incident.files.filter(file => kinds.includes(file.kind) && file.name !== 'alert.json');
  const terms = query.toLowerCase().match(/[\w.-]+/g)?.slice(0, 8) ?? [];
  const results = [];
  for (const file of classified) {
    const lines = file.content.replace(/\r\n/g, '\n').split('\n');
    const revision = digest(file.content);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (!line.trim() || (terms.length && !terms.some(term => line.toLowerCase().includes(term)))) continue;
      const timestamp = line.match(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)/)?.[0];
      results.push({ kind: file.kind, source: file.name, locator: 'L' + (index + 1),
        resource: incident.alert.resourceId, at: iso(timestamp), revision, excerpt: line.trim().slice(0, 420) });
      if (results.length === 21) return { status: 'truncated', observations: results.slice(0, 20) };
    }
  }
  return { status: results.length ? 'ok' : classified.length ? 'empty' : 'unavailable', observations: results };
}
