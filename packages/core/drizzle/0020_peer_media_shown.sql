-- A peer's media is shown until an admin quarantines or purges it: the column's default becomes
-- 'approved', the same as a peer with no row (peers/tables.ts).
--
-- Rows written before this took 'quarantined' from the old default whenever an admin first set
-- another control (an inbox pause, a block), although no one chose it. An admin's own media choice
-- is in the modlog: each peer.update row records `details.changes.media` when the media changed,
-- against the peer's origin, and the Peers page offered Quarantine only for shown media. So a
-- quarantined row with no logged change of its media to 'quarantined' took the default, and is set
-- to 'approved' here. Purged rows ('denied'), approved rows and every explicit quarantine stay.
-- peer_controls holds one row per controlled peer, so the lock is brief; the wait for it is bounded.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "peer_controls" ALTER COLUMN "media" SET DEFAULT 'approved';--> statement-breakpoint
UPDATE "peer_controls" AS pc SET "media" = 'approved'
FROM "instances" AS i
WHERE i."id" = pc."instance_id"
  AND pc."media" = 'quarantined'
  AND NOT EXISTS (
    SELECT 1 FROM "modlog" AS m
    WHERE m."action" = 'peer.update'
      AND m."target_ap_id" = i."origin"
      AND m."details" -> 'changes' -> 'media' ->> 'after' = 'quarantined'
  );
