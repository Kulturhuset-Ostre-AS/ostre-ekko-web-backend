/**
 * Lenker til brukerveiledningen (/admin/hjelp, src/help/guide.tsx):
 * - «Brukerveiledning» nederst i menyen, som er der på alle sider
 * - en linje øverst på forsiden i admin
 * - over listen i hver samling, og som knapp øverst i hvert dokument, til kapittelet
 *   som hører til (src/help/plugin.ts legger dem på)
 */
import React from 'react'

type AdminProps = { payload?: { config: { routes: { admin: string } } } }
type ChapterProps = AdminProps & { anchor: string; label: string }

const adminRoute = (props: AdminProps) => props.payload?.config.routes.admin ?? '/admin'
const guideHref = (props: AdminProps, anchor?: string) => `${adminRoute(props)}/hjelp${anchor ? `#${anchor}` : ''}`

export function HelpIcon() {
  return (
    <span aria-hidden="true" className="ekko-help-icon">
      ?
    </span>
  )
}

/** Nederst i menyen. */
export function NavHelpLink(props: AdminProps) {
  return (
    <a className="ekko-help-nav" href={guideHref(props)}>
      <HelpIcon />
      Brukerveiledning
    </a>
  )
}

/** Øverst på forsiden i admin. */
export function DashboardHelp(props: AdminProps) {
  return (
    <p className="ekko-help-line">
      <HelpIcon />
      Lurer du på hvordan noe virker? <a href={guideHref(props)}>Åpne brukerveiledningen</a>
    </p>
  )
}

/** Over listen i en samling. */
export function ChapterLink(props: ChapterProps) {
  return (
    <p className="ekko-help-line">
      <HelpIcon />
      <a href={guideHref(props, props.anchor)}>{props.label}</a>
    </p>
  )
}

/** I linjen med knapper øverst i et dokument, som blir stående når skjemaet rulles. */
export function ChapterButton(props: ChapterProps) {
  return (
    <a aria-label={props.label} className="ekko-help-button" href={guideHref(props, props.anchor)} title={props.label}>
      <HelpIcon />
      <span className="ekko-help-button__text">Hjelp</span>
    </a>
  )
}
