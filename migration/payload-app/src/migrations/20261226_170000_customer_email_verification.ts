import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/** Stadfestet e-post og grenser for engangskoder på customers (commerce/auth-otp.ts). */

const COLS: [name: string, type: string][] = [
  ['verified_email', 'varchar'],
  ['otp_sent_at', 'timestamp(3) with time zone'],
  ['otp_day_start', 'timestamp(3) with time zone'],
  ['otp_codes_sent', 'numeric'],
]

export async function up({ db }: MigrateUpArgs): Promise<void> {
  for (const [name, type] of COLS) {
    await db.execute(sql.raw(`ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "${name}" ${type};`))
  }
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  for (const [name] of COLS) {
    await db.execute(sql.raw(`ALTER TABLE "customers" DROP COLUMN IF EXISTS "${name}";`))
  }
}
