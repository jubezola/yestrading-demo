CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"currency" text NOT NULL,
	"initial_minor" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	"archived_at" bigint
);
--> statement-breakpoint
CREATE TABLE "auth_sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"expires_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "datasets" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"symbol" text NOT NULL,
	"format" text NOT NULL,
	"time_zone" text NOT NULL,
	"interval_sec" bigint,
	"days_json" text NOT NULL,
	"bars_json" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fills" (
	"session_id" text NOT NULL,
	"user_id" text NOT NULL,
	"ref" text NOT NULL,
	"order_ref" text,
	"trade_ref" text NOT NULL,
	"step" bigint NOT NULL,
	"side" text NOT NULL,
	"qty" bigint NOT NULL,
	"price" double precision NOT NULL,
	"liquidity" text NOT NULL,
	"commission_minor" bigint NOT NULL,
	"exchange_fee_minor" bigint NOT NULL,
	"source" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flashcards" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"front" text NOT NULL,
	"back" text NOT NULL,
	"source" text NOT NULL,
	"ease" double precision NOT NULL,
	"interval_days" bigint NOT NULL,
	"reps" bigint NOT NULL,
	"due" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journal_comments" (
	"id" text PRIMARY KEY NOT NULL,
	"journal_id" text NOT NULL,
	"student_id" text NOT NULL,
	"author_id" text NOT NULL,
	"text" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"session_id" text NOT NULL,
	"trade_ref" text NOT NULL,
	"close_at" bigint NOT NULL,
	"record_json" text NOT NULL,
	"lesson" text DEFAULT '' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"session_id" text NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"ref" bigint NOT NULL,
	"step" bigint NOT NULL,
	"kind" text NOT NULL,
	"memo" text NOT NULL,
	"trade_ref" text,
	"postings_json" text NOT NULL,
	"cash_delta_minor" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mentor_invites" (
	"code" text PRIMARY KEY NOT NULL,
	"student_id" text NOT NULL,
	"expires_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mentorships" (
	"mentor_id" text NOT NULL,
	"student_id" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"session_id" text NOT NULL,
	"user_id" text NOT NULL,
	"ref" text NOT NULL,
	"side" text NOT NULL,
	"type" text NOT NULL,
	"role" text NOT NULL,
	"qty" bigint NOT NULL,
	"filled" bigint NOT NULL,
	"status" text NOT NULL,
	"limit_price" double precision,
	"stop_price" double precision,
	"avg_fill" double precision,
	"created_step" bigint NOT NULL,
	"cancel_reason" text
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"user_id" text PRIMARY KEY NOT NULL,
	"plan_json" text NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"symbol" text NOT NULL,
	"seed" text NOT NULL,
	"session_date" text NOT NULL,
	"open_epoch_ms" bigint NOT NULL,
	"config_json" text NOT NULL,
	"commands_json" text NOT NULL,
	"checklists_json" text DEFAULT '{}' NOT NULL,
	"step" bigint NOT NULL,
	"speed" bigint NOT NULL,
	"status" text NOT NULL,
	"mode" text DEFAULT 'treino' NOT NULL,
	"net_minor" bigint,
	"started_at" bigint NOT NULL,
	"ended_at" bigint
);
--> statement-breakpoint
CREATE TABLE "sync_results" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"summary_json" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trades" (
	"session_id" text NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"ref" text NOT NULL,
	"symbol" text NOT NULL,
	"direction" text NOT NULL,
	"open_step" bigint NOT NULL,
	"close_step" bigint NOT NULL,
	"entry_qty" bigint NOT NULL,
	"avg_entry" double precision NOT NULL,
	"avg_exit" double precision NOT NULL,
	"initial_stop" double precision,
	"initial_target" double precision,
	"stop_added_late" boolean NOT NULL,
	"gross_minor" bigint NOT NULL,
	"costs_minor" bigint NOT NULL,
	"net_account_minor" bigint NOT NULL,
	"risk_minor" bigint,
	"r" double precision,
	"gross_r" double precision,
	"mae_points" double precision NOT NULL,
	"mfe_points" double precision NOT NULL,
	"close_reason" text
);
--> statement-breakpoint
CREATE TABLE "training_state" (
	"user_id" text PRIMARY KEY NOT NULL,
	"state_json" text NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"settings_json" text NOT NULL,
	"created_at" bigint NOT NULL,
	"username" text,
	"password_hash" text,
	"role" text DEFAULT 'aluno' NOT NULL
);
--> statement-breakpoint
CREATE INDEX "accounts_user_idx" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_sessions_user_idx" ON "auth_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "datasets_user_idx" ON "datasets" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "fills_session_idx" ON "fills" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "flashcards_user_key_idx" ON "flashcards" USING btree ("user_id","key");--> statement-breakpoint
CREATE INDEX "journal_comments_journal_idx" ON "journal_comments" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "journal_user_idx" ON "journal_entries" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "journal_account_idx" ON "journal_entries" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "ledger_account_idx" ON "ledger_entries" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mentorships_pair_idx" ON "mentorships" USING btree ("mentor_id","student_id");--> statement-breakpoint
CREATE INDEX "orders_session_idx" ON "orders" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_account_idx" ON "sessions" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "sync_user_code_idx" ON "sync_results" USING btree ("user_id","code");--> statement-breakpoint
CREATE INDEX "trades_session_idx" ON "trades" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "trades_user_idx" ON "trades" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_idx" ON "users" USING btree ("username");