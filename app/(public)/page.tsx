import Link from 'next/link'
import { Suspense } from 'react'
import { absolute, buildMetadata, siteConfig } from '@/lib/seo'
import { organization } from '@/lib/brand'
import { customerStories } from '@/lib/customer-stories'
import { homeFaq } from '@/lib/marketing-faq'
import { researchSourceLabels } from '@/lib/research-catalog'
import { getHomeOpportunities } from '@/lib/home-opportunities'
import { HomeOpportunities } from '@/components/marketing/home-opportunities'
import { Offers } from '@/components/marketing/offers'
import { JsonLd, FAQ } from '@/components/marketing/seo'
import { TelegramJobCard } from '@/components/telegram-job-card'
import { telegramStartUrl } from '@/lib/telegram-entry'
import './home.css'

export const dynamic = 'force-dynamic'

export function generateMetadata() {
  return buildMetadata({ title: siteConfig.title, description: siteConfig.description, path: '/' })
}

const steps = [
  ['Select your service', 'Save the work you want to sell and the words your buyers use. Choose the communities you want to follow.'],
  ['Receive relevant leads', 'Enable alerts for explicit hiring requests. Review possible projects separately and check the buyer’s words, posting date and budget.'],
  ['Contact the buyer', 'Follow the application instructions on the original post. Edit your pitch, send it yourself and set a follow-up in your inbox.'],
]
const agencyCases = [
  { name: 'Shopify agencies', work: 'Theme development and store migrations', detail: 'Look for a merchant with a named store, a checkout problem or a launch date. Use the brief to scope the first deliverable.', slug: 'shopify-developers' },
  { name: 'Web design agencies', work: 'Redesigns and new website builds', detail: 'Spot businesses asking for a redesign, a Webflow build or a landing page. Check who owns the project and which pages need work.', slug: 'web-designers' },
  { name: 'SEO agencies', work: 'Technical SEO and organic growth', detail: 'Find teams looking for an audit, migration support or ongoing search work. Shape your proposal around the site and the problem they describe.', slug: 'seo-freelancers' },
]

async function SupportedPlatforms() {
  const { sources } = await getHomeOpportunities()
  const available = sources.filter(item => item.available)
  return <>
    {available.length ? <><p>These public sources responded during the latest opportunity check.</p>
      <ul className="cf-source-list">{available.map(({ source }) => <li key={source}>{researchSourceLabels[source]}</li>)}</ul></>
      : <p>We couldn’t confirm a responding public source on the latest check.</p>}
    <Link href="/platforms">Read the platform and freshness guide <span aria-hidden="true">↗</span></Link>
  </>
}

export default function Home() {
  return <main className="cf-home">
    <section className="cf-benefit-hero" aria-labelledby="home-title">
      <div className="cf-hero-inner">
        <h1 id="home-title">Find your next client <span>before your competitors do.</span></h1>
        <p className="cf-benefit-lede">Discover businesses actively looking for developers, designers and digital agencies.</p>
        <p className="cf-benefit-explainer">Lead To Client monitors public hiring requests, identifies relevant opportunities and sends you alerts so you can spend less time searching and more time closing deals.</p>
        <div className="cf-benefit-actions">
          <a className="cf-action-primary" href="#opportunities">Explore free leads <span aria-hidden="true">→</span></a>
          <a className="cf-action-secondary" href="#walkthrough"><span aria-hidden="true">▷</span> Watch how it works</a>
        </div>
        <p className="cf-benefit-line">Find opportunities. Qualify buyers. Send better pitches.</p>
        <p className="cf-benefit-assurance">No commission on your projects. No automated spam. You stay in control.</p>
      </div>
    </section>

    <div id="try-search">
      <HomeOpportunities />
    </div>

    <section className="cf-demo-band" id="walkthrough" aria-labelledby="demo-title">
      <div className="cf-home-section cf-demo-layout">
        <div><h2 id="demo-title">See a lead go from search to follow-up.</h2>
          <p>Watch the 45-second product walkthrough. It uses a demonstration workspace to show how to check a listing, apply on the original site and track your next step.</p></div>
        <video controls playsInline preload="none" poster="/walkthrough/preview.jpg" width="1600" height="900" aria-label="Lead To Client product walkthrough">
          <source src="/walkthrough/lead-to-client.mp4" type="video/mp4" />
          <track kind="captions" src="/walkthrough/lead-to-client.vtt" srcLang="en" label="English" default />
          <a href="/walkthrough/lead-to-client.mp4">Download the walkthrough</a>
        </video>
      </div>
    </section>

    <section className="cf-home-section cf-separated" id="how-it-works" aria-labelledby="how-title">
      <h2 id="how-title">How it works</h2>
      <ol className="cf-steps">{steps.map(([title, text]) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}</ol>
      {telegramStartUrl('jobs') && <TelegramJobCard><Link href="/app/settings#telegram-alerts">Connect your workspace</Link></TelegramJobCard>}
    </section>

    <section className="cf-home-section cf-separated cf-section-split" aria-labelledby="platform-title">
      <h2 id="platform-title">Supported platforms</h2>
      <div><Suspense fallback={<p>Checking source availability…</p>}><SupportedPlatforms /></Suspense></div>
    </section>

    <section className="cf-home-section cf-separated" aria-labelledby="use-cases-title">
      <h2 id="use-cases-title">Where agencies find their next brief</h2>
      <div className="cf-agency-cases">{agencyCases.map(item => <article key={item.slug}>
        <h3><Link href={'/find-clients/' + item.slug}>{item.name} <span aria-hidden="true">↗</span></Link></h3>
        <strong>{item.work}</strong><p>{item.detail}</p></article>)}</div>
    </section>

    <section className="cf-home-section cf-separated cf-section-split" id="customer-results" aria-labelledby="customer-title">
      <h2 id="customer-title">Customer results and case studies</h2>
      <div>{customerStories.length ? customerStories.map(story => <article className="cf-customer-story" key={story.source}>
        <h3>{story.project}</h3><p>{story.outcome}</p>
        <figure><blockquote>{story.quote}</blockquote><figcaption>{story.customer}</figcaption></figure>
        <a href={story.source}>Read the original customer story <span aria-hidden="true">↗</span></a>
      </article>) : <article className="cf-customer-story">
        <p className="cf-case-credit">Founder case study · Archived hiring request</p>
        <h3>What DevisedLabs wanted from a frontend consultant</h3>
        <p>On May 1, 2020, DevisedLabs asked for help diagnosing slow websites and writing reports for its clients. Usama’s breakdown shows how a freelancer could use a sample performance report to answer that brief.</p>
        <div className="cf-case-links">
          <a href="https://news.ycombinator.com/item?id=23044835">Original hiring request <span aria-hidden="true">↗</span></a>
          <a href="https://medium.com/@otherusama/how-to-find-fresh-freelance-leads-worth-replying-to-2c25216a6d0d">Read Usama’s case study <span aria-hidden="true">↗</span></a>
        </div>
      </article>}
        <p>Track replies, booked calls and won projects in your own workspace.</p>
        <Link href="/app/results?group=platform">View your results by platform <span aria-hidden="true">↗</span></Link>
      </div>
    </section>

    <Offers />

    <div className="cf-home-section cf-separated cf-home-faq">
      <FAQ items={homeFaq} title="Frequently asked questions" />
      <div className="cf-faq-links"><Link href="/faq">Read all questions</Link><Link href="/contact">Contact billing support</Link><Link href="/terms">Terms of service</Link></div>
    </div>

    <section className="cf-final-cta" aria-labelledby="final-title">
      <h2 id="final-title">Find your next opportunity</h2>
      <a className="cf-action-primary" href="#opportunities">Explore free leads <span aria-hidden="true">→</span></a>
    </section>
    <JsonLd data={{ '@context': 'https://schema.org', '@graph': [
      organization,
      { '@type': 'WebSite', '@id': absolute('/#website'), name: siteConfig.name, url: absolute('/'), publisher: { '@id': absolute('/#organization') }, inLanguage: 'en' },
      { '@type': 'WebPage', '@id': absolute('/#webpage'), url: absolute('/'), name: siteConfig.title, description: siteConfig.description, isPartOf: { '@id': absolute('/#website') }, mainEntity: { '@id': absolute('/#app') } },
    ] }} />
  </main>
}
