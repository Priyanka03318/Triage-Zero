import { runPreflight } from '../src/preflight.mjs';

async function main() {
  const includeUnige = process.argv.includes('--unige');
  const result = await runPreflight(process.env, { includeUnige });
  console.log(JSON.stringify(result, null, 2));
  if (result.passed) {
    console.log('\nPreflight PASSED — ready to queue repair jobs.');
    process.exitCode = 0;
  } else {
    console.log(`\nPreflight found ${result.blockers.length} setup blocker(s) — fix these before queueing live Sonar/Maven jobs:`);
    for (const blocker of result.blockers) {
      console.log(`  - [${blocker.target}] ${blocker.error}`);
    }
    process.exitCode = 0;
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
