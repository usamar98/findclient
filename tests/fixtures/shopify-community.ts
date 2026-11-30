import type { TestContext } from 'node:test'

export function shopifyAccess(t: TestContext, hosts = 'community.shopify.com,community.shopify.dev') {
  const previous = process.env.SHOPIFY_COMMUNITY_AUTHORIZED_HOSTS
  t.after(() => {
    if (previous === undefined) delete process.env.SHOPIFY_COMMUNITY_AUTHORIZED_HOSTS
    else process.env.SHOPIFY_COMMUNITY_AUTHORIZED_HOSTS = previous
  })
  process.env.SHOPIFY_COMMUNITY_AUTHORIZED_HOSTS = hosts
}
