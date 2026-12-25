import type { Field } from 'payload'

// Every migrated doc keeps the originating Craft element id so relationships can be
// resolved during import and so the frontend can map legacy URLs if needed.
export const craftId: Field = {
  name: 'craftId',
  type: 'number',
  index: true,
  admin: { readOnly: true, position: 'sidebar', description: 'Original Craft element id' },
}

export const slugField: Field = {
  name: 'slug',
  type: 'text',
  index: true,
  required: true,
  admin: { position: 'sidebar' },
}

// Structure sections (artists, performance) carry tree order + parent link.
export const structureFields: Field[] = [
  { name: 'order', type: 'number', admin: { position: 'sidebar', readOnly: true } },
  {
    name: 'parent',
    type: 'relationship',
    relationTo: 'performance',
    admin: { position: 'sidebar' },
  },
]

// Craft's post/expiry dates, on every collection with drafts. Enforced for public
// reads by publicNow() in versioned.ts.
export const publishingDates: Field[] = [
  {
    name: 'postDate',
    type: 'date',
    label: 'Publiseringsdato',
    admin: {
      position: 'sidebar',
      date: { pickerAppearance: 'dayAndTime' },
      description: 'Vises på nettsiden først fra dette tidspunktet, når den er publisert. Tomt = med en gang.',
    },
  },
  {
    name: 'expiryDate',
    type: 'date',
    label: 'Utløpsdato',
    admin: {
      position: 'sidebar',
      date: { pickerAppearance: 'dayAndTime' },
      description: 'Skjules fra nettsiden fra dette tidspunktet. Tomt = aldri.',
    },
  },
]
