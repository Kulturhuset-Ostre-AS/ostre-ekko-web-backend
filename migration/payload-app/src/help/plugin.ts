import type { CollectionConfig, GlobalConfig, Plugin } from 'payload'
import { HELP_FOR } from './guide'

const LIST = '/components/help/HelpLinks#ChapterLink'
const BUTTON = '/components/help/HelpLinks#ChapterButton'

/**
 * Hjelpelenker på hvert skjermbilde: over listen i hver samling, og som knapp i linjen
 * øverst i hvert dokument og hver global (den blir stående når man ruller i skjemaet).
 * Begge fører til kapittelet i brukerveiledningen som hører til (HELP_FOR i guide.tsx).
 * Kjøres etter pluginene som legger til samlinger (endringsloggen).
 */
export const helpLinks: Plugin = (config) => ({
  ...config,
  collections: (config.collections || []).map((c): CollectionConfig => {
    const help = HELP_FOR[c.slug]
    if (!help) return c
    const components = c.admin?.components
    return {
      ...c,
      admin: {
        ...c.admin,
        components: {
          ...components,
          beforeListTable: [...(components?.beforeListTable || []), { path: LIST, serverProps: help }],
          edit: {
            ...components?.edit,
            beforeDocumentControls: [{ path: BUTTON, serverProps: help }, ...(components?.edit?.beforeDocumentControls || [])],
          },
        },
      },
    }
  }),
  globals: (config.globals || []).map((g): GlobalConfig => {
    const help = HELP_FOR[g.slug]
    if (!help) return g
    const components = g.admin?.components
    return {
      ...g,
      admin: {
        ...g.admin,
        components: {
          ...components,
          elements: {
            ...components?.elements,
            beforeDocumentControls: [{ path: BUTTON, serverProps: help }, ...(components?.elements?.beforeDocumentControls || [])],
          },
        },
      },
    }
  }),
})
