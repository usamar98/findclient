import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import test from 'node:test'

test('scheduled backfill uses the saved service, preserves buyer evidence and only updates assessment fields', () => {
  execFileSync(process.execPath, [
    '--conditions=react-server', '--require', 'tsx/cjs', join(__dirname, 'fixtures', 'legacy-qualifications.ts'),
  ], { timeout: 30_000 })
})
