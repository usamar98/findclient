'use client'
import { useState, useTransition } from 'react'
import { publicSearch } from '@/app/(public)/tools/actions'
import { redditSearchParams, SourceSearchLinks } from '@/components/workspace/source-search-links'
import { qualificationLabels, type LeadQualification } from '@/lib/lead-qualification-schema'
type Hit = {
  title: string
  body: string
  url: string
  source: string
  posted_at: string
  author?: string
  qualification?: LeadQualification
}
const postedTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
})
export function PublicSearch({
  redditOnly = false,
  nativeSearch = false,
}: {
  redditOnly?: boolean
  nativeSearch?: boolean
}) {
  const [term, setTerm] = useState('Shopify'),
    [hits, setHits] = useState<readonly Hit[]>([]),
    [label, setLabel] = useState(''),
    [manualQuery, setManualQuery] = useState<string>(),
    [searched, setSearched] = useState(false),
    [busy, start] = useTransition()
  return (
    <div className="public-search">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (nativeSearch) {
            window.location.assign('https://www.reddit.com/search/?' + redditSearchParams(term))
            return
          }
          start(async () => {
            try {
              const result = await publicSearch(term, redditOnly)
              setHits(result.hits)
              setLabel(result.mode)
              setManualQuery(result.redditAccessPending ? term : undefined)
              setSearched(result.searched === true)
            } catch {
              setHits([])
              setLabel('Search is unavailable. Please try again.')
              setManualQuery(undefined)
              setSearched(false)
            }
          })
        }}
      >
        <label>
          Skill or problem
          <input
            required
            minLength={2}
            maxLength={80}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Shopify theme development"
          />
        </label>
        <button disabled={busy}>{nativeSearch ? 'Search on Reddit ↗' : busy ? 'Searching…' : 'Find requests'}</button>
      </form>
      {nativeSearch && <p>Automatic public results are unavailable. Open your search on Reddit to see recent threads.</p>}
      <p aria-live="polite">{label}</p>
      {hits.length > 0 ? (
        <ul>
          {hits.map((hit) => (
            <li key={hit.url}>
              <small>
                {hit.source === 'stackexchange' ? 'Stack Overflow' : hit.source}
                {hit.author ? ' · ' + hit.author : ''} ·{' '}
                <time dateTime={hit.posted_at}>
                  {hit.posted_at.length === 10 ? hit.posted_at : postedTime.format(new Date(hit.posted_at))}
                </time>
              </small>
              <h3>
                <a href={hit.url} target="_blank" rel="noopener noreferrer">
                  {hit.title}
                </a>
              </h3>
              {hit.qualification && <p>{qualificationLabels[hit.qualification.category]} · {hit.qualification.score}/100</p>}
              <p>{hit.body}</p>
              {hit.source === 'stackexchange' && (
                <small>
                  Excerpt · <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>
                </small>
              )}
            </li>
          ))}
        </ul>
      ) : (
        manualQuery ? <p><SourceSearchLinks source="reddit" query={manualQuery} /></p>
          : searched && <p>Try a broader skill or a shorter phrase.</p>
      )}
    </div>
  )
}
