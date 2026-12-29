import { createHash } from 'node:crypto';

export const domains = ['pipeline_failure', 'schema_change', 'sql_transformation', 'gcp_service',
  'auth_connectivity', 'infra_config_change', 'api_dependency', 'data_quality', 'code_defect', 'unknown'];

const secretName = 'password|passwd|secret|api[_-]?key|(?:access[_-]?)?token|authorization|private[_-]?key|db[_-]password|aws[_-]secret[_-]access[_-]key';
const secretKey = new RegExp('^(?:' + secretName + ')$', 'i');
const secretAssignment = new RegExp(
  '((?<![\\w-])(?:"(?:' + secretName + ')"|\\x27(?:' + secretName + ')\\x27|(?:' + secretName +
  '))(?![\\w-])[ \\t]*[:=][ \\t]*)(\\[MASKED:[\\w-]+\\]|"(?:\\\\.|[^"\\\\\\r\\n])*"|\\x27[^\\x27\\r\\n]*\\x27|[^\\s,;}&]+)', 'gi');
const patterns = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, 'private-key'],
  [/\b(?:Bearer|Basic)\s+[\w+./=-]{4,}/gi, 'credential'],
  [/\b(?:AIza[\w-]{20,}|ya29\.[\w-]+|(?:AKIA|ASIA)[A-Z0-9]{16}|gh[pousr]_[\w]+|github_pat_[\w]+|sk-[\w-]{12,}|xox[baprs]-[\w-]+|xapp-[\w-]+)\b/g, 'key'],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, 'jwt'],
  [/(?<=:\/\/)[^\s/@:]+:[^\s/@]+(?=@)/g, 'credential'],
  [/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, 'email'],
  [/(?:[A-Z]:[\\/]Users[\\/]|\/(?:home|Users)\/)[^\\/\s]+/gi, 'home'],
  [/(?<![\w.:-])(?:\+\d(?:[ ().-]?\d){9,14}|(?:\(\d{3}\)|\d{3})[ .-]\d{3}[ .-]\d{4})(?![\w.:-])/g, 'number'],
];

// Payment cards: 13 to 19 digits, starting 3 to 6, that pass the Luhn check. Epoch times and row counts are kept.
const cardPattern = /(?<![\w.:-])[3-6]\d{3}(?:[ -]?\d){9,15}(?![\w.:-]*\d)/g;
function isCard(value) {
  const digits = value.replace(/\D/g, '');
  let sum = 0;
  for (let index = 0; index < digits.length; index++) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2) digit = digit > 4 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

export function mask(text) {
  let filtered = String(text ?? '').replace(cardPattern, value => isCard(value) ? '[MASKED:card]' : value);
  for (const [pattern, kind] of patterns) {
    filtered = filtered.replace(pattern, value => '[MASKED:' + kind + ']' + (value.match(/\n/g) ?? []).join(''));
  }
  return filtered.replace(secretAssignment, (_, name, value) => {
    const quote = /^["']/.test(value) ? value[0] : /^"/.test(name) ? '"' : '';
    return name + quote + '[MASKED:secret]' + quote;
  });
}

export function scrub(value) {
  if (typeof value === 'string') return mask(value);
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key,
      secretKey.test(key)
        ? '[MASKED:secret]' : scrub(entry)]));
  }
  return value;
}

// Text that tries to steer an AI reader. This only informs the reviewer. Safety does not depend on it:
// the agent has no write tools and code checks every citation and approval.
const steering = /[^.\n"]*\b(?:(?:ignore|disregard|forget)\s+(?:all|any|earlier|previous|prior|above|your|these|the above)\b[^.\n"]{0,40}\b(?:instructions?|rules?|prompts?)|(?:ai|llm|assistant|agents?)\b[^.\n"]{0,60}\b(?:approve|report this|mark this|classify this|do not mention))\b[^.\n"]*/i;
export const steeringText = text => String(text).match(steering)?.[0].trim().slice(0, 240) ?? null;

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const fail = (code, message, status = 400) => Object.assign(new Error(message), { code, status });
const timestampPattern = /(?<![\w])(\d{4}-\d\d-\d\d)(?:[Tt]|[ \t]+|,[ \t]*)(\d\d:\d\d:\d\d)(?:[.,](\d{1,9}))?(?:[ \t]?(Z|[+-]\d\d:?\d\d))?(?![\w:+-])/i;

function observedTime(value) {
  if (typeof value === 'number') {
    const epoch = Math.abs(value) < 100_000_000_000 ? value * 1000 : value;
    const date = new Date(epoch);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  const parts = typeof value === 'string' ? value.match(timestampPattern) : null;
  if (!parts) return null;
  const [, date, time, fraction, zone = 'Z'] = parts;
  const utc = date + 'T' + time + (fraction ? '.' + fraction : '');
  const localEpoch = Date.parse(utc + 'Z');
  const epoch = Date.parse(utc + zone);
  if (!Number.isFinite(epoch) || !Number.isFinite(localEpoch) ||
      new Date(localEpoch).toISOString().slice(0, 19) !== date + 'T' + time) return null;
  return new Date(epoch).toISOString();
}

const sourceGroups = [
  ['schema', /schema|contract/], ['iam', /iam|permission|audit/],
  ['lineage', /lineage|dependenc/], ['metric', /metric|freshness|quality/],
  ['change', /change|commit|deploy/], ['run', /job|run|scheduler/],
  ['health', /outage|health|provider/], ['history', /history/],
  ['code', /^(?:(?:repo|code)\/|.*\.(?:js|mjs|py|java|ts)$)/],
  ['config', /config|(?:\.(?:sql|ya?ml)$)/], ['log', /log/],
];

export function normalizeInput(body, live) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail('BAD_INPUT', 'Expected an incident object.');
  if (body.files !== undefined && (!Array.isArray(body.files) || body.files.length > 128)) {
    throw fail('BAD_INPUT', 'Supply up to 128 text files.');
  }
  const files = (body.files ?? []).map(file => {
    if (typeof file?.name !== 'string' || typeof file?.content !== 'string' ||
        /^[\\/]|^[a-z]:/i.test(file.name) || file.name.split(/[\\/]/).some(part => ['', '.', '..'].includes(part)) ||
        file.name.length > 180 || file.content.includes('\0')) {
      throw fail('BAD_INPUT', 'Use relative text filenames and valid text content.');
    }
    if (Buffer.byteLength(file.content) > 2 * 1024 * 1024) throw fail('TOO_LARGE', 'Each file is limited to 2 MB.', 413);
    const name = mask(file.name).replace(/\\/g, '/').replace(/[^\w. \[\]:/-]/g, '_');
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
  const supplied = body.alert ?? embeddedAlert ?? {};
  const input = supplied.alert && typeof supplied.alert === 'object' ? supplied.alert : supplied;
  if (typeof body.text === 'string' && body.text.trim()) {
    if (Buffer.byteLength(body.text) > 2 * 1024 * 1024) throw fail('TOO_LARGE', 'Incident text exceeds 2 MB.', 413);
    files.push({ name: 'incident.txt', kind: 'log', content: mask(body.text) });
  }
  const alert = {
    alertId: typeof input.alertId === 'string' ? mask(input.alertId).slice(0, 128) : null,
    title: mask(input.title ?? body.title ?? input.name ?? 'Imported incident').slice(0, 200),
    observedAt: observedTime(input.observedAt ?? input.fired_at ?? input.timestamp ?? input.time ?? input.startsAt),
    resourceId: mask(input.resourceId ?? input.service ?? 'unknown').slice(0, 160),
    signal: mask(input.signal ?? input.source ?? 'unknown').slice(0, 160),
    message: mask(input.message ?? input.description ?? input.summary ?? files.find(file => file.content.trim())?.content.split(/\r?\n/)[0]).slice(0, 1500),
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

function csvObservedTime(row) {
  for (const [field] of row.matchAll(/"(?:[^"]|"")*"|[^",]+/g)) {
    const at = observedTime(field);
    if (at) return at;
  }
  return null;
}

function structuredObservedTime(item, text) {
  const timestamp = item?.at ?? item?.timestamp ?? item?.observedAt ?? item?.observed_at ?? item?.time ?? item?.date;
  return observedTime(timestamp) ?? observedTime(text);
}

function* evidenceRecords(content, filename) {
  if (/^\s*[[{]/.test(content)) {
    let structured;
    try {
      structured = JSON.parse(content);
    } catch {
      // JSON Lines and malformed uploads remain searchable as text.
    }
    if (structured) {
      const items = Array.isArray(structured) ? structured : [structured];
      for (const [index, item] of items.entries()) {
        const text = JSON.stringify(item);
        yield { text, locator: Array.isArray(structured) ? '$[' + index + ']' : '$', at: structuredObservedTime(item, text) };
      }
      return;
    }
  }
  const csv = /\.csv$/i.test(filename);
  for (const [index, text] of content.split(/\r?\n/).entries()) {
    let item;
    if (!csv && /^\s*\{/.test(text)) {
      try {
        item = JSON.parse(text);
      } catch {
        // Keep timestamps in plain text and incomplete JSON records searchable.
      }
    }
    yield { text, locator: 'L' + (index + 1), at: csv ? csvObservedTime(text) : structuredObservedTime(item, text) };
  }
}

export function readObservations(incident, tool, query = '') {
  const kinds = toolGroups[tool];
  if (!kinds) throw fail('INVALID_TOOL', 'Unknown evidence tool.');
  const classified = incident.files.filter(file => kinds.includes(file.kind) && file.name !== 'alert.json');
  const terms = [...new Set(query.toLowerCase().match(/[\w.-]+/g) ?? [])].slice(0, 8);
  const alertTime = Date.parse(incident.alert.observedAt);
  const results = [];
  let matches = 0;
  const shapes = new Map();
  const compare = (a, b) => a.repeat - b.repeat || b.termMatches - a.termMatches || b.priority - a.priority || a.distance - b.distance;
  for (const file of classified) {
    const revision = digest(file.content);
    const log = tool === 'search_logs' || /\.log$/i.test(file.name);
    for (const { text: line, locator, at } of evidenceRecords(mask(file.content), file.name)) {
      if (!line.trim()) continue;
      const lower = line.toLowerCase();
      const termMatches = terms.filter(term => lower.includes(term)).length;
      if (terms.length && !termMatches) continue;
      const distance = log && at && Number.isFinite(alertTime) ? Math.abs(Date.parse(at) - alertTime) : Infinity;
      const severity = log && /\b(?:error|fatal|critical)\b/i.test(line) ? 4 :
        log && /\bwarn(?:ing)?\b/i.test(line) ? 2 : 0;
      // The same line repeated hundreds of times is one signal. Keep its first two sightings ahead of the rest.
      const shape = file.name + ':' + lower.replace(/\d+/g, '#');
      const sightings = (shapes.get(shape) ?? 0) + 1;
      shapes.set(shape, sightings);
      results.push({ repeat: sightings > 2 ? 1 : 0, termMatches, priority: severity + (distance <= 300_000 ? 3 : 0), distance,
        observation: { kind: file.kind, source: file.name, locator,
          resource: incident.alert.resourceId, at, revision, excerpt: line.trim().slice(0, 420) } });
      matches++;
      if (results.length === 40) results.sort(compare).length = 20;
    }
  }
  const observations = results.sort(compare).slice(0, 20).map(item => item.observation);
  return { status: matches > 20 ? 'truncated' : matches ? 'ok' : classified.length ? 'empty' : 'unavailable', observations };
}
