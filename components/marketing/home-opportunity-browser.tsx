import * as React from 'react'
import type { HomeOpportunitySnapshot, HomeSourceStatus } from '@/lib/home-opportunity-types'
import { researchSourceLabels } from '@/lib/research-catalog'

const publicTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
})

function PostedTime({ value }: { value: string }) {
  return <time dateTime={value}>{publicTime.format(new Date(value))} UTC</time>
}

function coverageNote(source: HomeSourceStatus, hasCard: boolean) {
  if (source.note) return source.note
  if (source.status === 'cooldown') return 'The source asked us to check again later.'
  if (source.status === 'unconfigured' || source.status === 'access') return 'A public feed is unavailable for this source.'
  if (!source.available) return 'The source could not be checked.'
  if (source.partial) return hasCard ? 'Partial results.' : 'No qualifying post in the results available.'
  return hasCard ? 'Original listing included.' : 'No qualifying post in the past 24 hours.'
}

export function HomeOpportunityBrowser({ snapshot }: { snapshot: HomeOpportunitySnapshot }) {
  const { opportunities, sources, checkedAt } = snapshot
  const represented = new Set(opportunities.map(post => post.source))
  const gaps = sources.filter(row => !represented.has(row.source) || row.partial || !row.available)

  return <div className="cf-opportunity-browser">
    {opportunities.length ? <ul className="cf-opportunity-grid">
      {opportunities.map(post => {
        const source = researchSourceLabels[post.source]
        return <li key={post.url}><article>
          <div className="cf-opportunity-meta">
            <strong>{source}</strong>
            <span>{post.category === 'A' ? 'Hiring request' : 'Possible opportunity'}</span>
          </div>
          <h3>{post.title}</h3>
          {post.attribution && <p className="cf-opportunity-attribution">{post.attribution}</p>}
          <dl>
            <div><dt>Published</dt><dd><PostedTime value={post.postedAt} /></dd></div>
            {post.pay && <div><dt>Budget or rate</dt><dd>{post.pay}</dd></div>}
          </dl>
          <a className="cf-opportunity-original" href={post.url} target="_blank" rel="noopener noreferrer"
            aria-label={'View original on ' + source + ' — ' + post.title}>
            View original <span aria-hidden="true">↗</span>
          </a>
        </article></li>
      })}
    </ul> : <p className="cf-opportunity-empty">{sources.some(row => row.available)
      ? 'No new hiring requests were found in the past 24 hours.'
      : 'The public sources could not be checked. Please try again later.'}</p>}
    <footer className="cf-opportunity-footer">
      <p className="cf-opportunity-status">Last checked <PostedTime value={checkedAt} /></p>
      {gaps.length > 0 && <details className="cf-opportunity-coverage">
        <summary>Source coverage</summary>
        <dl>{gaps.map(row => <div key={row.source}>
          <dt>{researchSourceLabels[row.source]}</dt>
          <dd>{coverageNote(row, represented.has(row.source))}</dd>
        </div>)}</dl>
      </details>}
    </footer>
  </div>
}
