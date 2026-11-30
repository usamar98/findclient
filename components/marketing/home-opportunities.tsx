import { Suspense } from 'react'
import { getHomeOpportunities } from '@/lib/home-opportunities'
import { HomeOpportunityBrowser } from './home-opportunity-browser'
import './home-opportunities.css'

async function OpportunityFeed() {
  const snapshot = await getHomeOpportunities()
  return <HomeOpportunityBrowser snapshot={snapshot} />
}

export function HomeOpportunities() {
  return <section className="cf-home-section cf-opportunities" id="opportunities" aria-labelledby="home-opportunities-heading">
    <div className="cf-section-intro">
      <h2 id="home-opportunities-heading">Live opportunities</h2>
      <p>See who posted in the past 24 hours. Choose a service and open the original request to check the scope and terms.</p>
    </div>
    <Suspense fallback={<p className="cf-opportunity-status" role="status">Checking public hiring sources…</p>}>
      <OpportunityFeed />
    </Suspense>
  </section>
}
