-- Widens the notice kinds to admin_grant and admin_revoke (the Admins tab) without checking the rows
-- already there: NOT VALID skips the scan, so the ACCESS EXCLUSIVE lock this ALTER takes on the live
-- notifications table lasts an instant, as in 0019. Every old row holds one of the earlier kinds,
-- which the wider list keeps. The lock wait is bounded: behind a long transaction on notifications
-- it fails and rolls back whole instead of queueing every inbox query behind it; run migrate again.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind", ADD CONSTRAINT "notifications_kind" CHECK ("notifications"."kind" in ('reply', 'mention', 'mod_remove', 'mod_restore', 'ban', 'unban', 'follow_accept', 'thread_reply', 'admin_grant', 'admin_revoke')) NOT VALID;
