'use client'

import * as React from 'react'
import { homeServices, type HomeOpportunitySnapshot, type HomeService } from '@/lib/home-opportunity-types'
import { researchSourceLabels } from '@/lib/research-catalog'

const publicTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
})

export function HomeOpportunityBrowser({ snapshot }: { snapshot: HomeOpportunitySnapshot }) {
  const [selected, setSelected] = React.useState<HomeService | 'all'>('all')
  const [limit, setLimit] = React.useState(6)
  const { opportunities, sources, checkedAt } = snapshot
  const visible = selected === 'all' ? opportunities : opportunities.filter(post => post.services.includes(selected))
  const responding = sources.filter(row => row.available).length
  const label = homeServices.find(service => service.key === selected)?.label

  function filter(service: HomeService | 'all') {
    setSelected(service)
    setLimit(6)
  }

  return <div className="cf-opportunity-browser">
    <div className="cf-opportunity-filters" role="group" aria-label="Filter opportunities by service">
      <button type="button" aria-pressed={selected === 'all'} onClick={() => filter('all')}>All services</button>
      {homeServices.map(service => <button type="button" key={service.key} aria-pressed={selected === service.key}
        onClick={() => filter(service.key)}>{service.label}</button>)}
    </div>
    <p className="cf-opportunity-status">Last checked <time dateTime={checkedAt}>{publicTime.format(new Date(checkedAt))} UTC</time>
      {' · '}{responding} of {sources.length} sources responded</p>
    <div aria-live="polite" aria-atomic="true" className="sr-only">
      {visible.length} {visible.length === 1 ? 'opportunity' : 'opportunities'} for {label ?? 'all services'}
    </div>
    {visible.length ? <>
      <ul className="cf-opportunity-grid">
        {visible.slice(0, limit).map(post => <li key={post.url}>
          <article>
            <span className="cf-opportunity-kind">{post.category === 'A' ? 'Hiring request' : 'Possible opportunity'}</span>
            <h3><a href={post.url} target="_blank" rel="noopener noreferrer">{post.title}</a></h3>
            <dl>
              <div><dt>Published</dt><dd><time dateTime={post.postedAt}>{publicTime.format(new Date(post.postedAt))} UTC</time></dd></div>
              <div><dt>Budget or rate</dt><dd>{post.pay ?? 'Not disclosed'}</dd></div>
            </dl>
            <a className="cf-opportunity-original" href={post.url} target="_blank" rel="noopener noreferrer">
              View on {researchSourceLabels[post.source]} <span aria-hidden="true">↗</span>
            </a>
          </article>
        </li>)}
      </ul>
      {visible.length > limit && <button className="cf-opportunity-more" type="button" onClick={() => setLimit(limit + 6)}>Show more opportunities</button>}
    </> : <p className="cf-opportunity-empty">{!responding
      ? 'The public sources could not be checked. Please check back later.'
      : label ? 'No matching public requests for ' + label.toLowerCase() + ' appeared in the sources checked in the past 24 hours.'
        : 'No matching public requests for these seven services appeared in the sources checked in the past 24 hours.'}</p>}
  </div>
}
