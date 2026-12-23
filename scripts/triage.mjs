import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { investigateIncident } from '../src/investigator.mjs';

// Read-only CLI for investigating arbitrary unseen incident logs or JSON alerts.
// Usage: node scripts/triage.mjs <log-or-json-file>
const target = process.argv[2];
if (!target || process.argv.length !== 3) {
  console.error('Usage: node scripts/triage.mjs <log-or-json-file>');
  process.exit(2);
}

const fullPath = resolve(target);
const raw = await readFile(fullPath, 'utf8');
const report = investigateIncident({
  id: basename(fullPath),
  title: basename(fullPath),
  text: raw,
  evidenceRefs: [`file:${basename(fullPath)}`],
});
console.log(JSON.stringify(report, null, 2));
