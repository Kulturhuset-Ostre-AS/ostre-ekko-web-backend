'use client'
/**
 * Lenker fra endringsloggen (src/logs/changeLog.ts) til det som ble endret: dokumentet,
 * eller siden for en global. Noe som er slettet, har ingen side og står som ren tekst.
 */
import React from 'react'
import type { DefaultCellComponentProps } from 'payload'
import { useConfig, useFormFields } from '@payloadcms/ui'

type Target = { collection?: string | null; docId?: string | null; action?: string | null; locale?: string | null }

function useHref({ collection, docId, action, locale }: Target) {
  const { config } = useConfig()
  const admin = config.routes.admin
  if (action === 'delete' || !collection) return null
  const lang = locale ? `?locale=${encodeURIComponent(locale)}` : ''
  if (config.globals.some((g) => g.slug === collection)) return `${admin}/globals/${collection}${lang}`
  if (!config.collections.some((c) => c.slug === collection) || !docId) return null
  return `${admin}/collections/${collection}/${encodeURIComponent(docId)}${lang}`
}

/** «Tittel» i listen: tittelen som lenke til dokumentet. */
export function ChangeLogTitleCell({ cellData, rowData }: DefaultCellComponentProps) {
  const href = useHref(rowData as Target)
  const title = String(cellData ?? '')
  // Stopp klikket, så raden ikke åpner selve loggoppføringen i stedet.
  return href ? <a href={href} onClick={(e) => e.stopPropagation()}>{title}</a> : <span>{title}</span>
}

/** Inne i en oppføring: knapp til det som ble endret. */
export function ChangeLogOpenLink() {
  const target = useFormFields(([fields]) => ({
    collection: fields.collection?.value as string | undefined,
    docId: fields.docId?.value as string | undefined,
    action: fields.action?.value as string | undefined,
    locale: fields.locale?.value as string | undefined,
  }))
  const href = useHref(target)
  if (!href) return null
  return (
    <p style={{ marginBottom: 'var(--base)' }}>
      <a href={href} className="btn btn--style-secondary btn--size-small" style={{ margin: 0 }}>
        Åpne det som ble endret
      </a>
    </p>
  )
}
