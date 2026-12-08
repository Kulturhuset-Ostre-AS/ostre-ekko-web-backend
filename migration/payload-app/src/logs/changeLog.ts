import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionConfig,
  GlobalAfterChangeHook,
  PayloadRequest,
  Plugin,
} from 'payload'
import { isStaff, staffUser } from './staff'

/**
 * Endringslogg (Admin → Endringslogg): hvem i redaksjonen som opprettet, endret,
 * lagret utkast av, publiserte, avpubliserte eller slettet hva, og når.
 *
 * - Bare endringer gjort av noen som er logget inn i admin. Det nettsiden selv lager
 *   (kjøp, ordre, billetter, kundekontoer) og skript med API-nøkkel (Craft-synken)
 *   logges ikke; det ville druknet det redaksjonen faktisk gjør.
 * - Autolagring (mens man skriver i et utkast) logges ikke; «Lagre utkast» gjør det.
 * - Oppføringene kan ikke endres eller slettes fra admin, og bare redaksjonen
 *   (ikke API-nøkler) kan lese dem.
 */

export const CHANGE_LOG = 'change-log'

// Payloads egne samlinger og loggene selv.
const NOT_LOGGED = new Set([
  'payload-preferences',
  'payload-locked-documents',
  'payload-migrations',
  'payload-kv',
  'payload-jobs',
  'payload-folders',
  CHANGE_LOG,
  'sign-in-log',
])

// Norske navn der samlingen selv ikke har det.
const NAMES: Record<string, string> = {
  events: 'Arrangement',
  news: 'Nyhet',
  arena: 'Arena',
  artists: 'Artist',
  performance: 'Opptreden',
  locations: 'Sted',
  organizers: 'Arrangør',
  tags: 'Stikkord',
  media: 'Media',
  navigationNodes: 'Menypunkt',
  users: 'Bruker',
  orders: 'Ordre',
  members: 'Medlem',
  customers: 'Kundekonto',
  tickets: 'Billett',
  homepage: 'Forside',
  oestre: 'Østre',
  ekko_festival_info: 'EKKO festivalinfo',
  about: 'Om',
  legal: 'Juridisk',
  archive: 'Arkiv',
  globalInfo: 'Felles info (bunntekst og kontakt)',
  'membership-config': 'Medlemskap – oppsett',
}

const ACTIONS = [
  { value: 'create', label: 'Opprettet' },
  { value: 'update', label: 'Endret' },
  { value: 'draft', label: 'Lagret utkast' },
  { value: 'publish', label: 'Publisert' },
  { value: 'unpublish', label: 'Avpublisert' },
  { value: 'delete', label: 'Slettet' },
] as const
type Action = (typeof ACTIONS)[number]['value']

const nameOf = (slug: string, label: unknown) =>
  NAMES[slug] ?? (typeof label === 'string' ? label : (label as { singular?: unknown })?.singular?.toString?.() ?? slug)

// Samlingens tittelfelt (useAsTitle), ellers de vanlige.
const titleOf = (doc: any, field?: string) =>
  String((field && doc?.[field]) || doc?.title || doc?.name || doc?.filename || doc?.email || doc?.id || '').slice(0, 300)

// ?draft=true og ?autosave=true på admins lagre-forespørsler.
const flag = (req: PayloadRequest, name: string) => {
  const value = req.searchParams?.get(name) ?? (req.query as Record<string, unknown> | undefined)?.[name]
  return value === true || value === 'true'
}

function actionFor(drafts: boolean, operation: 'create' | 'update', doc: any, previousDoc: any, req: PayloadRequest): Action | null {
  if (!drafts) return operation
  if (flag(req, 'autosave')) return null
  if (flag(req, 'draft')) return 'draft'
  if (doc?._status === 'published') return 'publish'
  if (previousDoc?._status === 'published') return 'unpublish'
  return operation
}

async function log(
  req: PayloadRequest,
  entry: { action: Action; collection: string; collectionLabel: string; docId?: string | null; title: string },
) {
  const user = staffUser(req)
  if (!user) return
  try {
    // Med req: i samme transaksjon som endringen, så loggen og endringen står og faller sammen.
    await req.payload.create({
      collection: CHANGE_LOG as any,
      overrideAccess: true,
      req,
      data: { ...entry, user: user.id, userEmail: user.email ?? null, locale: req.locale || null } as any,
    })
  } catch (e) {
    req.payload.logger.warn(`Endringsloggen kunne ikke skrives: ${(e as Error).message}`)
  }
}

export const ChangeLog: CollectionConfig = {
  slug: CHANGE_LOG,
  labels: { singular: 'Endring', plural: 'Endringslogg' },
  admin: {
    group: 'Admin',
    useAsTitle: 'title',
    defaultColumns: ['createdAt', 'userEmail', 'action', 'collectionLabel', 'title', 'locale'],
    description:
      'Hvem som har opprettet, endret, publisert, avpublisert eller slettet hva, og når. Autolagring og det nettsiden selv lager (kjøp, billetter) er ikke med. Kan ikke endres eller slettes.',
    hidden: ({ user }) => !user || (user as { collection?: string }).collection !== 'users',
  },
  defaultSort: '-createdAt',
  access: { read: isStaff, create: () => false, update: () => false, delete: () => false },
  timestamps: true,
  fields: [
    { name: 'openLink', type: 'ui', admin: { components: { Field: '/components/logs/ChangeLogLinks#ChangeLogOpenLink' } } },
    { name: 'action', type: 'select', label: 'Handling', options: [...ACTIONS], required: true, index: true },
    // Tittelen lenker til det som ble endret (components/logs/ChangeLogLinks.tsx).
    { name: 'title', type: 'text', label: 'Tittel', admin: { components: { Cell: '/components/logs/ChangeLogLinks#ChangeLogTitleCell' } } },
    { name: 'collectionLabel', type: 'text', label: 'Type' },
    { name: 'collection', type: 'text', label: 'Samling', index: true, admin: { hidden: true } },
    { name: 'docId', type: 'text', label: 'Dokument-id', index: true, admin: { hidden: true } },
    { name: 'locale', type: 'text', label: 'Språk' },
    { name: 'user', type: 'relationship', relationTo: 'users', maxDepth: 0, label: 'Bruker', index: true },
    // Beholdes om kontoen slettes.
    { name: 'userEmail', type: 'text', label: 'E-post' },
  ],
}

/** Legger loggkrokene på alle samlinger og globaler, og legger til selve loggen. Sist blant pluginene. */
export const changeLog: Plugin = (config) => {
  const collections = (config.collections || []).map((c): CollectionConfig => {
    if (NOT_LOGGED.has(c.slug)) return c
    const drafts = Boolean(c.versions && typeof c.versions === 'object' && c.versions.drafts)
    const collectionLabel = nameOf(c.slug, c.labels?.singular)
    const afterChange: CollectionAfterChangeHook = async ({ doc, previousDoc, operation, req }) => {
      const action = actionFor(drafts, operation, doc, previousDoc, req)
      if (action) await log(req, { action, collection: c.slug, collectionLabel, docId: String(doc.id), title: titleOf(doc, c.admin?.useAsTitle) })
      return doc
    }
    const afterDelete: CollectionAfterDeleteHook = async ({ doc, req }) => {
      await log(req, { action: 'delete', collection: c.slug, collectionLabel, docId: String(doc.id), title: titleOf(doc, c.admin?.useAsTitle) })
      return doc
    }
    return {
      ...c,
      hooks: {
        ...c.hooks,
        afterChange: [...(c.hooks?.afterChange || []), afterChange],
        afterDelete: [...(c.hooks?.afterDelete || []), afterDelete],
      },
    }
  })

  const globals = (config.globals || []).map((g) => {
    const label = nameOf(g.slug, g.label)
    const afterChange: GlobalAfterChangeHook = async ({ doc, req }) => {
      await log(req, { action: 'update', collection: g.slug, collectionLabel: g.slug === 'membership-config' ? 'Oppsett' : 'Fast side', title: label })
      return doc
    }
    return { ...g, hooks: { ...g.hooks, afterChange: [...(g.hooks?.afterChange || []), afterChange] } }
  })

  return { ...config, collections: [...collections, ChangeLog], globals }
}
