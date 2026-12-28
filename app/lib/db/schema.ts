import { sql } from "drizzle-orm"
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  foreignKey,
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

// Valores limpos: o emoji (👑, ❤️ etc.) é só da tela.
export const CARGOS = ["Líder", "Co-líder", "Ancião", "Elite", "Membro"] as const
export const RARIDADES = ["UR", "SSR", "SR", "R", "N"] as const

export const guildas = pgTable(
  "guildas",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    nome: text("nome").notNull(),
    // Só o padrão para semanas novas; o total de cada semana fica em semana_guildas.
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
    cargo: text("cargo", { enum: CARGOS }).notNull(),
    isAdmin: boolean("is_admin").notNull().default(false),
    senhaHash: text("senha_hash"),
    ativo: boolean("ativo").notNull().default(true),
    desativadaEm: timestamp("desativada_em", { withTimezone: true }),
    // Última vez que registrou posse ou competição; base do alerta de flores.
    floresAtualizadasEm: timestamp("flores_atualizadas_em", { withTimezone: true }),
    avatarUrl: text("avatar_url"),
    bio: text("bio"),
    aniversario: date("aniversario"),
    membroDesde: date("membro_desde"),
    ...carimbos(),
  },
  (t) => [
    check(
      "floristas_cargo_check",
      sql`${t.cargo} in ('Líder', 'Co-líder', 'Ancião', 'Elite', 'Membro')`,
    ),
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
    raridade: text("raridade", { enum: RARIDADES }).notNull(),
    // Diamantes não são guardados: são sempre 3 x pontos_base.
    pontosBase: smallint("pontos_base"),
    origem: text("origem"),
    imagemUrl: text("imagem_url"),
    primeiraAparicao: date("primeira_aparicao"),
    // Desativar em vez de apagar: apagar a flor apagaria a posse de todas.
    ativa: boolean("ativa").notNull().default(true),
    ...carimbos(),
  },
  (t) => [
    uniqueIndex("flores_nome_unique").on(sql`lower(${t.nome})`),
    check("flores_raridade_check", sql`${t.raridade} in ('UR', 'SSR', 'SR', 'R', 'N')`),
    check("flores_pontos_base_check", sql`${t.pontosBase} >= 0`),
  ],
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
    status: text("status", { enum: ["planejada", "aberta", "encerrada"] })
      .notNull()
      .default("planejada"),
    ...carimbos(),
  },
  (t) => [
    check("semanas_status_check", sql`${t.status} in ('planejada', 'aberta', 'encerrada')`),
    check("semanas_periodo_check", sql`${t.fim} is null or ${t.fim} > ${t.inicio}`),
    // No máximo uma semana aberta e uma planejada por vez.
    uniqueIndex("semanas_uma_aberta_unique").on(t.status).where(sql`${t.status} = 'aberta'`),
    uniqueIndex("semanas_uma_planejada_unique")
      .on(t.status)
      .where(sql`${t.status} = 'planejada'`),
  ],
)

// Modo e total de missões de cada guilda em cada semana.
export const semanaGuildas = pgTable(
  "semana_guildas",
  {
    semanaId: integer("semana_id")
      .notNull()
      .references(() => semanas.id, { onDelete: "cascade" }),
    guildaId: integer("guilda_id")
      .notNull()
      .references(() => guildas.id, { onDelete: "restrict" }),
    modo: text("modo", { enum: ["competicao", "descanso"] }).notNull().default("competicao"),
    missoesTotal: integer("missoes_total").notNull(),
    ...carimbos(),
  },
  (t) => [
    primaryKey({ columns: [t.semanaId, t.guildaId] }),
    check("semana_guildas_modo_check", sql`${t.modo} in ('competicao', 'descanso')`),
    check("semana_guildas_missoes_total_check", sql`${t.missoesTotal} >= 0`),
  ],
)

// "Concluiu a semana" = missoes_total > 0 e progresso >= missoes_total (com
// total 0 ninguém conclui). Quem não tem linha conta como progresso 0.
export const missoesSemana = pgTable(
  "missoes_semana",
  {
    floristaId: uuid("florista_id")
      .notNull()
      .references(() => floristas.id, { onDelete: "cascade" }),
    semanaId: integer("semana_id").notNull(),
    // Guilda da florista naquela semana.
    guildaId: integer("guilda_id").notNull(),
    progresso: integer("progresso").notNull().default(0),
    // Separado de atualizado_em, que muda em qualquer gravação e zeraria os alertas.
    progressoAtualizadoEm: timestamp("progresso_atualizado_em", { withTimezone: true }),
    concluidaEm: timestamp("concluida_em", { withTimezone: true }),
    ...carimbos(),
  },
  (t) => [
    primaryKey({ columns: [t.floristaId, t.semanaId] }),
    foreignKey({
      name: "missoes_semana_semana_guilda_fk",
      columns: [t.semanaId, t.guildaId],
      foreignColumns: [semanaGuildas.semanaId, semanaGuildas.guildaId],
    }).onDelete("cascade"),
    index("missoes_semana_semana_guilda_idx").on(t.semanaId, t.guildaId),
    check("missoes_semana_progresso_check", sql`${t.progresso} >= 0`),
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
