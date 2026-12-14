CREATE TABLE `flashcards` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`front` text NOT NULL,
	`back` text NOT NULL,
	`source` text NOT NULL,
	`ease` real NOT NULL,
	`interval_days` integer NOT NULL,
	`reps` integer NOT NULL,
	`due` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `flashcards_user_key_idx` ON `flashcards` (`user_id`,`key`);--> statement-breakpoint
CREATE TABLE `sync_results` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`summary_json` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sync_user_code_idx` ON `sync_results` (`user_id`,`code`);--> statement-breakpoint
CREATE TABLE `training_state` (
	`user_id` text PRIMARY KEY NOT NULL,
	`state_json` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `sessions` ADD `mode` text DEFAULT 'treino' NOT NULL;