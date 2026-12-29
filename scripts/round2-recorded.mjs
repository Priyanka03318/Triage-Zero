// Opens the saved evaluation runs in the dashboard. Needs no model key and calls no model.
// Every run is labelled "Recorded run". New investigations still need GEMINI_API_KEY.
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { scenarios } from '../tests/round2-scenarios.mjs';
import { digest, normalizeInput } from '../src/round2/inputs.mjs';
import { createRound2Server } from '../src/round2/server.mjs';

const port = Number(process.env.TRIAGE_PORT ?? 4322);
const samples = resolve('samples');
const dataDir = resolve('runs/recorded');

async function newestPackage(id) {
  const folders = (await readdir(samples, { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name).sort().reverse();
  for (const folder of folders) {
    const pkg = await readFile(join(samples, folder, id, 'package.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (pkg) return { pkg, trace: await readFile(join(samples, folder, id, 'trace.jsonl'), 'utf8') };
  }
  return null;
}

await rm(dataDir, { recursive: true, force: true });
await mkdir(join(dataDir, 'incidents'), { recursive: true });
let loaded = 0;
for (const item of scenarios) {
  const saved = await newestPackage(item.id);
  if (!saved) continue;
  const { pkg, trace } = saved;
  const events = trace.trim().split('\n').map(line => JSON.parse(line));
  const incident = normalizeInput(item.input, false);
  const revision = digest(incident);
  await writeFile(join(dataDir, 'incidents', pkg.incidentId + '.json'), JSON.stringify({ ...incident,
    incidentId: pkg.incidentId, revision, intakeKey: null, createdAt: events[0].at }));
  const runDir = join(dataDir, 'runs', pkg.runId);
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, 'trace.jsonl'), trace);
  await writeFile(join(runDir, 'run.json'), JSON.stringify({ runId: pkg.runId, incidentId: pkg.incidentId,
    sourceMode: pkg.sourceMode, runMode: 'recorded', sourceRevision: revision, parentRunId: null, reviewerNote: null,
    status: 'awaiting_review', stage: 'review', startedAt: events[0].at, finishedAt: events.at(-1).at,
    usage: pkg.usage, package: pkg }));
  loaded++;
}

const server = await createRound2Server({ dataDir });
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? 'Port is already in use. Stop the other server or set TRIAGE_PORT.' : 'The server could not start.');
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => console.log(loaded + ' recorded runs at http://127.0.0.1:' + port));
