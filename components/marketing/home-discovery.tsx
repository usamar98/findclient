'use client'

import { useEffect, useState } from 'react'
import { paidSourceLabels, paidSources } from '@/lib/paid-sources'
import { homeSources } from './home-sources'
import { HeroGallery } from './hero-gallery'

const heroPlatforms = [
  ...homeSources,
  ...paidSources.map(id => ({ id, name: paidSourceLabels[id], mark: id === 'github' ? 'github' : '' })),
]
// The headline names the platform. The research guide supplies the full source descriptions.
const shortNames: Partial<Record<(typeof heroPlatforms)[number]['id'], string>> = {
  github: 'GitHub', mastodon: 'Mastodon', forums: 'public forums',
}

function SourceMark({ source }: { source: (typeof heroPlatforms)[number] }) {
  if (source.mark) {
    return <span aria-hidden="true" className="cf-source-mark" style={{ maskImage: `url(/brands/${source.mark}.svg)` }} />
  }
  if (source.id === 'forums') return <span aria-hidden="true" className="cf-forums-mark" />
  const initials = source.name.split(' ').slice(0, 2).map(word => word[0]).join('')
  return <span aria-hidden="true" className="cf-source-initials">{initials}</span>
}

export function DiscoveryHero() {
  const [index, setIndex] = useState(0)
  const [autoPlay, setAutoPlay] = useState(false)
  const [visible, setVisible] = useState(true)
  const playing = autoPlay && visible
  const source = heroPlatforms[index]

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const applyPreference = () => setAutoPlay(!motion.matches)
    const onVisibility = () => setVisible(!document.hidden)
    applyPreference()
    onVisibility()
    motion.addEventListener('change', applyPreference)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      motion.removeEventListener('change', applyPreference)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  useEffect(() => {
    if (!playing) return
    const clock = window.setInterval(() => setIndex(i => (i + 1) % heroPlatforms.length), 1000)
    return () => window.clearInterval(clock)
  }, [playing])

  return (
    <section className="cf-benefit-hero" aria-labelledby="home-title">
      <div className="cf-hero-stage">
        <div className="cf-hero-inner">
          <h1 id="home-title">
            <span className="cf-hero-title">Find your next client</span>{' '}
            <span className="cf-hero-benefit">before your competitors do.</span>{' '}
            <span className="cf-hero-platform-line" aria-hidden="true">Start on{' '}
              <span key={source.id} className="cf-hero-name" data-source={source.id}>{shortNames[source.id] ?? source.name}</span>.
            </span>
          </h1>
          <p className="cf-benefit-lede">Discover businesses actively looking for developers, designers and digital agencies.</p>
          <p className="cf-benefit-explainer">Lead To Client monitors public hiring requests, identifies relevant opportunities and sends you alerts so you can spend less time searching and more time closing deals.</p>
          <div className="cf-benefit-actions">
            <a className="cf-action-primary" href="#opportunities">Explore free leads <span aria-hidden="true">→</span></a>
            <a className="cf-action-secondary" href="#walkthrough"><span aria-hidden="true">▷</span> Watch how it works</a>
          </div>
          <p className="cf-benefit-line">Find opportunities. Qualify buyers. Send better pitches.</p>
          <p className="cf-benefit-assurance">No commission on your projects. No automated spam. You stay in control.</p>
          <button type="button" className="cf-motion-toggle" aria-label={autoPlay ? 'Pause hero animation' : 'Play hero animation'}
            onClick={() => setAutoPlay(running => !running)}>
            <span aria-hidden="true">{autoPlay ? 'Ⅱ' : '▶'}</span> {autoPlay ? 'Pause motion' : 'Play motion'}
          </button>
        </div>
        <HeroGallery kind="request" paused={!playing} />
        <HeroGallery kind="reply" paused={!playing} />
      </div>
    </section>
  )
}

export function SourceExamples() {
  return (
    <div className="cf-source-cards">
      {homeSources.map((source) => (
        <details className="cf-source-card" key={source.id} data-source={source.id} name="source-example">
          <summary>
            <span className="cf-source-label"><SourceMark source={source} />{source.name}</span>
            <span className="cf-source-brief">{source.title}</span>
            <span className="cf-source-foot"><span>{source.skill}</span><span className="cf-expand" aria-hidden="true" /></span>
          </summary>
          <div className="cf-example-body">
            <p>{source.detail}</p>
            <strong>Suggested reply</strong>
            <p>{source.draft}</p>
          </div>
        </details>
      ))}
    </div>
  )
}
