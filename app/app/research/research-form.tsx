'use client'
import { useActionState, useEffect, useRef, useState } from 'react'
import { JobActions } from '@/components/workspace/job-actions'
import { SourceSearchLinks } from '@/components/workspace/source-search-links'
import { Qualification } from '@/components/workspace/qualification'
import type { JobTracking } from '@/lib/job-tracking-model'
import { isPaidSource, keylessSources, researchSourceLabels, researchSourceNotes, researchSources, researchWindows, type ResearchPost, type ResearchState, type ResearchStatus, type ResearchWindow } from '@/lib/live-research'
import { findFreshPosts } from './actions'

const messages: Record<Exclude<ResearchStatus, 'checked'>, string> = {
  delayed: 'Source publication delay exceeds this window',
  unconfigured: 'Search provider not configured', access: 'Automated access is restricted',
  cooldown: 'Provider rate limit', unavailable: 'Source unavailable', limit: 'Daily search limit reached',
}
const timestamp = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})

function Runtime({ ms }: { ms: number }) {
  return <time className="research-runtime" dateTime={`PT${ms / 1000}S`}>
    {ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`}
  </time>
}

function RunningTimer() {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = performance.now()
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <span role="timer" aria-label="Elapsed search time" className="research-runtime">{seconds} s elapsed</span>
}

function submitSearch(_previous: ResearchState, form: FormData) {
  // Keep previously rendered listings in the browser when running the next search.
  return findFreshPosts({}, form)
}

function PostCard({ post, checkedAt, tracking, proof }: { post: ResearchPost; checkedAt: string; tracking?: JobTracking; proof?: string }) {
  const age = Math.floor((Date.parse(checkedAt) - Date.parse(post.posted_at)) / 60000)
  const ageLabel = age < 1 ? 'Under 1 minute' : age < 60 ? age + (age === 1 ? ' minute' : ' minutes') : Math.floor(age / 60) + (age < 120 ? ' hour' : ' hours')
  const board = researchSourceLabels[post.source]
  return <article className="panel research-post">
    <p>{post.engagement === 'paid_freelance'
      ? <><strong className="research-paid">Paid freelance job</strong> · {board}</>
      : board}{post.author && <> · {post.author}</>}</p>
    <h3><a href={post.url} target="_blank" rel="noopener noreferrer">{post.title}<span aria-hidden="true"> ↗</span></a></h3>
    <Qualification value={post.qualification} />
    {post.engagement === 'paid_freelance' && post.compensation && <p className="research-pay">Listed pay · {post.compensation}</p>}
    {post.engagement === 'contract_pay_unlisted' && <p className="research-pay">Contract · Pay not listed</p>}
    {post.excerpt && post.excerpt !== post.title && <blockquote>{post.excerpt}</blockquote>}
    <time dateTime={post.posted_at}>Posted {timestamp.format(new Date(post.posted_at))} UTC · {ageLabel} old when checked</time>
    {post.engagement && (post.first_found_at
      ? <time dateTime={post.first_found_at}>First found {timestamp.format(new Date(post.first_found_at))} UTC</time>
      : <small>First found time unavailable</small>)}
    {post.source === 'stackexchange' && <small><a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a></small>}
    {proof && <JobActions job={post} proof={proof} initialTracking={tracking} />}
  </article>
}

export function ResearchForm({ initialQuery, initialSources, initialWindow, searchFromInbox }: { initialQuery: string; initialSources: ResearchPost['source'][]; initialWindow: ResearchWindow; searchFromInbox: boolean }) {
  const [q, setQuery] = useState(initialQuery)
  const [selected, setSelected] = useState(initialSources)
  const [minutes, setMinutes] = useState<ResearchWindow>(initialWindow)
  const [watch, setWatch] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const initialSearchSent = useRef(false)
  const [state, submit, pending] = useActionState<Awaited<ReturnType<typeof findFreshPosts>>, FormData>(submitSearch, {})
  const paidOnly = selected.length > 0 && selected.every(isPaidSource)
  const snapshot = state.result
  const result = snapshot && snapshot.query === q.trim() && snapshot.minutes === minutes &&
    snapshot.sources.length === selected.length && snapshot.sources.every(s => selected.includes(s.source)) ? snapshot : undefined
  const checked = result?.sources.filter(source => source.status === 'checked').length ?? 0
  const reviewed = result?.sources.reduce((sum, source) => sum + source.reviewed, 0) ?? 0
  const jobs = result?.posts.filter(post => post.kind === 'hiring') ?? []
  const possible = result?.posts.filter(post => post.kind === 'opportunity') ?? []
  const discussions = result?.posts.filter(post => post.kind === 'topic') ?? []
  const canWatch = Boolean(result && checked && (minutes === '1' || minutes === '15') && selected.every(id => keylessSources.includes(id)))

  useEffect(() => {
    if (!searchFromInbox || initialSearchSent.current) return
    initialSearchSent.current = true
    const url = new URL(window.location.href)
    url.searchParams.delete('run')
    window.history.replaceState(window.history.state, '', url)
    formRef.current?.requestSubmit()
  }, [searchFromInbox])

  useEffect(() => {
    if (!watch || !canWatch || pending) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') formRef.current?.requestSubmit()
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [watch, canWatch, pending, result?.checkedAt])

  return <>
    <form ref={formRef} action={submit} className="panel research-form" onChange={() => setWatch(false)}>
      <div className="research-inputs">
        <label>Job title or skill{paidOnly && ' (optional)'}<input type="search" name="q" maxLength={100} required={!paidOnly} placeholder="e.g. Software engineer or Shopify developer" value={q} onChange={e => setQuery(e.target.value)} aria-describedby={paidOnly ? 'paid-search-hint' : undefined} /></label>
        <label>Posted within<select name="window" value={minutes} onChange={e => setMinutes(e.target.value as ResearchWindow)}>
          {Object.entries(researchWindows).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </div>
      <fieldset><legend>Platforms</legend>
        <div className="research-platforms">{researchSources.map(id => <label key={id}>
          <input type="checkbox" name="source" value={id} checked={selected.includes(id)} onChange={e =>
            setSelected(e.target.checked ? [...selected, id] : selected.filter(s => s !== id))} />{researchSourceLabels[id]}
        </label>)}</div>
      </fieldset>
      {paidOnly && <p id="paid-search-hint">Leave keywords empty to browse freelance openings in this time window. Contracts with undisclosed rates are labeled.</p>}
      <p>Post age uses the platform’s publication time. First found shows when Lead To Client first recorded a job. Live searches use no scoring credits.</p>
      <div className="research-submit">
        <button disabled={!selected.length || pending} type="submit">{pending ? 'Checking platforms…' : 'Search jobs'}</button>
        {pending && <RunningTimer />}
      </div>
      {!selected.length && <p role="status">Choose at least one platform.</p>}
    </form>
    {state.error && <p role="alert">{state.error}</p>}
    {snapshot && !result && !pending && <p role="status">Your search settings changed. Select <strong>Search jobs</strong> to check the new selection.</p>}
    {result && <section aria-labelledby="research-results">
      <h2 id="research-results" aria-live="polite">{checked ? <>{jobs.length} {jobs.length === 1 ? 'hiring request' : 'hiring requests'}{possible.length > 0 && <> · {possible.length} possible {possible.length === 1 ? 'lead' : 'leads'}</>}</> : 'No search results available'}{result.query && <> for “{result.query}”</>}</h2>
      <p>{researchWindows[result.minutes]} · Checked <time dateTime={result.checkedAt}>{timestamp.format(new Date(result.checkedAt))} UTC</time>
        {result.durationMs != null && <> · Search runtime <Runtime ms={result.durationMs} /></>}</p>
      {canWatch && <label className="research-watch"><input type="checkbox" checked={watch} onChange={e => setWatch(e.target.checked)} />Check again every minute while this tab is visible</label>}
      <details className="research-coverage" open={!jobs.length && !possible.length}>
        <summary>Platform coverage · {reviewed} {reviewed === 1 ? 'fresh post' : 'fresh posts'} checked</summary>
        <ul className="research-sources" aria-label="Platform coverage">
        {result.sources.map(source => <li key={source.source}><strong>{researchSourceLabels[source.source]}</strong> · {source.indexed ? 'Search index' : 'API or feed'} · {source.status === 'checked' ? source.reviewed + ' checked, ' + source.requests + (source.requests === 1 ? ' request' : ' requests') : messages[source.status]}
          {source.durationMs != null && <> · <Runtime ms={source.durationMs} /></>}
          {source.partial && <> · Partial coverage</>}
          {!!source.checkedFeeds?.length && <> · Checked {source.checkedFeeds.join(', ')}</>}
          {!!source.unavailableFeeds?.length && <> · Unavailable: {source.unavailableFeeds.join(', ')}</>}
          {source.lastCheckedAt && <small className="research-coverage-note">Hiring feed last checked <time dateTime={source.lastCheckedAt}>{timestamp.format(new Date(source.lastCheckedAt))} UTC</time></small>}
          {researchSourceNotes[source.source] && <small className="research-coverage-note">{researchSourceNotes[source.source]}</small>}
          {(source.source === 'reddit' || source.source === 'shopify') && (source.status === 'access' || source.status === 'unconfigured') &&
            <small className="research-coverage-note"><SourceSearchLinks source={source.source} query={result.query} /></small>}
        </li>)}
        </ul>
      </details>
      {!jobs.length && !possible.length && <div className="panel"><p>{result.sources.every(source => source.status === 'delayed')
        ? 'This source releases listings after your selected window. Choose a longer window or another platform.'
        : !checked
        ? 'The selected platforms could not complete this search. See platform coverage for the reason.'
        : reviewed ? 'The responding platforms returned no matching hiring requests published in this window.'
        : 'The responding sources returned no candidate posts published in this window.'}</p></div>}
      {jobs.map(post => <PostCard key={post.url} post={post} checkedAt={result.checkedAt}
        tracking={state.tracking?.[post.url]} proof={state.proofs?.[post.url]} />)}
      {!!possible.length && <section aria-label="Possible commercial opportunities">
        <h3>Possible commercial opportunities</h3>
        {possible.map(post => <PostCard key={post.url} post={post} checkedAt={result.checkedAt}
          tracking={state.tracking?.[post.url]} proof={state.proofs?.[post.url]} />)}
      </section>}
      {!!discussions.length && <details className="research-discussions">
        <summary>Show general discussions ({discussions.length})</summary>
        {discussions.map(post => <PostCard key={post.url} post={post} checkedAt={result.checkedAt} />)}
      </details>}
    </section>}
  </>
}
