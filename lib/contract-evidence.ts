import { closedRequest } from './lead-intelligence'

export const unpaid = /\b(?:unpaid(?! (?:leave|time off))|pro[- ]bono|(?:commission|equity|exposure|experience)[- ]only|volunteer(?:ing)? (?:job|role|opportunity|position)|no (?:compensation|pay(?:ment)?|budget)|without (?:pay|compensation)|pay to apply|pay an? (?:application|registration) fee)\b/i
const zeroPay = /\b(?:uncompensated|unremunerated|volunteers? wanted|work for free|voluntary (?:position|role))\b|\b(?:pay|rate|salary|compensation|budget)\s*(?:is|of|:)?\s*[$£€]?\s*0\b/i
const selfPromotion = /\[for hire\]|^(?:for hire\b|.{1,75}[-|:]\s*for hire\b)|\b(?:hire me|available for hire|open to work)\b/i
const seekingWork = /\b(?:i(?:'m| am)|we(?:'re| are)) (?:looking for|seeking) (?:work|clients|(?:my next |an? )?(?:(?!(?:who|for|join|to|this|and|with)\b)[\p{L}.+#-]+ ){0,4}(?:jobs?|gigs?|positions?|roles?))\b/iu
const noOffer = /\b(?:wish (?:we|i) could hire|(?:i|we) (?:hope to hire|would hire if)|(?:not|never) (?:currently )?(?:hiring|seeking contractors)|no (?:contractors|freelancers) (?:please|accepted)|(?:role|position) (?:is )?permanent only)\b/i
export function excludedContract(text: string) {
  const words = text.replace(/[’‘]/g, "'")
  return unpaid.test(words) || zeroPay.test(words) || selfPromotion.test(words) || seekingWork.test(words) ||
    noOffer.test(words) || closedRequest(words)
}
const explicitPay = /\b(?:paid (?:freelance|contract|project|engagement|gig|position|role)|(?:hourly|daily|project) rate (?:of|from|is|based on|negotiable)|(?:share|include|submit|specify) your (?:hourly|daily|project) rate)\b/i
const payAmount = /(?:\b(?:pay|rate|salary|compensation|budget|fixed fee|earnings)\b[^.!?]{0,60}(?:[$£€₹]|\b(?:USD|EUR|GBP|CAD|AUD|INR)\s*)\s*[1-9]\d*|(?:[$£€₹]|\b(?:USD|EUR|GBP|CAD|AUD|INR)\s*)\s*[1-9][\d,.]*(?:\s*(?:[-–—]|to)\s*[$£€₹]?\s*\d[\d,.]*)?\s*(?:(?:USD|EUR|GBP|CAD|AUD|INR)\s*)?(?:\/\s*(?:per\s+)?|per\s+|an?\s+)(?:hour|hr|day|week|month|year|project|word)\b)/i
const quotedRate = /(?:[$£€₹]|\b(?:USD|EUR|GBP|CAD|AUD|INR)\s*)\s*[1-9]\d*(?:[.,]\d+)*(?:k\b)?(?:\s*(?:[-–—]|to)\s*(?:[$£€₹]|USD|EUR|GBP|CAD|AUD|INR)?\s*\d+(?:[.,]\d+)*(?:k\b)?)?(?:\s+(?:USD|EUR|GBP|CAD|AUD|INR)\b)?(?:\s*(?:\/\s*(?:per\s+)?|per\s+|an?\s+)(?:hour|hr|day|week|month|year|project|word)\b)?/i
const trailingCurrencyRate = /\b[1-9]\d*(?:[.,]\d+)*(?:\s*(?:[-–—]|to)\s*\d+(?:[.,]\d+)*)?\s+(?:USD|EUR|GBP|CAD|AUD|INR)\s*(?:\/\s*|per\s+)(?:hour|hr|day|week|month|year|project|word)\b/i

export function advertisedPay(text: string, numericPay = false): {compensation?: string} | null {
  if (unpaid.test(text)) return null
  const pay = payAmount.exec(text)
  const compensation = (pay && quotedRate.exec(text.slice(pay.index, pay.index + pay[0].length + 65))?.[0]) || trailingCurrencyRate.exec(text)?.[0]
  if (compensation) return { compensation }
  return numericPay || explicitPay.test(text) ? {} : null
}
