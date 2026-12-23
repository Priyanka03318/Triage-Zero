import { open, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function saveReceipt(dir, receipt) {
  const path = join(dir, 'repair.json');
  await writeFile(path + '.tmp', JSON.stringify(receipt, null, 2) + '\n');
  await rename(path + '.tmp', path);
}

export async function appendEvent(dir, type, data = {}) {
  const handle = await open(join(dir, 'events.ndjson'), 'a');
  try {
    await handle.writeFile(JSON.stringify({ at: new Date().toISOString(), type, ...data }) + '\n');
    await handle.sync();
  } finally {
    await handle.close();
  }
}
