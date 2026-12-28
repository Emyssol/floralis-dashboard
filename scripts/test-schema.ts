import { randomUUID } from "node:crypto"
import { Pool } from "@neondatabase/serverless"
import { drizzle } from "drizzle-orm/neon-serverless"
import { carregarEnvDoBanco, erroSeguro, executadoDireto } from "./env"
import { semear } from "./seed"

type Linha = Record<string, unknown>
export type Consulta = (texto: string, valores?: unknown[]) => Promise<{ rows: Linha[] }>

const CHECK = "23514"
const UNICO = "23505"
const FK = "23503"

// IDs fixos e negativos: não colidem com dados reais nem avançam as sequences,
// que não voltam atrás no ROLLBACK.
const PASSADA = -1
const ATUAL = -2
const OUTRA = -3

// Consulta da seção 15.4 de docs/migracao/notion-schema.md, com os prazos lidos
// de config.
const ALERTAS = `
  with prazos as (
    select (select valor::int from config where chave = 'dias_atraso_missoes') as missoes,
           (select valor::int from config where chave = 'dias_atraso_flores') as flores
  )
  select f.nome,
         sg.missoes_total > 0 and coalesce(m.progresso, 0) >= sg.missoes_total as concluiu,
         sg.modo = 'competicao'
           and s.inicio <= now()
           and not (sg.missoes_total > 0 and coalesce(m.progresso, 0) >= sg.missoes_total)
           and greatest(s.inicio, f.criado_em, m.progresso_atualizado_em)
               < now() - make_interval(days => p.missoes) as missoes_atrasadas,
         sg.modo = 'competicao'
           and coalesce(f.flores_atualizadas_em, f.criado_em)
               < now() - make_interval(days => p.flores) as flores_atrasadas
  from floristas f
  cross join prazos p
  join semanas s on s.status = 'aberta'
  join semana_guildas sg on sg.semana_id = s.id and sg.guilda_id = f.guilda_id
  left join missoes_semana m on m.semana_id = s.id and m.florista_id = f.id
  where f.ativo and f.id = any($1::uuid[])`

// Quem chama abre a transação e faz o ROLLBACK.
export async function testar(q: Consulta, semearDeNovo: () => Promise<unknown>): Promise<number> {
  let falhas = 0
  const resultado = (ok: boolean, nome: string, detalhe = "") => {
    if (!ok) falhas++
    console.log(`  ${ok ? "ok   " : "FALHA"} ${nome}${detalhe && ` — ${detalhe}`}`)
  }

  // Confere o código E o nome da regra: um erro por outro motivo não conta.
  async function rejeita(nome: string, codigo: string, regra: string, texto: string, v?: unknown[]) {
    await q("savepoint tentativa")
    try {
      await q(texto, v)
      resultado(false, nome, "o banco aceitou")
    } catch (erro) {
      const e = erro as { code?: string; constraint?: string }
      const ok = e.code === codigo && e.constraint === regra
      resultado(ok, nome, ok ? regra : `esperado ${regra}, veio ${e.code} ${e.constraint ?? ""}`)
    }
    await q("rollback to savepoint tentativa")
  }

  const um = async (texto: string, v?: unknown[]) => (await q(texto, v)).rows[0]

  const guildas = (await q("select id, slug from guildas")).rows
  const matriz = guildas.find((g) => g.slug === "matriz")?.id
  const baby = guildas.find((g) => g.slug === "baby")?.id
  if (!matriz || !baby) throw new Error("Rode o seed antes dos testes.")

  // Tira do caminho semanas reais do banco de teste (volta no ROLLBACK).
  await q("update semanas set status = 'encerrada'")

  console.log("\nFluxo feliz")
  await q(`insert into semanas (id, inicio) values ($1, now() - interval '5 days')`, [ATUAL])
  const planejada = await um("select status from semanas where id = $1", [ATUAL])
  resultado(planejada.status === "planejada", "semana nasce planejada")
  await rejeita("segunda semana planejada", UNICO, "semanas_uma_planejada_unique",
    "insert into semanas (id, inicio) values ($1, now())", [OUTRA])
  await q("update semanas set status = 'aberta' where id = $1", [ATUAL])
  resultado(true, "semana planejada é aberta")
  const totais = (
    await q(
      `insert into semana_guildas (semana_id, guilda_id, missoes_total)
       select $1, id, missoes_semanais from guildas where slug in ('matriz', 'baby')
       returning guilda_id, missoes_total, modo`,
      [ATUAL],
    )
  ).rows
  const total = (id: unknown) => totais.find((t) => t.guilda_id === id)
  resultado(
    total(matriz)?.missoes_total === 24 && total(baby)?.missoes_total === 18,
    "semana_guildas com 24 e 18, a partir do padrão",
  )

  const criarFlorista = async (nome: string, guilda: unknown, email: string | null = null) => {
    const id = randomUUID()
    await q(
      `insert into floristas (id, nome, email, guilda_id, cargo, criado_em)
       values ($1, $2, $3, $4, 'Membro', now() - interval '30 days')`,
      [id, nome, email, guilda],
    )
    return id
  }
  const registrar = (id: string, guilda: unknown, progresso: number, diasAtras: number) =>
    q(
      `insert into missoes_semana
         (florista_id, semana_id, guilda_id, progresso, progresso_atualizado_em, concluida_em)
       select $1, sg.semana_id, sg.guilda_id, $4::int, now() - make_interval(days => $5::int),
              case when sg.missoes_total > 0 and $4::int >= sg.missoes_total then now() end
       from semana_guildas sg where sg.semana_id = $2 and sg.guilda_id = $3`,
      [id, ATUAL, guilda, progresso, diasAtras],
    )

  const email = `teste-${randomUUID()}@example.com`
  const concluiu = await criarFlorista("concluiu", matriz, email)
  await registrar(concluiu, matriz, 24, 4)
  const linha = await um(
    "select progresso, concluida_em from missoes_semana where florista_id = $1", [concluiu])
  resultado(linha?.progresso === 24 && linha.concluida_em !== null,
    "florista de teste registra progresso e concluida_em")

  console.log("\nO banco rejeita")
  const flor = `teste-${randomUUID()}`
  await q("insert into flores (nome, raridade, pontos_base) values ($1, 'UR', 10)", [flor])
  await rejeita("raridade inválida", CHECK, "flores_raridade_check",
    "insert into flores (nome, raridade) values ($1, '❤️ UR')", [randomUUID()])
  await rejeita("pontos_base negativo", CHECK, "flores_pontos_base_check",
    "insert into flores (nome, raridade, pontos_base) values ($1, 'UR', -1)", [randomUUID()])
  await rejeita("flor repetida ignorando maiúsculas", UNICO, "flores_nome_unique",
    "insert into flores (nome, raridade) values (upper($1), 'UR')", [flor])
  await rejeita("cargo inválido", CHECK, "floristas_cargo_check",
    "insert into floristas (nome, guilda_id, cargo) values ('x', $1, '👑 Líder')", [matriz])
  await rejeita("e-mail com maiúsculas", CHECK, "floristas_email_minusculo_check",
    "insert into floristas (nome, email, guilda_id, cargo) values ('x', 'Teste@example.com', $1, 'Membro')",
    [matriz])
  await rejeita("segunda semana aberta", UNICO, "semanas_uma_aberta_unique",
    "insert into semanas (id, inicio, status) values ($1, now(), 'aberta')", [OUTRA])
  await rejeita("status de semana inválido", CHECK, "semanas_status_check",
    "insert into semanas (id, inicio, status) values ($1, now(), 'x')", [OUTRA])
  await rejeita("fim igual ao início", CHECK, "semanas_periodo_check",
    "insert into semanas (id, inicio, fim) values ($1, now(), now())", [OUTRA])
  await rejeita("fim antes do início", CHECK, "semanas_periodo_check",
    "insert into semanas (id, inicio, fim) values ($1, now(), now() - interval '1 day')", [OUTRA])
  await q("insert into semanas (id, inicio, status) values ($1, now() - interval '12 days', 'encerrada')",
    [PASSADA])
  await rejeita("missoes_total negativo", CHECK, "semana_guildas_missoes_total_check",
    "insert into semana_guildas (semana_id, guilda_id, missoes_total) values ($1, $2, -1)",
    [PASSADA, matriz])
  await rejeita("modo inválido", CHECK, "semana_guildas_modo_check",
    "insert into semana_guildas (semana_id, guilda_id, modo, missoes_total) values ($1, $2, 'x', 24)",
    [PASSADA, matriz])
  // A semana passada só tem a matriz: a baby existe, mas não nessa semana.
  await q("insert into semana_guildas (semana_id, guilda_id, missoes_total) values ($1, $2, 24)",
    [PASSADA, matriz])
  await rejeita("missão com guilda fora da semana", FK, "missoes_semana_semana_guilda_fk",
    "insert into missoes_semana (florista_id, semana_id, guilda_id) values ($1, $2, $3)",
    [concluiu, PASSADA, baby])
  await rejeita("progresso negativo", CHECK, "missoes_semana_progresso_check",
    "insert into missoes_semana (florista_id, semana_id, guilda_id, progresso) values ($1, $2, $3, -1)",
    [concluiu, PASSADA, matriz])

  console.log("\nSeed")
  await q("update config set valor = '5' where chave = 'dias_atraso_missoes'")
  await semearDeNovo()
  const prazo = await um(
    "select valor, jsonb_typeof(valor) as tipo from config where chave = 'dias_atraso_missoes'")
  resultado(prazo?.valor === 5 && prazo.tipo === "number", "rodar de novo preserva valor editado")
  await q(`update config set valor = case chave when 'dias_atraso_missoes' then '3' else '7' end::jsonb
           where chave in ('dias_atraso_missoes', 'dias_atraso_flores')`)

  console.log("\nAlertas (semana aberta há 5 dias; prazos 3 e 7)")
  const semRegistro = await criarFlorista("sem registro", matriz)
  const parada = await criarFlorista("parada", matriz)
  await registrar(parada, matriz, 10, 4)
  const recente = await criarFlorista("recente", matriz)
  await registrar(recente, matriz, 10, 2)
  const nova = await criarFlorista("nova", matriz)
  await q("update floristas set criado_em = now() - interval '1 day' where id = $1", [nova])
  const bebe = await criarFlorista("baby", baby)
  for (const [id, dias] of [[parada, 8], [recente, 6]] as const) {
    await q(
      "update floristas set flores_atualizadas_em = now() - make_interval(days => $2::int) where id = $1",
      [id, dias],
    )
  }
  const todas = [concluiu, semRegistro, parada, recente, nova, bebe]
  const alertas = async () =>
    new Map((await q(ALERTAS, [todas])).rows.map((l) => [l.nome as string, l]))

  let a = await alertas()
  resultado(a.size === todas.length, "a consulta devolve todas as floristas de teste")
  resultado(a.get("sem registro")?.missoes_atrasadas === true, "missões: sem registro há 5 dias, alerta")
  resultado(a.get("parada")?.missoes_atrasadas === true, "missões: último registro há 4 dias, alerta")
  resultado(a.get("recente")?.missoes_atrasadas === false, "missões: registro há 2 dias, sem alerta")
  resultado(a.get("nova")?.missoes_atrasadas === false, "missões: entrou ontem, sem alerta")
  resultado(a.get("concluiu")?.concluiu === true && a.get("concluiu")?.missoes_atrasadas === false,
    "missões: concluiu (registro há 4 dias), sem alerta")
  resultado(a.get("parada")?.flores_atrasadas === true, "flores: atualizadas há 8 dias, alerta")
  resultado(a.get("recente")?.flores_atrasadas === false, "flores: atualizadas há 6 dias, sem alerta")
  resultado(a.get("sem registro")?.flores_atrasadas === true, "flores: nunca atualizadas, conta da entrada")

  // Uma gravação que não é progresso não pode zerar o alerta.
  await q("update missoes_semana set atualizado_em = now() where florista_id = $1", [parada])
  a = await alertas()
  resultado(a.get("parada")?.missoes_atrasadas === true, "missões: atualizado_em novo não zera o alerta")

  await q("update semana_guildas set missoes_total = 0 where semana_id = $1 and guilda_id = $2",
    [ATUAL, matriz])
  a = await alertas()
  resultado(["concluiu", "parada", "sem registro"].every((n) => a.get(n)?.concluiu === false),
    "total 0 não conta como concluído")

  resultado(a.get("baby")?.missoes_atrasadas === true && a.get("baby")?.flores_atrasadas === true,
    "baby em competição, com alertas")
  await q("update semana_guildas set modo = 'descanso' where semana_id = $1 and guilda_id = $2",
    [ATUAL, baby])
  a = await alertas()
  resultado(a.get("baby")?.missoes_atrasadas === false && a.get("baby")?.flores_atrasadas === false,
    "baby em descanso, sem alertas")
  resultado(a.get("parada")?.missoes_atrasadas === true, "o descanso da baby não afeta a matriz")

  return falhas
}

async function main() {
  carregarEnvDoBanco()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED, max: 1 })
  const cliente = await pool.connect()
  try {
    await cliente.query("begin")
    const falhas = await testar(
      (texto, valores) => cliente.query(texto, valores),
      () => semear(drizzle(cliente)),
    )
    console.log(falhas ? `\n${falhas} teste(s) falharam.` : "\nTodos os testes passaram.")
    if (falhas) process.exitCode = 1
  } finally {
    await cliente.query("rollback")
    cliente.release()
    await pool.end()
    console.log("ROLLBACK feito: nada foi gravado.")
  }
}

if (executadoDireto("test-schema.ts")) {
  main().catch((erro) => {
    console.error("Testes falharam:", erroSeguro(erro))
    process.exitCode = 1
  })
}
