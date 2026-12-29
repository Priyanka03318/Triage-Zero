import { createRound2Server } from '../src/round2/server.mjs';

const port = Number(process.env.TRIAGE_PORT ?? 4322);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Set TRIAGE_PORT to an integer from 1 to 65535.');
  process.exitCode = 1;
} else {
  try {
    const server = await createRound2Server({ dataDir: process.env.TRIAGE_DATA_DIR });
    server.on('error', error => {
      console.error(error.code === 'EADDRINUSE' ? 'Port is already in use. Choose another TRIAGE_PORT.' :
        'The local server could not start.');
      process.exitCode = 1;
    });
    server.listen(port, '127.0.0.1', () => console.log('Round 2 backend at http://127.0.0.1:' + port));
  } catch {
    console.error('The Round 2 application data directory could not be opened.');
    process.exitCode = 1;
  }
}
