import type { CollectionConfig, GlobalConfig, PayloadRequest, Plugin, SanitizedConfig } from 'payload'

/**
 * Tilgang. To slags kontoer kan være logget inn: redaksjonen (`users`) og kunder
 * (`customers`, åpen registrering). «Innlogget» betyr derfor ALDRI «redaksjonen»:
 * `Boolean(req.user)` er sant for hvem som helst som har laget en kundekonto.
 */
export const isEditorRequest = (req: PayloadRequest): boolean => req.user?.collection === 'users'

/** Access: redaksjonen, inkludert tjenestebrukere med API-nøkkel (importen). */
export const isEditor = ({ req }: { req: PayloadRequest }): boolean => isEditorRequest(req)

const COLLECTION_OPERATIONS = ['create', 'read', 'readVersions', 'update', 'delete', 'unlock'] as const
const GLOBAL_OPERATIONS = ['read', 'readVersions', 'update'] as const

/**
 * Payload slipper alle innloggede til der en samling eller global ikke sier noe
 * annet. Her blir «ikke sagt noe» til «bare redaksjonen», også for nye samlinger.
 * Må stå sist blant pluginene.
 */
export const editorsOnlyByDefault: Plugin = (config) => ({
  ...config,
  collections: (config.collections || []).map((c): CollectionConfig => {
    const access: Record<string, unknown> = { ...c.access }
    for (const op of COLLECTION_OPERATIONS) access[op] ??= isEditor
    return { ...c, access }
  }),
  globals: (config.globals || []).map((g): GlobalConfig => {
    const access: Record<string, unknown> = { ...g.access }
    for (const op of GLOBAL_OPERATIONS) access[op] ??= isEditor
    return { ...g, access }
  }),
})

/**
 * Payloads egne samlinger (låste dokumenter, innstillinger, migreringer) legges til
 * etter pluginene og har samme «alle innloggede»-regel. De er bare for admin, så
 * kunder stenges ute; for redaksjonen gjelder Payloads egen regel som før.
 */
export function restrictInternalCollections(config: SanitizedConfig): SanitizedConfig {
  for (const c of config.collections) {
    if (!c.slug.startsWith('payload-')) continue
    const access = c.access as Record<string, ((args: any) => unknown) | undefined>
    for (const op of COLLECTION_OPERATIONS) {
      const original = access[op]
      access[op] = (args) => isEditor(args) && (original ? original(args) : true)
    }
  }
  return config
}
