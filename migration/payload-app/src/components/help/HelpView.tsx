/**
 * Brukerveiledningen inne i admin (/admin/hjelp). Teksten ligger i src/help/guide.tsx.
 * Bare for innloggede: en egen side i Payload er ellers åpen for alle.
 */
import React from 'react'
import type { AdminViewServerProps } from 'payload'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { Gutter } from '@payloadcms/ui'
import { redirect } from 'next/navigation'
import { CHAPTERS, GUIDE_TITLE } from '../../help/guide'
import { HelpBack } from './HelpBack'

export default function HelpView({ initPageResult, params, searchParams }: AdminViewServerProps) {
  const { req, permissions, visibleEntities, locale } = initPageResult
  const admin = req.payload.config.routes.admin
  if (!req.user || req.user.collection !== 'users') redirect(`${admin}/login`)
  return (
    <DefaultTemplate
      i18n={req.i18n}
      locale={locale}
      params={params}
      payload={req.payload}
      permissions={permissions}
      req={req}
      searchParams={searchParams}
      user={req.user ?? undefined}
      visibleEntities={visibleEntities}
    >
      <Gutter>
        <div className="ekko-guide">
          <div className="ekko-guide__bar">
            <HelpBack admin={admin} />
            <a href="#innhold">Innhold</a>
          </div>
          <h1 id="innhold">{GUIDE_TITLE}</h1>
          <nav aria-label="Innhold" className="ekko-guide__toc">
            <ol>
              {CHAPTERS.map((c) => (
                <li key={c.id}>
                  <a href={`#${c.id}`}>{c.title}</a>
                </li>
              ))}
            </ol>
          </nav>
          {CHAPTERS.map((c) => (
            <section aria-labelledby={c.id} key={c.id}>
              <h2 id={c.id}>{c.title}</h2>
              {c.body}
            </section>
          ))}
        </div>
      </Gutter>
    </DefaultTemplate>
  )
}
