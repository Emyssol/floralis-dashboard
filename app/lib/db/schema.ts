import { sql } from "drizzle-orm"
import {
  bigint,
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

// RASCUNHO: será ajustado depois da inspeção do Notion real.

const criadoEm = () => timestamp("criado_em", { withTimezone: true }).notNull().defaultNow()

// atualizado_em é mantido pelo Drizzle ($onUpdate), não por trigger: um UPDATE
// feito por fora do app (ex.: console do Neon) não mexe nesta coluna.
const carimbos = () => ({
  criadoEm: criadoEm(),
  atualizadoEm: timestamp("atualizado_em", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
})

export const guildas = pgTable(
  "guildas",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    nome: text("nome"),
    // Teto semanal, editável pelo admin.
    missoesSemanais: integer("missoes_semanais").notNull(),
    ...carimbos(),
  },
  (t) => [check("guildas_missoes_semanais_check", sql`${t.missoesSemanais} >= 0`)],
)

export const floristas = pgTable(
  "floristas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    notionId: text("notion_id").unique(), // nulo para quem for criado no app
    nome: text("nome").notNull(),
    email: text("email"),
    gameId: bigint("game_id", { mode: "number" }),
    guildaId: integer("guilda_id")
      .notNull()
      .references(() => guildas.id, { onDelete: "restrict" }),
    cargo: text("cargo").notNull(),
    isAdmin: boolean("is_admin").notNull().default(false),
    senhaHash: text("senha_hash"),
    ativo: boolean("ativo").notNull().default(true),
    ...carimbos(),
  },
  (t) => [
    check("floristas_email_minusculo_check", sql`${t.email} = lower(${t.email})`),
    // A mesma pessoa pode ter uma conta em cada guilda, mas não duas na mesma.
    uniqueIndex("floristas_email_guilda_unique")
      .on(sql`lower(${t.email})`, t.guildaId)
      .where(sql`${t.email} is not null`),
    index("floristas_guilda_id_idx").on(t.guildaId),
  ],
)

export const flores = pgTable(
  "flores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    notionId: text("notion_id").unique(),
    nome: text("nome").notNull(),
    raridade: text("raridade").notNull(),
    origem: text("origem"),
    imagemUrl: text("imagem_url"),
    ...carimbos(),
  },
  (t) => [uniqueIndex("flores_nome_unique").on(sql`lower(${t.nome})`)],
)

// Posse + competição + bônus. A linha existir = a florista tem a flor;
// desmarcar a posse = apagar a linha.
export const floristaFlores = pgTable(
  "florista_flores",
  {
    floristaId: uuid("florista_id")
      .notNull()
      .references(() => floristas.id, { onDelete: "cascade" }),
    florId: uuid("flor_id")
      .notNull()
      .references(() => flores.id, { onDelete: "cascade" }),
    naCompeticao: boolean("na_competicao").notNull().default(false),
    pontosExtra: smallint("pontos_extra").notNull().default(0),
    ...carimbos(),
  },
  (t) => [
    primaryKey({ columns: [t.floristaId, t.florId] }),
    index("florista_flores_flor_id_idx").on(t.florId),
    check("florista_flores_pontos_extra_check", sql`${t.pontosExtra} between 0 and 4`),
  ],
)

export const semanas = pgTable(
  "semanas",
  {
    id: serial("id").primaryKey(),
    rotulo: text("rotulo"),
    inicio: timestamp("inicio", { withTimezone: true }).notNull(),
    fim: timestamp("fim", { withTimezone: true }),
    status: text("status", { enum: ["aberta", "encerrada"] }).notNull().default("aberta"),
    ...carimbos(),
  },
  (t) => [
    check("semanas_status_check", sql`${t.status} in ('aberta', 'encerrada')`),
    // No máximo uma semana aberta por vez.
    uniqueIndex("semanas_uma_aberta_unique").on(t.status).where(sql`${t.status} = 'aberta'`),
  ],
)

// "Concluiu a semana" é derivado: progresso >= teto.
export const missoesSemana = pgTable(
  "missoes_semana",
  {
    floristaId: uuid("florista_id")
      .notNull()
      .references(() => floristas.id, { onDelete: "cascade" }),
    semanaId: integer("semana_id")
      .notNull()
      .references(() => semanas.id, { onDelete: "cascade" }),
    progresso: integer("progresso").notNull().default(0),
    // Cópia do teto da guilda no momento em que a linha é criada.
    teto: integer("teto").notNull(),
    ...carimbos(),
  },
  (t) => [
    primaryKey({ columns: [t.floristaId, t.semanaId] }),
    check("missoes_semana_progresso_check", sql`${t.progresso} >= 0`),
    check("missoes_semana_teto_check", sql`${t.teto} >= 0`),
  ],
)

export const config = pgTable("config", {
  chave: text("chave").primaryKey(),
  valor: jsonb("valor").notNull(),
  atualizadoPor: uuid("atualizado_por").references(() => floristas.id, { onDelete: "set null" }),
  ...carimbos(),
})

// Log só de inserções: por isso não tem atualizado_em.
export const auditoria = pgTable(
  "auditoria",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    atorId: uuid("ator_id").references(() => floristas.id, { onDelete: "set null" }),
    acao: text("acao").notNull(),
    entidade: text("entidade").notNull(),
    entidadeId: text("entidade_id"),
    antes: jsonb("antes"),
    depois: jsonb("depois"),
    criadoEm: criadoEm(),
  },
  (t) => [
    index("auditoria_entidade_idx").on(t.entidade, t.entidadeId),
    index("auditoria_criado_em_idx").on(t.criadoEm),
  ],
)
