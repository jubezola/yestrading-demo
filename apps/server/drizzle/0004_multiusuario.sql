CREATE TABLE `auth_sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `auth_sessions_user_idx` ON `auth_sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `datasets` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`symbol` text NOT NULL,
	`format` text NOT NULL,
	`time_zone` text NOT NULL,
	`interval_sec` integer,
	`days_json` text NOT NULL,
	`bars_json` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `datasets_user_idx` ON `datasets` (`user_id`);--> statement-breakpoint
CREATE TABLE `journal_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`journal_id` text NOT NULL,
	`student_id` text NOT NULL,
	`author_id` text NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `journal_comments_journal_idx` ON `journal_comments` (`journal_id`);--> statement-breakpoint
CREATE TABLE `mentor_invites` (
	`code` text PRIMARY KEY NOT NULL,
	`student_id` text NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mentorships` (
	`mentor_id` text NOT NULL,
	`student_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mentorships_pair_idx` ON `mentorships` (`mentor_id`,`student_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `username` text;--> statement-breakpoint
ALTER TABLE `users` ADD `password_hash` text;--> statement-breakpoint
ALTER TABLE `users` ADD `role` text DEFAULT 'aluno' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_idx` ON `users` (`username`);