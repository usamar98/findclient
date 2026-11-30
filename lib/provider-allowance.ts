import 'server-only'
import { admin } from './db/admin'

export async function reserveProviderRead() {
  const limit = Number(process.env.LIVE_RESEARCH_DAILY_PROVIDER_LIMIT?.trim() || 100)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2147483647) return false
  const { data, error } = await admin().rpc('allow_request', {
    p_key: 'live-metered:project', p_limit: limit, p_window: 86400,
  })
  if (error) throw new Error('Provider quota unavailable.')
  return data === true
}
