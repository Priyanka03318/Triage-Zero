import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

// Separate demo operator process. It generates telemetry and has intake access only.
const token = process.env.TRIAGE_INTAKE_TOKEN;
const port = Number(process.env.TRIAGE_PORT ?? 4322);
const resourceId = 'shipment-ingest';
const start = new Date();
const stamp = offset => new Date(start.getTime() + offset).toISOString();
const previous = { event_id: 'shipment-one', shipment_status: 'dispatched' };
const changed = { event_id: 'shipment-two', shipment_status: { value: 'arrived' } };
const warehouse = [];

function load(row) {
  if (typeof row.shipment_status !== 'string') {
    throw Error('shipment_status rejected: expected string; received ' + typeof row.shipment_status);
  }
  warehouse.push({ ...row });
}

const lastAlert = 'runs/demo-last-alert.json';

async function send(body) {
  const response = await fetch('http://127.0.0.1:' + port + '/api/intake', { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw Error('Live intake returned HTTP ' + response.status + '.');
  return (await response.json()).incident;
}

// npm run demo:pipeline -- --change
// The pipeline owner changes the loader after an investigation. The same alert is sent again with the new
// configuration, so any earlier package or approval becomes stale.
async function changeLastAlert() {
  const body = JSON.parse(await readFile(lastAlert, 'utf8').catch(() => {
    throw Error('Send an alert first with npm run demo:pipeline.');
  }));
  const config = body.files.find(file => file.name === 'config/loader.txt');
  config.content = 'shipment_status type: string or object\nchanged ' + stamp(0);
  const incident = await send(body);
  console.log('Loader configuration changed for ' + incident.incidentId + '. Refresh the review page.');
}

try {
  if (!token) throw Error('Set TRIAGE_INTAKE_TOKEN in the server and producer environment.');
  if (process.argv.includes('--change')) {
    await changeLastAlert();
    process.exit(0);
  }
  load(previous);
  let reason;
  try {
    load(changed);
  } catch (error) {
    reason = error.message;
  }
  if (!reason) throw Error('The demonstration requires a loader rejection.');
  const alert = { alertId: randomUUID(), title: 'Shipment ingestion rejected a source event',
    observedAt: stamp(0), resourceId, signal: 'job_failure', message: 'shipment-ingest failed after one rejected event' };
  const files = [
    { name: 'runs.log', content: stamp(-2000) + ' shipment-ingest succeeded\n' + stamp(0) + ' shipment-ingest failed; event rejected' },
    { name: 'loader.log', content: stamp(0) + ' shipment-ingest ERROR ' + reason },
    { name: 'schema-history.json', content: [
      JSON.stringify({ at: stamp(-3000), field: 'shipment_status', type: typeof previous.shipment_status }),
      JSON.stringify({ at: stamp(-1000), field: 'shipment_status', type: typeof changed.shipment_status }),
    ].join('\n') },
    { name: 'metrics.csv', content: stamp(0) + ',warehouse.shipments,rows=' + warehouse.length + ',rejected=1' },
    { name: 'config/loader.txt', content: 'shipment_status type: string' },
    { name: 'lineage.json', content: JSON.stringify({ nodes: [{ id: 'shipment-source' }, { id: resourceId },
      { id: 'warehouse.shipments' }], edges: [{ from: 'shipment-source', to: resourceId },
      { from: resourceId, to: 'warehouse.shipments' }] }) },
  ];
  const incident = await send({ alert, files });
  await mkdir('runs', { recursive: true });
  await writeFile(lastAlert, JSON.stringify({ alert, files }));
  console.log('Live alert registered as ' + incident.incidentId);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
