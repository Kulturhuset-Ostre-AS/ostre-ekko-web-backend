import type { Access, CollectionConfig, Where } from 'payload'
import { isEditorRequest } from './access'

// Shared config for the five versioned content collections (Events, News,
// Arena, Artists, Performance). Mirrors the Craft workflow: Save = draft,
// Publish = live. Autosave keeps Live Preview updating near-keystroke.
export const versions: CollectionConfig['versions'] = {
  drafts: { autosave: true },
  maxPerDoc: 20,
}

/**
 * What the public may see right now, same rule as Craft's «live» status: published,
 * past its post date and not expired. An empty date sets no limit.
 *
 * Endpoints that read these collections through the local API bypass access control
 * and must add this themselves.
 */
export const publicNow = (now = new Date()): Where => ({
  and: [
    { _status: { equals: 'published' } },
    { or: [{ postDate: { exists: false } }, { postDate: { less_than_equal: now.toISOString() } }] },
    { or: [{ expiryDate: { exists: false } }, { expiryDate: { greater_than: now.toISOString() } }] },
  ],
})

// With drafts enabled this is mandatory: public reads (anonymous AND logged-in
// customers) must only see what is public now, while editors see drafts too. The
// frontend's preview loaders authenticate with the shared PREVIEW_SECRET header (the
// admin Preview/Live-Preview URLs carry it — see preview.ts) so they can render drafts.
export const readPublished: Access = ({ req }) => {
  if (isEditorRequest(req)) return true
  const secret = process.env.PREVIEW_SECRET
  if (secret && req.headers.get('x-preview-secret') === secret) return true
  return publicNow()
}
