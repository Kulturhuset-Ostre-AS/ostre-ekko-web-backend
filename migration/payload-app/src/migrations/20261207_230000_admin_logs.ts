import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Endringslogg og innloggingslogg for redaksjonen (src/logs/), og «Sist innlogget» på
 * users. Utledet fra skjemaet Payload selv lager i dev (push) for de nye samlingene og
 * feltet. IF NOT EXISTS / DO-blokker gjør den trygg å kjøre om.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  DO $$ BEGIN
    CREATE TYPE "public"."enum_change_log_action" AS ENUM('create', 'update', 'draft', 'publish', 'unpublish', 'delete');
  EXCEPTION WHEN duplicate_object THEN null; END $$;
  DO $$ BEGIN
    CREATE TYPE "public"."enum_sign_in_log_method" AS ENUM('passkey', 'app', 'backup', 'email', 'password', 'account');
  EXCEPTION WHEN duplicate_object THEN null; END $$;
  DO $$ BEGIN
    CREATE TYPE "public"."enum_sign_in_log_result" AS ENUM('ok', 'wrongPassword', 'locked', 'wrongCode', 'codeLocked', 'passkeyAdded', 'passkeyRemoved', 'appAdded', 'appRemoved', 'backupCodes');
  EXCEPTION WHEN duplicate_object THEN null; END $$;

  CREATE TABLE IF NOT EXISTS "change_log" (
    "id" serial PRIMARY KEY NOT NULL,
    "action" "enum_change_log_action" NOT NULL,
    "title" varchar,
    "collection_label" varchar,
    "collection" varchar,
    "doc_id" varchar,
    "locale" varchar,
    "user_id" integer,
    "user_email" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE IF NOT EXISTS "sign_in_log" (
    "id" serial PRIMARY KEY NOT NULL,
    "user_id" integer,
    "user_email" varchar,
    "method" "enum_sign_in_log_method" NOT NULL,
    "result" "enum_sign_in_log_result" NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_sign_in" timestamp(3) with time zone;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "change_log_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "sign_in_log_id" integer;

  DO $$ BEGIN
    ALTER TABLE "change_log" ADD CONSTRAINT "change_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN null; END $$;
  DO $$ BEGIN
    ALTER TABLE "sign_in_log" ADD CONSTRAINT "sign_in_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN null; END $$;
  DO $$ BEGIN
    ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_change_log_fk" FOREIGN KEY ("change_log_id") REFERENCES "public"."change_log"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN null; END $$;
  DO $$ BEGIN
    ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_sign_in_log_fk" FOREIGN KEY ("sign_in_log_id") REFERENCES "public"."sign_in_log"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN null; END $$;

  CREATE INDEX IF NOT EXISTS "change_log_action_idx" ON "change_log" USING btree ("action");
  CREATE INDEX IF NOT EXISTS "change_log_collection_idx" ON "change_log" USING btree ("collection");
  CREATE INDEX IF NOT EXISTS "change_log_doc_id_idx" ON "change_log" USING btree ("doc_id");
  CREATE INDEX IF NOT EXISTS "change_log_user_idx" ON "change_log" USING btree ("user_id");
  CREATE INDEX IF NOT EXISTS "change_log_updated_at_idx" ON "change_log" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "change_log_created_at_idx" ON "change_log" USING btree ("created_at");
  CREATE INDEX IF NOT EXISTS "sign_in_log_user_idx" ON "sign_in_log" USING btree ("user_id");
  CREATE INDEX IF NOT EXISTS "sign_in_log_result_idx" ON "sign_in_log" USING btree ("result");
  CREATE INDEX IF NOT EXISTS "sign_in_log_updated_at_idx" ON "sign_in_log" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "sign_in_log_created_at_idx" ON "sign_in_log" USING btree ("created_at");
  CREATE INDEX IF NOT EXISTS "users_last_sign_in_idx" ON "users" USING btree ("last_sign_in");
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_change_log_id_idx" ON "payload_locked_documents_rels" USING btree ("change_log_id");
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_sign_in_log_id_idx" ON "payload_locked_documents_rels" USING btree ("sign_in_log_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_change_log_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_sign_in_log_fk";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_change_log_id_idx";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_sign_in_log_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "change_log_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "sign_in_log_id";
  DROP INDEX IF EXISTS "users_last_sign_in_idx";
  ALTER TABLE "users" DROP COLUMN IF EXISTS "last_sign_in";
  DROP TABLE IF EXISTS "change_log" CASCADE;
  DROP TABLE IF EXISTS "sign_in_log" CASCADE;
  DROP TYPE IF EXISTS "public"."enum_change_log_action";
  DROP TYPE IF EXISTS "public"."enum_sign_in_log_method";
  DROP TYPE IF EXISTS "public"."enum_sign_in_log_result";
  `)
}
