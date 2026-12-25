import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Publiserings- og utløpsdato på alle samlinger med utkast (fields/common.ts).
 * Nyheter hadde publiseringsdato fra før. Tomme datoer begrenser ingenting, så
 * det som er synlig før migreringen, er synlig etterpå.
 */

const COLS: [table: string, column: string][] = ['events', 'arena', 'artists', 'performance', 'news'].flatMap((t) => [
  ...(t === 'news' ? [] : ([[t, 'post_date'], [`_${t}_v`, 'version_post_date']] as [string, string][])),
  [t, 'expiry_date'] as [string, string],
  [`_${t}_v`, 'version_expiry_date'] as [string, string],
])

export async function up({ db }: MigrateUpArgs): Promise<void> {
  for (const [table, column] of COLS) {
    await db.execute(sql.raw(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${column}" timestamp(3) with time zone;`))
  }
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  for (const [table, column] of COLS) {
    await db.execute(sql.raw(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "${column}";`))
  }
}
