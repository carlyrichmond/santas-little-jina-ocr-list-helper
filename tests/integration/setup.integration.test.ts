/** Checks that `setup-es` is idempotent against a live cluster. Opt-in: `npm run test:integration`. */
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const enabled = process.env.ES_INTEGRATION === '1';

/**
 * Runs setup-es without throwing on a non-zero exit, so a failure (such as the OCR endpoint
 * returning 403) shows the script's own output instead of a bare "Command failed".
 */
function run() {
  const result = spawnSync('npx', ['tsx', '--env-file=.env', 'scripts/setup-es.ts'], { encoding: 'utf8' });
  if (result.error) throw result.error;
  const output = `${result.stdout}${result.stderr}`;
  const failures = output.split('\n').filter((line) => line.startsWith('✗'));
  return { status: result.status, output, failures };
}

describe.skipIf(!enabled)('setup-es (live cluster)', () => {
  it('can be run twice, and the second run changes nothing', () => {
    const first = run();
    const second = run();

    // The first run may create things or find them already there, but the second must create nothing.
    expect(second.output, `second run created something:\n${second.output}`).not.toMatch(/'created'/);
    expect(second.output, `second run reported nothing as existing:\n${second.output}`).toMatch(/exists/);

    // Whatever failed first time (e.g. an endpoint the cluster can't serve) must fail identically,
    // and the exit code must not change: a second run shouldn't fix or break anything.
    expect(second.failures, `failures differ between runs:\n${second.output}`).toEqual(first.failures);
    expect(second.status, `exit code changed between runs:\n${second.output}`).toBe(first.status);
  }, 120_000);

  it('exits cleanly, so the cluster is fully set up', () => {
    const { status, output } = run();
    expect(status, `setup-es exited non-zero:\n${output}`).toBe(0);
  }, 120_000);
});
