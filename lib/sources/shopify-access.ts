const communityHosts = ['community.shopify.com', 'community.shopify.dev'] as const

/** Merchant and developer communities have separate terms and collection scopes. */
export function authorizedShopifyHosts() {
  const configured = (process.env.SHOPIFY_COMMUNITY_AUTHORIZED_HOSTS ?? '')
    .split(',').map(host => host.trim().toLowerCase())
  return communityHosts.filter(host => configured.includes(host))
}
