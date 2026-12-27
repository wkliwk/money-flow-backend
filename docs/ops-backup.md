# Backup hardening status (ref #198)

Companion to `BACKUP.md`. Records what the repository defines and what is not verifiable from the repo.

## What exists in the repo
- `.github/workflows/daily-backup.yml`: daily `mongodump --gzip` of the production database, uploaded to an S3-compatible bucket (Cloudflare R2) via AWS CLI, old objects deleted after `BACKUP_RETENTION_DAYS` (30).
- Optional client-side encryption with [age](https://github.com/FiloSottile/age): if the repository secret `BACKUP_AGE_RECIPIENT` (an age public key, `age1...`) is set, the dump is encrypted before upload and stored as `*.age`. If it is not set the workflow emits a warning and uploads the unencrypted dump (unchanged legacy behaviour, so backups do not break before the key exists).

## Restore of an encrypted backup
```bash
age -d -i <private-key-file> -o restore.gz money-flow-backup-<timestamp>.gz.age
mongorestore --uri="<MONGODB_URI>" --gzip --archive=restore.gz
```
The private key must be stored offline / in a password manager, never in GitHub.

## UNVERIFIED (not checkable from the repo)
- Whether `BACKUP_AGE_RECIPIENT` is currently set (so whether existing objects are encrypted): UNVERIFIED.
- Bucket-side settings (server-side encryption, lifecycle rule, public access): UNVERIFIED.
- Scope of the R2 token (write-only vs read/write/delete): UNVERIFIED. The retention step needs list + delete, so a write-only token would require moving retention to a bucket lifecycle rule.
- A test restore of an encrypted backup has NOT been performed.
- Retention of 30 days vs account-deletion promises: needs a product/privacy decision.

## Needs Ricky
1. Generate an age key pair, store the private key offline, add the public key as the `BACKUP_AGE_RECIPIENT` Actions secret.
2. Run the workflow manually once and perform a test restore with the private key.
3. Review R2 token scope and set a bucket lifecycle rule.
