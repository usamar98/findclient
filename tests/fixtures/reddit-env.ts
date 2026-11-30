import type { TestContext } from 'node:test'

export function setRedditEnv(t: TestContext, overrides: Record<string, string> = {}) {
  const settings = {
    REDDIT_COMMERCIAL_APPROVED: 'true', REDDIT_CLIENT_ID: 'test-id', REDDIT_CLIENT_SECRET: 'test-secret',
    REDDIT_USER_AGENT: 'test-fixture', HOME_REDDIT_PUBLIC_DISPLAY: '', ...overrides,
  }
  const before = Object.keys(settings).map(key => [key, process.env[key]] as const)
  Object.assign(process.env, settings)
  t.after(() => {
    for (const [key, previous] of before) {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    }
  })
}
