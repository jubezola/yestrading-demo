CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`currency` text NOT NULL,
	`initial_minor` integer NOT NULL,
	`created_at` integer NOT NULL,
	`archived_at` integer
);
--> statement-breakpoint
CREATE INDEX `accounts_user_idx` ON `accounts` (`user_id`);--> statement-breakpoint
CREATE TABLE `fills` (
	`session_id` text NOT NULL,
	`user_id` text NOT NULL,
	`ref` text NOT NULL,
	`order_ref` text,
	`trade_ref` text NOT NULL,
	`step` integer NOT NULL,
	`side` text NOT NULL,
	`qty` integer NOT NULL,
	`price` real NOT NULL,
	`liquidity` text NOT NULL,
	`commission_minor` integer NOT NULL,
	`exchange_fee_minor` integer NOT NULL,
	`source` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `fills_session_idx` ON `fills` (`session_id`);--> statement-breakpoint
CREATE TABLE `ledger_entries` (
	`session_id` text NOT NULL,
	`user_id` text NOT NULL,
	`account_id` text NOT NULL,
	`ref` integer NOT NULL,
	`step` integer NOT NULL,
	`kind` text NOT NULL,
	`memo` text NOT NULL,
	`trade_ref` text,
	`postings_json` text NOT NULL,
	`cash_delta_minor` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ledger_account_idx` ON `ledger_entries` (`account_id`);--> statement-breakpoint
CREATE TABLE `orders` (
	`session_id` text NOT NULL,
	`user_id` text NOT NULL,
	`ref` text NOT NULL,
	`side` text NOT NULL,
	`type` text NOT NULL,
	`role` text NOT NULL,
	`qty` integer NOT NULL,
	`filled` integer NOT NULL,
	`status` text NOT NULL,
	`limit_price` real,
	`stop_price` real,
	`avg_fill` real,
	`created_step` integer NOT NULL,
	`cancel_reason` text
);
--> statement-breakpoint
CREATE INDEX `orders_session_idx` ON `orders` (`session_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`account_id` text NOT NULL,
	`symbol` text NOT NULL,
	`seed` text NOT NULL,
	`session_date` text NOT NULL,
	`open_epoch_ms` integer NOT NULL,
	`config_json` text NOT NULL,
	`commands_json` text NOT NULL,
	`step` integer NOT NULL,
	`speed` integer NOT NULL,
	`status` text NOT NULL,
	`net_minor` integer,
	`started_at` integer NOT NULL,
	`ended_at` integer
);
--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_account_idx` ON `sessions` (`account_id`);--> statement-breakpoint
CREATE TABLE `trades` (
	`session_id` text NOT NULL,
	`user_id` text NOT NULL,
	`account_id` text NOT NULL,
	`ref` text NOT NULL,
	`symbol` text NOT NULL,
	`direction` text NOT NULL,
	`open_step` integer NOT NULL,
	`close_step` integer NOT NULL,
	`entry_qty` integer NOT NULL,
	`avg_entry` real NOT NULL,
	`avg_exit` real NOT NULL,
	`initial_stop` real,
	`initial_target` real,
	`stop_added_late` integer NOT NULL,
	`gross_minor` integer NOT NULL,
	`costs_minor` integer NOT NULL,
	`net_account_minor` integer NOT NULL,
	`risk_minor` integer,
	`r` real,
	`gross_r` real,
	`mae_points` real NOT NULL,
	`mfe_points` real NOT NULL,
	`close_reason` text
);
--> statement-breakpoint
CREATE INDEX `trades_session_idx` ON `trades` (`session_id`);--> statement-breakpoint
CREATE INDEX `trades_user_idx` ON `trades` (`user_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`settings_json` text NOT NULL,
	`created_at` integer NOT NULL
);
