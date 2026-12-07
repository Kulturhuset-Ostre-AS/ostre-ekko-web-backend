'use client'
/**
 * «Tilbake» øverst i brukerveiledningen: til siden i admin veiledningen ble åpnet fra
 * (nettleserens referrer), husket for fanen så den overlever at man hopper mellom
 * kapitlene eller laster siden på nytt. Ellers til forsiden i admin.
 */
import React, { useEffect, useState } from 'react'

const KEY = 'ekko-help-from'

export function HelpBack({ admin }: { admin: string }) {
  const [href, setHref] = useState(admin)
  useEffect(() => {
    try {
      const from = document.referrer ? new URL(document.referrer) : null
      if (from && from.origin === window.location.origin && from.pathname.startsWith(admin) && !from.pathname.startsWith(`${admin}/hjelp`)) {
        sessionStorage.setItem(KEY, from.pathname + from.search)
      }
      const kept = sessionStorage.getItem(KEY)
      if (kept?.startsWith(admin)) setHref(kept)
    } catch {
      // ingen referrer eller lagring: forsiden i admin
    }
  }, [admin])
  return (
    <a className="ekko-guide__back" href={href}>
      <span aria-hidden="true">←</span> Tilbake til admin
    </a>
  )
}
