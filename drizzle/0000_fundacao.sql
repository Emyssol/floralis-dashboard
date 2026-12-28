CREATE TABLE "auditoria" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"ator_id" uuid,
	"acao" text NOT NULL,
	"entidade" text NOT NULL,
	"entidade_id" text,
	"antes" jsonb,
	"depois" jsonb,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "config" (
	"chave" text PRIMARY KEY NOT NULL,
	"valor" jsonb NOT NULL,
	"atualizado_por" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"notion_id" text,
	"nome" text NOT NULL,
	"raridade" text NOT NULL,
	"origem" text,
	"imagem_url" text,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flores_notion_id_unique" UNIQUE("notion_id")
);
--> statement-breakpoint
CREATE TABLE "florista_flores" (
	"florista_id" uuid NOT NULL,
	"flor_id" uuid NOT NULL,
	"na_competicao" boolean DEFAULT false NOT NULL,
	"pontos_extra" smallint DEFAULT 0 NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "florista_flores_florista_id_flor_id_pk" PRIMARY KEY("florista_id","flor_id"),
	CONSTRAINT "florista_flores_pontos_extra_check" CHECK ("florista_flores"."pontos_extra" between 0 and 4)
);
--> statement-breakpoint
CREATE TABLE "floristas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"notion_id" text,
	"nome" text NOT NULL,
	"email" text,
	"game_id" bigint,
	"guilda_id" integer NOT NULL,
	"cargo" text NOT NULL,
	"is_admin" boolean DEFAULT false NOT NULL,
	"senha_hash" text,
	"ativo" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "floristas_notion_id_unique" UNIQUE("notion_id"),
	CONSTRAINT "floristas_email_minusculo_check" CHECK ("floristas"."email" = lower("floristas"."email"))
);
--> statement-breakpoint
CREATE TABLE "guildas" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"nome" text,
	"missoes_semanais" integer NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guildas_slug_unique" UNIQUE("slug"),
	CONSTRAINT "guildas_missoes_semanais_check" CHECK ("guildas"."missoes_semanais" >= 0)
);
--> statement-breakpoint
CREATE TABLE "missoes_semana" (
	"florista_id" uuid NOT NULL,
	"semana_id" integer NOT NULL,
	"progresso" integer DEFAULT 0 NOT NULL,
	"teto" integer NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "missoes_semana_florista_id_semana_id_pk" PRIMARY KEY("florista_id","semana_id"),
	CONSTRAINT "missoes_semana_progresso_check" CHECK ("missoes_semana"."progresso" >= 0),
	CONSTRAINT "missoes_semana_teto_check" CHECK ("missoes_semana"."teto" >= 0)
);
--> statement-breakpoint
CREATE TABLE "semanas" (
	"id" serial PRIMARY KEY NOT NULL,
	"rotulo" text,
	"inicio" timestamp with time zone NOT NULL,
	"fim" timestamp with time zone,
	"status" text DEFAULT 'aberta' NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "semanas_status_check" CHECK ("semanas"."status" in ('aberta', 'encerrada'))
);
--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_ator_id_floristas_id_fk" FOREIGN KEY ("ator_id") REFERENCES "public"."floristas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "config" ADD CONSTRAINT "config_atualizado_por_floristas_id_fk" FOREIGN KEY ("atualizado_por") REFERENCES "public"."floristas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "florista_flores" ADD CONSTRAINT "florista_flores_florista_id_floristas_id_fk" FOREIGN KEY ("florista_id") REFERENCES "public"."floristas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "florista_flores" ADD CONSTRAINT "florista_flores_flor_id_flores_id_fk" FOREIGN KEY ("flor_id") REFERENCES "public"."flores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floristas" ADD CONSTRAINT "floristas_guilda_id_guildas_id_fk" FOREIGN KEY ("guilda_id") REFERENCES "public"."guildas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "missoes_semana" ADD CONSTRAINT "missoes_semana_florista_id_floristas_id_fk" FOREIGN KEY ("florista_id") REFERENCES "public"."floristas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "missoes_semana" ADD CONSTRAINT "missoes_semana_semana_id_semanas_id_fk" FOREIGN KEY ("semana_id") REFERENCES "public"."semanas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auditoria_entidade_idx" ON "auditoria" USING btree ("entidade","entidade_id");--> statement-breakpoint
CREATE INDEX "auditoria_criado_em_idx" ON "auditoria" USING btree ("criado_em");--> statement-breakpoint
CREATE UNIQUE INDEX "flores_nome_unique" ON "flores" USING btree (lower("nome"));--> statement-breakpoint
CREATE INDEX "florista_flores_flor_id_idx" ON "florista_flores" USING btree ("flor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "floristas_email_guilda_unique" ON "floristas" USING btree (lower("email"),"guilda_id") WHERE "floristas"."email" is not null;--> statement-breakpoint
CREATE INDEX "floristas_guilda_id_idx" ON "floristas" USING btree ("guilda_id");--> statement-breakpoint
CREATE UNIQUE INDEX "semanas_uma_aberta_unique" ON "semanas" USING btree ("status") WHERE "semanas"."status" = 'aberta';