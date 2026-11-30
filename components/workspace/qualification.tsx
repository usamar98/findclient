import { qualificationLabels, qualificationMaxima, type LeadQualification } from '@/lib/lead-qualification-schema'
import './qualification.css'

const signalNames = {
  intent: 'Intent to hire',
  service: 'Service match',
  freshness: 'Freshness',
  budget: 'Budget or payment',
  business: 'Business context',
  application: 'Application method',
} as const

export function Qualification({ value }: { value: LeadQualification }) {
  return <details className="lead-qualification">
    <summary>{value.category} · {qualificationLabels[value.category]} · {value.score}/100</summary>
    <dl>{(Object.keys(signalNames) as (keyof typeof signalNames)[]).map(key =>
      <div key={key}><dt>{signalNames[key]}</dt><dd>{value.signals[key]}/{qualificationMaxima[key]}</dd></div>)}</dl>
  </details>
}
