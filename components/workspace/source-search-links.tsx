export function redditSearchParams(query: string) {
  const term = query.trim().replace(/^shopify (?:developer|designer|expert)s?$/i, 'Shopify')
  return new URLSearchParams({
      q: [term, '(flair:hiring OR title:hiring OR "looking to hire" OR "looking for a freelancer")', 'NOT title:"for hire"'].filter(Boolean).join(' '),
      sort: 'new', t: 'day', type: 'posts',
  })
}

export function SourceSearchLinks({ source, query }: { source: string; query: string }) {
  if (source === 'reddit') {
    return <a href={'https://www.reddit.com/search/?' + redditSearchParams(query)} target="_blank" rel="noopener noreferrer">Search Reddit directly · past 24 hours ↗</a>
  }
  if (source !== 'shopify') return null
  return <>
    <a href="https://community.shopify.com/c/job-listings/334" target="_blank" rel="noopener noreferrer">Shopify Job Listings ↗</a>
    {' · '}<a href="https://community.shopify.com/c/ask-offer/294" target="_blank" rel="noopener noreferrer">Shopify Ask &amp; Offer ↗</a>
    {' · '}<a href="https://www.freelancer.com/jobs/shopify-site/" target="_blank" rel="noopener noreferrer">Shopify projects on Freelancer ↗</a>
  </>
}
