const incidentId = /^inc-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const runId = /^run-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const evidenceId = /^E[1-9]\d*$/;

function checkedId(value, pattern) {
  if (typeof value !== 'string' || !pattern.test(value)) throw Error('Invalid workspace record ID.');
  return encodeURIComponent(value);
}

function endpoint(path, query) {
  const url = new URL(path, window.location.origin);
  if (query) url.search = new URLSearchParams(query).toString();
  if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
    throw Error('Invalid workspace endpoint.');
  }
  return url;
}

async function request(url, body, signal) {
  const options = body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-triage-zero': '1' },
    body: JSON.stringify(body),
  };
  const response = await fetch(url, { ...options, signal, mode: 'same-origin', redirect: 'error' });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw Object.assign(new Error(result?.error?.message ?? 'The local backend did not return a response.'), {
      status: response.status, code: result?.error?.code,
    });
  }
  return result;
}

export const api = {
  incidents: (query, signal) => request(endpoint('/api/incidents', query), undefined, signal),
  incident: (id, signal) => request(endpoint('/api/incidents/' + checkedId(id, incidentId)), undefined, signal),
  incidentRuns: (id, signal) => request(endpoint('/api/incidents/' + checkedId(id, incidentId) + '/runs'), undefined, signal),
  importIncident: body => request(endpoint('/api/incidents'), body),
  startRun: (id, body) => request(endpoint('/api/incidents/' + checkedId(id, incidentId) + '/runs'), body),
  run: (id, signal) => request(endpoint('/api/runs/' + checkedId(id, runId)), undefined, signal),
  events: id => endpoint('/api/runs/' + checkedId(id, runId) + '/events'),
  evidence: (id, citation) => request(endpoint('/api/runs/' + checkedId(id, runId) + '/evidence/' + checkedId(citation, evidenceId))),
  report: (query, signal) => request(endpoint('/api/report', query), undefined, signal),
  health: signal => request(endpoint('/api/health'), undefined, signal),
  reviewSession: () => request(endpoint('/api/review-session'), {}),
  decide: (id, body) => request(endpoint('/api/runs/' + checkedId(id, runId) + '/decision'), body),
};

export const sampleIncident = {
  alert: {
    title: 'Shipment ingestion rejected a source event',
    observedAt: '2026-12-28T03:05:00Z',
    resourceId: 'shipment-ingest',
    signal: 'job_failure',
    message: 'The shipment ingestion job failed and the reporting table missed its refresh.',
  },
  files: [
    { name: 'schema-history.json', content: '{"at":"2026-12-28T03:00:00Z","field":"shipment_status","before":"string","after":"object"}' },
    { name: 'loader.log', content: '2026-12-28T03:04:00Z shipment-ingest rejected shipment_status: expected string, received object' },
    { name: 'metrics.csv', content: '2026-12-28T03:05:00Z,warehouse.shipments,lag_minutes=65,rejected_rows=1' },
    { name: 'runs.log', content: '2026-12-28T02:30:00Z shipment-ingest succeeded\n2026-12-28T03:04:00Z shipment-ingest failed' },
    { name: 'lineage.json', content: '{"nodes":[{"id":"shipment-source"},{"id":"shipment-ingest"},{"id":"warehouse.shipments"}],"edges":[{"from":"shipment-source","to":"shipment-ingest"},{"from":"shipment-ingest","to":"warehouse.shipments"}]}' },
  ],
};
