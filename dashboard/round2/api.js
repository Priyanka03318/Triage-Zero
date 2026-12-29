export async function request(path, body, signal) {
  const response = await fetch('/api' + path, body === undefined ? { signal } : {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-triage-zero': '1' },
    body: JSON.stringify(body), signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw Object.assign(new Error(result?.error?.message ?? 'The local backend did not return a response.'), {
      status: response.status, code: result?.error?.code,
    });
  }
  return result;
}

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
