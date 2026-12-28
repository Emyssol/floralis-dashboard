CREATE TABLE "semana_guildas" (
	"semana_id" integer NOT NULL,
	"guilda_id" integer NOT NULL,
	"modo" text DEFAULT 'competicao' NOT NULL,
	"missoes_total" integer NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "semana_guildas_semana_id_guilda_id_pk" PRIMARY KEY("semana_id","guilda_id"),
	CONSTRAINT "semana_guildas_modo_check" CHECK ("semana_guildas"."modo" in ('competicao', 'descanso')),
	CONSTRAINT "semana_guildas_missoes_total_check" CHECK ("semana_guildas"."missoes_total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "missoes_semana" DROP CONSTRAINT "missoes_semana_teto_check";--> statement-breakpoint
ALTER TABLE "semanas" DROP CONSTRAINT "semanas_status_check";--> statement-breakpoint
ALTER TABLE "missoes_semana" DROP CONSTRAINT "missoes_semana_semana_id_semanas_id_fk";
--> statement-breakpoint
ALTER TABLE "guildas" ALTER COLUMN "nome" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "semanas" ALTER COLUMN "status" SET DEFAULT 'planejada';--> statement-breakpoint
ALTER TABLE "flores" ADD COLUMN "pontos_base" smallint;--> statement-breakpoint
ALTER TABLE "flores" ADD COLUMN "primeira_aparicao" date;--> statement-breakpoint
ALTER TABLE "flores" ADD COLUMN "ativa" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "floristas" ADD COLUMN "desativada_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "floristas" ADD COLUMN "flores_atualizadas_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "floristas" ADD COLUMN "avatar_url" text;--> statement-breakpoint
ALTER TABLE "floristas" ADD COLUMN "bio" text;--> statement-breakpoint
ALTER TABLE "floristas" ADD COLUMN "aniversario" date;--> statement-breakpoint
ALTER TABLE "floristas" ADD COLUMN "membro_desde" date;--> statement-breakpoint
ALTER TABLE "missoes_semana" ADD COLUMN "guilda_id" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "missoes_semana" ADD COLUMN "progresso_atualizado_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "missoes_semana" ADD COLUMN "concluida_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "semana_guildas" ADD CONSTRAINT "semana_guildas_semana_id_semanas_id_fk" FOREIGN KEY ("semana_id") REFERENCES "public"."semanas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semana_guildas" ADD CONSTRAINT "semana_guildas_guilda_id_guildas_id_fk" FOREIGN KEY ("guilda_id") REFERENCES "public"."guildas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "missoes_semana" ADD CONSTRAINT "missoes_semana_semana_guilda_fk" FOREIGN KEY ("semana_id","guilda_id") REFERENCES "public"."semana_guildas"("semana_id","guilda_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "missoes_semana_semana_guilda_idx" ON "missoes_semana" USING btree ("semana_id","guilda_id");--> statement-breakpoint
CREATE UNIQUE INDEX "semanas_uma_planejada_unique" ON "semanas" USING btree ("status") WHERE "semanas"."status" = 'planejada';--> statement-breakpoint
ALTER TABLE "missoes_semana" DROP COLUMN "teto";--> statement-breakpoint
ALTER TABLE "flores" ADD CONSTRAINT "flores_raridade_check" CHECK ("flores"."raridade" in ('UR', 'SSR', 'SR', 'R', 'N'));--> statement-breakpoint
ALTER TABLE "flores" ADD CONSTRAINT "flores_pontos_base_check" CHECK ("flores"."pontos_base" >= 0);--> statement-breakpoint
ALTER TABLE "floristas" ADD CONSTRAINT "floristas_cargo_check" CHECK ("floristas"."cargo" in ('Líder', 'Co-líder', 'Ancião', 'Elite', 'Membro'));--> statement-breakpoint
ALTER TABLE "semanas" ADD CONSTRAINT "semanas_periodo_check" CHECK ("semanas"."fim" is null or "semanas"."fim" > "semanas"."inicio");--> statement-breakpoint
ALTER TABLE "semanas" ADD CONSTRAINT "semanas_status_check" CHECK ("semanas"."status" in ('planejada', 'aberta', 'encerrada'));