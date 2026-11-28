CREATE TABLE "alerts" (
	"id" text PRIMARY KEY NOT NULL,
	"rule" text NOT NULL,
	"key" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'firing' NOT NULL,
	"page" boolean DEFAULT false NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"notified" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"ack_by" text,
	"ack_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app_event_daily" (
	"day" text NOT NULL,
	"name" text NOT NULL,
	"value" text DEFAULT '' NOT NULL,
	"users" integer NOT NULL,
	CONSTRAINT "app_event_daily_day_name_value_pk" PRIMARY KEY("day","name","value")
);
--> statement-breakpoint
CREATE TABLE "app_events" (
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"value" text DEFAULT '' NOT NULL,
	"day" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_events_user_id_name_value_day_pk" PRIMARY KEY("user_id","name","value","day")
);
--> statement-breakpoint
CREATE TABLE "prompt_evals" (
	"id" text PRIMARY KEY NOT NULL,
	"prompt_version" integer NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"passed" integer DEFAULT 0 NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"score" integer,
	"model" text NOT NULL,
	"results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cost_usd_micro" bigint,
	"error" text,
	"run_by" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "alerts_rule_key" ON "alerts" USING btree ("rule","key","status");--> statement-breakpoint
CREATE INDEX "app_events_day" ON "app_events" USING btree ("day","name");--> statement-breakpoint
CREATE INDEX "prompt_evals_version" ON "prompt_evals" USING btree ("prompt_version","started_at");