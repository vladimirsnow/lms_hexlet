#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${BACKUP_AGE_RECIPIENT:?Set BACKUP_AGE_RECIPIENT to your age public recipient}"
output=${1:?Usage: migration-export.sh /transfer/lms.tar.gz.age}
[[ ! -e "$output" && ! -e "$output.partial" ]] || { echo 'Output already exists.' >&2; exit 1; }
command -v age >/dev/null
command -v tar >/dev/null
temporary=$(mktemp -d)
trap 'rm -rf "$temporary"; rm -f "$output.partial"' EXIT
node scripts/migration-data.mjs export "$temporary/snapshot"
tar -C "$temporary/snapshot" -czf - . | age --recipient "$BACKUP_AGE_RECIPIENT" --output "$output.partial"
mv "$output.partial" "$output"
echo 'Encrypted migration archive created. Keep the private age identity separately.'
