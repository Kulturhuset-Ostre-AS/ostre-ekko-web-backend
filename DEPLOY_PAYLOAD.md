# Deploying Payload to the cloud (GCP Cloud Run + Cloudflare frontend)

This is the **new Payload stack**, deployed entirely separately from the existing
**Craft production** (legacy Craft 3.7 on ProISP managed hosting, `api.ekko.no`).
Nothing here touches Craft.

## Architecture

```
                          ┌──────────────────────────────────────────┐
  Editors / public ─────► │  Cloud Run: ekko-payload  (Payload 3)     │
   admin.ekko.no    │    - Next server on $PORT (8080)          │
                          │    - GraphQL at /api/graphql              │
                          │    - admin at /admin                      │
                          └───────┬───────────────────────┬──────────┘
                                  │ Cloud SQL socket       │ GCS (storage-gcs)
                                  ▼                        ▼
                   Cloud SQL Postgres 16          GCS bucket
                   ekko-payload-pg                ekko-payload-media-XXXX
                   (db "payload")                 (uploaded media)

  Cloudflare Pages: ostre-ekko-web-frontend
    GRAPHQL_API_URL ──► https://admin.ekko.no/api/graphql
```

## Isolation from Craft production (the safety story)

Craft production is legacy Craft 3.7 on ProISP and is not managed from this
repo, so there is no shared infrastructure to collide with. (An earlier Craft 5
deployment on GCP — `terraform/`, VM `ekko-craft-vm` + cloudflared, Cloud SQL
MySQL — was never used in production and has been removed; see git history.)

| Concern | Payload |
|---|---|
| Terraform dir | `terraform-payload/` |
| Terraform state prefix | `terraform/ekko-payload` |
| Resource name prefix | `ekko-payload-*` |
| Database | Cloud SQL **Postgres** `ekko-payload-pg` |
| Compute | Cloud Run `ekko-payload` |
| Media | `ekko-payload-media-*` |
| CI workflows | `payload-terraform.yml`, `payload-build-image.yml` |

Cloud Run reaches Postgres over the Cloud SQL Auth Proxy socket, which needs no
VPC peering.

## First-time bring-up

Prereqs (already exist for the Craft module — reused): GitHub repo secrets
`GCP_WIF_PROVIDER`, `GCP_WIF_SERVICE_ACCOUNT`, `TF_STATE_BUCKET`; repo var
`GCP_PROJECT_ID`. The WIF service account additionally needs, for the Payload
build/deploy: `roles/run.admin`, `roles/artifactregistry.writer`,
`roles/cloudbuild.builds.editor`, `roles/iam.serviceAccountUser`,
`roles/storage.admin`. Set repo var `PAYLOAD_PUBLIC_SERVER_URL`
(`https://admin.ekko.no`) and `PAYLOAD_CORS` (the frontend origins).

1. **Provision infra** (creates AR repo, Postgres, bucket, secrets, Cloud Run with
   a placeholder image):
   - Actions → **payload-terraform** → `plan` → review → run again with `apply`.
   - Or locally:
     ```
     cd terraform-payload
     terraform init -backend-config="bucket=$TF_STATE_BUCKET" \
                    -backend-config="prefix=terraform/ekko-payload"
     terraform plan -var project_id=$GCP_PROJECT_ID
     ```
2. **Build + push the image**:
   - Actions → **payload-build-image** (runs `deploy/payload/cloudbuild.yaml`).
   - Note the pushed ref, e.g. `europe-north1-docker.pkg.dev/<proj>/ekko-payload/payload:<sha>`.
3. **Deploy the image**: set repo var `PAYLOAD_IMAGE` to that ref (or pass it as the
   `payload_image` input) and run **payload-terraform** → `apply`. This rolls the
   Cloud Run service to the real image.
4. **Import data**: run the migration toolkit (`migration/MIGRATION.md`) against the
   cloud Payload URL instead of `localhost:3000` (set `PAYLOAD_URL`).
5. **DNS / domain**: map `admin.ekko.no` to the Cloud Run service (Cloud Run
   custom domain, or a Cloudflare CNAME/tunnel). Then update `PAYLOAD_PUBLIC_SERVER_URL`
   and re-apply.
6. **Point the frontend**: in Cloudflare Pages (project `ostre-ekko-web-frontend`),
   set `GRAPHQL_API_URL=https://admin.ekko.no/api/graphql`. No code change —
   the endpoint is fully env-driven (see the frontend's `.dev.vars.example`).

## Subsequent image rollouts

Build (step 2) → set `PAYLOAD_IMAGE` → `payload-terraform apply`. Or, for an
image-only rollout without Terraform, `deploy/payload/deploy-cloud-run.sh`.

## Notes / decisions

- **Media must be GCS** — Cloud Run's disk is ephemeral. The `@payloadcms/storage-gcs`
  plugin activates whenever `GCS_BUCKET` is set (Terraform sets it). Locally
  `GCS_BUCKET` is unset, so the docker test env keeps using on-disk uploads — the
  test env is unchanged.
- **`DATABASE_URI`** embeds the DB password (Cloud Run can't template a secret into a
  composite connection string). The password is also in Secret Manager. Acceptable
  for this app; revisit if policy forbids secrets in the revision spec.
- **Cold starts**: `cloud_run_min_instances` defaults to `0` (cheapest). Set it to `1`
  to keep the admin warm at a small always-on cost.
- **CPU allocation** (12 December 2026): CPU is only allocated during requests
  (`cpu_idle = true`), with one warm instance kept. Before this it was always
  allocated, by default rather than by choice. Code that runs after the response
  is sent can stall, so await emails, logs and the like before responding.
- **Public invoker**: the Cloud Run URL is world-reachable (`allUsers` run.invoker);
  Payload enforces its own auth on `/admin`.

## Backup (changed by hand, 5 November 2026)

Done with `gcloud` in `ekko-payload`, not Terraform, on `ekko-payload-pg`:

- On-demand backup taken first (ID `1793888408235`).
- Point-in-time recovery is on, with 7 days of logs.

On 6 November 2026, also by hand with `gcloud`:

- Google's own deletion protection (`deletionProtectionEnabled`) on `ekko-payload-pg`. The instance can't be deleted in the console or with `gcloud` until it is turned off. `sql_deletion_protection` in Terraform only stops Terraform.
- Versioning on the media bucket `ekko-payload-media-040d956a`. An overwritten or deleted file stays as an earlier version.

All three settings (point-in-time recovery, deletion protection, versioning) are now in `terraform-payload/main.tf` too, and `terraform plan` on the instance and the bucket shows no changes.

Still open:

- Keeping backups if the instance is deleted (`retainBackupsOnDelete`).
- A second copy to Backblaze B2. Sindre says the customer has approved it.

`gcloud` with this account needs `CLOUDSDK_CONFIG=~/.config/gcloud-ekko` on Sindre's Mac, because the default configuration's login asks for a password.
