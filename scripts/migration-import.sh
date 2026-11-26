#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${BACKUP_AGE_IDENTITY:?Set BACKUP_AGE_IDENTITY to the mounted age identity file}"
archive=${1:?Usage: migration-import.sh /transfer/lms.tar.gz.age --into-empty}
[[ "${2:-}" == --into-empty ]] || { echo 'Import requires --into-empty.' >&2; exit 2; }
command -v age >/dev/null
command -v tar >/dev/null
temporary=$(mktemp -d)
trap 'rm -rf "$temporary"' EXIT
age --decrypt --identity "$BACKUP_AGE_IDENTITY" "$archive" > "$temporary/archive.tar.gz"
# Exported archives contain only these files and SHA-256 object filenames.
while IFS= read -r entry; do
  if [[ "$entry" != ./ && "$entry" != ./database.dump && "$entry" != ./manifest.json && "$entry" != ./objects/ && ! "$entry" =~ ^\./objects/[a-f0-9]{64}$ ]]; then
    echo 'Unexpected path in migration archive.' >&2
    exit 1
  fi
done < <(tar -tzf "$temporary/archive.tar.gz")
mkdir "$temporary/snapshot"
tar --no-same-owner --no-same-permissions -xzf "$temporary/archive.tar.gz" -C "$temporary/snapshot"
node scripts/migration-data.mjs import "$temporary/snapshot" --into-empty
