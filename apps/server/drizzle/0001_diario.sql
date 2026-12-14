CREATE TABLE `journal_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`account_id` text NOT NULL,
	`session_id` text NOT NULL,
	`trade_ref` text NOT NULL,
	`close_at` integer NOT NULL,
	`record_json` text NOT NULL,
	`lesson` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `journal_user_idx` ON `journal_entries` (`user_id`);--> statement-breakpoint
CREATE INDEX `journal_account_idx` ON `journal_entries` (`account_id`);--> statement-breakpoint
CREATE TABLE `plans` (
	`user_id` text PRIMARY KEY NOT NULL,
	`plan_json` text NOT NULL,
	`updated_at` integer NOT NULL
);
