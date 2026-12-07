import type { PayloadRequest } from 'payload'

/**
 * En person fra redaksjonen som er logget inn i admin (users-samlingen) med vanlig
 * økt. Tjenestebrukere med API-nøkkel (import@ekko.no, Craft-synken) teller ikke:
 * de skal verken fylle endringsloggen eller kunne lese loggene.
 */
export function staffUser(req: PayloadRequest): { id: number | string; email?: string | null } | null {
  const user = req.user as { id: number | string; email?: string | null; collection?: string; _strategy?: string } | null
  if (!user || user.collection !== 'users' || user._strategy === 'api-key') return null
  return user
}

/** Access: bare redaksjonen (se over). */
export const isStaff = ({ req }: { req: PayloadRequest }) => staffUser(req) !== null
