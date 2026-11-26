-- Run only against the restored college copy, before starting web and worker.
-- Previously unscanned files must enter the antivirus queue when scanning is enabled.
BEGIN;
UPDATE files
SET virus_scan_status = 'PENDING'
WHERE upload_status = 'READY'
  AND virus_scan_status = 'NOT_SCANNED'
  AND deleted_at IS NULL;
COMMIT;
