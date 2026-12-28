import { writeFileSync } from "node:fs"
import { eq, getTableColumns, sql, type SQL } from "drizzle-orm"
import type { PgColumn } from "drizzle-orm/pg-core"
import type { Client } from "@notionhq/client"
import { withTransaction, type Tx } from "../app/lib/db"
import { auditoria, CARGOS, flores, floristaFlores, floristas, guildas, RARIDADES } from "../app/lib/db/schema"
import { carregarEnv, carregarEnvDoBanco, erroSeguro } from "./env"
import {
  completarRelacoes, conectarNotion, emailDe, lerBase, ligacoes, mascararId, numero, P, paginar,
  selecao, textoDe, tituloDe, type Base, type Pagina,
} from "./notion-leitura"

// Importa floristas, flores e posses do Notion (somente leitura) para o Postgres
// dev. Imagens ficam para a etapa 2c; progresso e pontos extras vêm do Redis na
// virada. Uso:
//   npm run import:notion                        simula e só mostra o relatório
//   npm run import:notion -- --apply             grava, em uma única transação
//   npm run import:notion -- --apply --reset     esvazia os dados importados antes
//   --posse=flor|uniao                           lado que vale na posse (padrão: flor)
// Dados pessoais ficam só em memória: a saída usa contagens e o fim do ID.

const RELATORIO = "docs/migracao/import-report.md"
const ACAO = "importacao.notion"
const LOTE = 500
const GUILDAS: Record<string, string> = { "🦋 Floralis": "matriz", "🧸 Floralis Baby": "baby" }
const ADMIN = new Set(["Líder", "Co-líder", "Ancião"])
const VAZIO = "(vazio)"

type Opcoes = { apply: boolean; reset: boolean; posse: "flor" | "uniao" }
type NovaFlorista = Omit<typeof floristas.$inferInsert, "guildaId" | "notionId"> & {
  notionId: string
  guilda: string
}
type NovaFlor = typeof flores.$inferInsert & { notionId: string }
type Par = { florista: string; flor: string; naCompeticao: boolean }
type Divergencia = { id: string; guilda: string; ladoFlorista: number; ladoFlor: number; soFlorista: number; soFlor: number }

function lerOpcoes(args: string[]): Opcoes {
  const validas = ["--dry-run", "--apply", "--reset", "--posse=flor", "--posse=uniao"]
  const estranha = args.find((a) => !validas.includes(a))
  if (estranha) throw new Error(`Opção desconhecida: ${estranha}. Use ${validas.join(", ")}.`)
  const apply = args.includes("--apply")
  if (apply && args.includes("--dry-run")) throw new Error("Use --apply ou --dry-run, não os dois.")
  if (args.includes("--reset") && !apply) throw new Error("--reset só funciona com --apply.")
  return { apply, reset: args.includes("--reset"), posse: args.includes("--posse=uniao") ? "uniao" : "flor" }
}

// ── Leitura ──────────────────────────────────────────────────────────────
async function lerNotion(notion: Client) {
  const bancos = await paginar((c) =>
    notion.search({ filter: { property: "object", value: "database" }, start_cursor: c, page_size: 100 }),
  )
  const arquivos = bancos.filter((b) => textoDe(b.title).trim() === "Arquivo de Floristas")
  if (arquivos.length !== 1) {
    throw new Error(`Esperava uma base "Arquivo de Floristas"; a busca achou ${arquivos.length}.`)
  }
  const ler = async (id: string, propriedades: string[]) => {
    const base = await lerBase(notion, id)
    // Sem isto, uma coluna renomeada no Notion viraria dado vazio em silêncio.
    const faltam = propriedades.filter((nome) => !base.props[nome])
    if (faltam.length) throw new Error(`Base ${base.nome}: faltam as propriedades ${faltam.join(", ")}`)
    await completarRelacoes(notion, base)
    console.log(`Lida: ${base.nome} (${base.paginas.length} páginas)`)
    return base
  }
  const pessoa = [P.nick, P.email, P.jogador, P.guilda, P.cargo, P.bio, P.aniversario, P.desde, P.tem]
  return {
    ativas: await ler(process.env.NOTION_MEMBERS_DB!, [...pessoa, P.senha, P.competicao]),
    arquivo: await ler(arquivos[0].id, pessoa),
    flores: await ler(process.env.NOTION_FLOWERS_DB!, [P.flor, P.raridade, P.origem, P.pontos, P.aparicao, P.quemTem]),
  }
}

// ── Mapeamento ───────────────────────────────────────────────────────────
const semEmoji = (t: string) =>
  t.replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200D\uFE0F]/gu, "").normalize("NFC").trim()
const dataDe = (p: Pagina, nome: string): string | null => p.properties[nome]?.date?.start?.slice(0, 10) ?? null
const emailLimpo = (p: Pagina) => emailDe(p).trim().toLowerCase() || null
const par = (florista: string, flor: string) => `${florista}|${flor}`

function repetidos(chaves: (string | null)[]) {
  const vistos = new Set<string>()
  return new Set(chaves.filter((c): c is string => c !== null && (vistos.has(c) || !vistos.add(c))))
}

function mapear(notion: { ativas: Base; arquivo: Base; flores: Base }, posse: Opcoes["posse"]) {
  const erros: string[] = []

  const florista = (p: Pagina, ativo: boolean): NovaFlorista => {
    const id = mascararId(p.id)
    const nome = tituloDe(p, P.nick).trim()
    const guilda = GUILDAS[selecao(p, P.guilda)]
    const cargo = CARGOS.find((c) => c === semEmoji(selecao(p, P.cargo)))
    const jogador = numero(p, P.jogador)
    if (!nome) erros.push(`florista ${id}: sem nick`)
    if (!guilda) erros.push(`florista ${id}: guilda desconhecida`)
    if (!cargo) erros.push(`florista ${id}: cargo desconhecido`)
    if (jogador !== null && !Number.isSafeInteger(jogador)) erros.push(`florista ${id}: ID de jogador não é inteiro`)
    return {
      notionId: p.id,
      nome,
      email: emailLimpo(p),
      gameId: jogador,
      guilda: guilda ?? "",
      cargo: cargo ?? "Membro", // só chega ao banco se não houver erros
      isAdmin: ativo && ADMIN.has(cargo ?? ""),
      senhaHash: (ativo && textoDe(p.properties[P.senha]?.rich_text).trim()) || null,
      ativo,
      bio: textoDe(p.properties[P.bio]?.rich_text).trim() || null,
      aniversario: dataDe(p, P.aniversario),
      membroDesde: dataDe(p, P.desde),
    }
  }

  const ativas = notion.ativas.paginas.map((p) => florista(p, true))
  const ignoradas: { id: string; motivo: string }[] = []
  const coincidencias: { arquivada: string; ativa: string; igual: string; mesmaGuilda: boolean }[] = []
  const avisos: string[] = []
  const paginasArquivo = notion.arquivo.paginas.filter((p) => {
    const id = mascararId(p.id)
    const faltas = [[P.guilda, "guilda"], [P.cargo, "cargo"]].filter(([nome]) => selecao(p, nome) === VAZIO)
    if (faltas.length) {
      ignoradas.push({ id, motivo: `sem ${faltas.map(([, rotulo]) => rotulo).join(" e sem ")}` })
      return false
    }
    // Regra: a arquivada fica de fora se o ID de jogador OU o e-mail for igual ao
    // de uma ativa da MESMA guilda (é a mesma conta; vale a página ativa). Se só
    // coincidir com uma ativa de OUTRA guilda, é importada: a mesma pessoa pode
    // ter uma conta em cada guilda.
    const email = emailLimpo(p)
    const jogador = numero(p, P.jogador)
    const iguais = ativas.flatMap((ativa) => {
      const campos = [
        jogador !== null && ativa.gameId === jogador ? "ID de jogador" : "",
        email !== null && ativa.email === email ? "e-mail" : "",
      ].filter(Boolean)
      const mesmaGuilda = ativa.guilda === GUILDAS[selecao(p, P.guilda)]
      return campos.length ? [{ ativa: mascararId(ativa.notionId), igual: campos.join(" e "), mesmaGuilda }] : []
    })
    coincidencias.push(...iguais.map((c) => ({ arquivada: id, ...c })))
    const mesma = iguais.find((c) => c.mesmaGuilda)
    if (mesma) {
      ignoradas.push({ id, motivo: `mesmo ${mesma.igual} da ativa ${mesma.ativa}, na mesma guilda` })
      return false
    }
    return true
  })
  const arquivadas = paginasArquivo.map((p) => florista(p, false))
  const todas = [...ativas, ...arquivadas]

  const emailsRepetidos = repetidos(todas.map((f) => f.email ?? null))
  const contasRepetidas = repetidos(todas.map((f) => (f.email ? `${f.email}|${f.guilda}` : null)))
  for (const f of todas) {
    if (f.email && contasRepetidas.has(`${f.email}|${f.guilda}`)) {
      erros.push(`florista ${mascararId(f.notionId)}: e-mail repetido na mesma guilda`)
    } else if (f.email && emailsRepetidos.has(f.email)) {
      avisos.push(`florista ${mascararId(f.notionId)}: mesmo e-mail em guildas diferentes (permitido)`)
    }
  }
  const jogadoresRepetidos = repetidos(todas.map((f) => (f.gameId ? String(f.gameId) : null)))
  if (jogadoresRepetidos.size) avisos.push(`${jogadoresRepetidos.size} ID(s) de jogador em mais de uma florista`)

  const novasFlores = notion.flores.paginas.map((p): NovaFlor => {
    const id = mascararId(p.id)
    const nome = tituloDe(p, P.flor).trim()
    const raridade = RARIDADES.find((r) => r === semEmoji(selecao(p, P.raridade)))
    const origem = selecao(p, P.origem)
    const pontos = numero(p, P.pontos)
    if (!nome) erros.push(`flor ${id}: sem nome`)
    if (!raridade) erros.push(`flor ${id}: raridade inválida`)
    if (pontos !== null && (!Number.isInteger(pontos) || pontos < 0)) erros.push(`flor ${id}: pontuação base inválida`)
    return {
      notionId: p.id,
      nome,
      raridade: raridade ?? "N", // só chega ao banco se não houver erros
      origem: origem === VAZIO ? null : origem,
      pontosBase: pontos,
      primeiraAparicao: dataDe(p, P.aparicao),
      ativa: true,
    }
  })
  const nomesRepetidos = repetidos(novasFlores.map((f) => f.nome.toLowerCase()))
  for (const f of novasFlores) {
    if (nomesRepetidos.has(f.nome.toLowerCase())) erros.push(`flor ${mascararId(f.notionId)}: nome repetido`)
  }

  // Posse e competição
  const idsAtivas = new Set(ativas.map((f) => f.notionId))
  const idsFlores = new Set(novasFlores.map((f) => f.notionId))
  let foraDaBase = 0
  const ligar = (paginas: Pagina[], prop: string, ladoDaFlor = false) => {
    const pares = new Set<string>()
    for (const p of paginas) {
      for (const alvo of ligacoes(p, prop)) {
        if (!(ladoDaFlor ? idsAtivas : idsFlores).has(alvo)) foraDaBase++
        else pares.add(ladoDaFlor ? par(alvo, p.id) : par(p.id, alvo))
      }
    }
    return pares
  }
  const ladoFlor = ligar(notion.flores.paginas, P.quemTem, true)
  const ladoFlorista = ligar(notion.ativas.paginas, P.tem)
  const posseAtivas = posse === "uniao" ? new Set([...ladoFlor, ...ladoFlorista]) : ladoFlor
  const posseArquivadas = ligar(paginasArquivo, P.tem)
  const competicao = ligar(notion.ativas.paginas, P.competicao)
  const semPosse = [...competicao].filter((x) => !posseAtivas.has(x))
  if (foraDaBase) avisos.push(`${foraDaBase} ligações apontam para páginas fora das bases lidas; ignoradas`)

  const contarDe = (id: string, pares: Set<string>, menos?: Set<string>) =>
    [...pares].filter((x) => x.startsWith(`${id}|`) && !menos?.has(x)).length
  const divergencias = ativas
    .map((f): Divergencia => ({
      id: mascararId(f.notionId),
      guilda: f.guilda,
      ladoFlorista: contarDe(f.notionId, ladoFlorista),
      ladoFlor: contarDe(f.notionId, ladoFlor),
      soFlorista: contarDe(f.notionId, ladoFlorista, ladoFlor),
      soFlor: contarDe(f.notionId, ladoFlor, ladoFlorista),
    }))
    .filter((d) => d.soFlorista || d.soFlor)
    .sort((a, b) => b.soFlorista - a.soFlorista)

  const pares: Par[] = [...posseAtivas, ...posseArquivadas].map((x) => {
    const [idFlorista, flor] = x.split("|")
    return { florista: idFlorista, flor, naCompeticao: competicao.has(x) }
  })

  return {
    erros, avisos, ativas, arquivadas, ignoradas, coincidencias, flores: novasFlores, pares, divergencias, semPosse,
    lidas: {
      ativas: notion.ativas.paginas.length,
      arquivadas: notion.arquivo.paginas.length,
      flores: notion.flores.paginas.length,
      competicao: competicao.size,
      competicaoArquivadas: notion.arquivo.paginas.reduce((s, p) => s + ligacoes(p, P.competicao).length, 0),
      possesArquivo: notion.arquivo.paginas.reduce((s, p) => s + ligacoes(p, P.tem).length, 0),
    },
    totais: {
      ativas: ativas.length,
      arquivadas: arquivadas.length,
      flores: novasFlores.length,
      posseAtivas: posseAtivas.size,
      posseArquivadas: posseArquivadas.size,
      competicao: competicao.size - semPosse.length,
      admins: ativas.filter((f) => f.isAdmin).length,
    },
  }
}
type Mapa = ReturnType<typeof mapear>

// ── Gravação ─────────────────────────────────────────────────────────────
type Mudanca = { inseridas: number; atualizadas: number }

// Só atualiza a linha se alguma das colunas importadas mudou: rodar de novo não
// mexe em nada, nem em atualizado_em. Colunas que não vêm do Notion (imagens,
// pontos_extra, flores_atualizadas_em) ficam de fora e nunca são sobrescritas.
function seMudou(colunas: PgColumn[]) {
  const novo = (c: PgColumn) => sql`excluded.${sql.identifier(c.name)}`
  const lista = (itens: SQL[]) => sql.join(itens, sql`, `)
  return {
    set: (nomes: string[]) => Object.fromEntries(nomes.map((n, i) => [n, novo(colunas[i])])),
    setWhere: sql`(${lista(colunas.map((c) => sql`${c}`))}) is distinct from (${lista(colunas.map(novo))})`,
  }
}
const inserida = sql<boolean>`(xmax = 0)`

async function emLotes<T>(itens: T[], gravar: (lote: T[]) => Promise<{ nova: boolean }[]>): Promise<Mudanca> {
  const total = { inseridas: 0, atualizadas: 0 }
  for (let i = 0; i < itens.length; i += LOTE) {
    for (const { nova } of await gravar(itens.slice(i, i + LOTE))) total[nova ? "inseridas" : "atualizadas"]++
  }
  return total
}

async function esvaziar(tx: Tx) {
  // Apagar floristas levaria junto (cascade / set null) dados que não vêm do Notion.
  const { rows } = await tx.execute<{ n: number }>(sql`
    select (select count(*) from missoes_semana)::int
         + (select count(*) from config where atualizado_por is not null)::int
         + (select count(*) from auditoria where ator_id is not null)::int as n`)
  if (rows[0].n) throw new Error("--reset recusado: há missões, config ou auditoria ligadas às floristas.")
  await tx.delete(floristaFlores)
  await tx.delete(floristas)
  await tx.delete(flores)
  await tx.delete(auditoria).where(eq(auditoria.acao, ACAO))
}

async function gravar(tx: Tx, mapa: Mapa, opcoes: Opcoes) {
  // Impede duas importações ao mesmo tempo.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ACAO}))`)
  if (opcoes.reset) await esvaziar(tx)

  const idGuilda = new Map((await tx.select().from(guildas)).map((g) => [g.slug, g.id]))
  const faltam = Object.values(GUILDAS).filter((slug) => !idGuilda.has(slug))
  if (faltam.length) throw new Error(`Guildas ausentes no banco: ${faltam.join(", ")}. Rode npm run db:seed.`)

  const colFlor = getTableColumns(flores)
  const nomesFlor = ["nome", "raridade", "origem", "pontosBase", "primeiraAparicao", "ativa"] as const
  const flor = seMudou(nomesFlor.map((n) => colFlor[n]))
  const mudancaFlores = await emLotes(mapa.flores, (lote) =>
    tx.insert(flores).values(lote)
      .onConflictDoUpdate({ target: flores.notionId, set: flor.set([...nomesFlor]), setWhere: flor.setWhere })
      .returning({ nova: inserida }),
  )

  const colFlorista = getTableColumns(floristas)
  const nomesFlorista = [
    "nome", "email", "gameId", "guildaId", "cargo", "isAdmin", "senhaHash", "ativo", "bio", "aniversario", "membroDesde",
  ] as const
  const florista = seMudou(nomesFlorista.map((n) => colFlorista[n]))
  const mudancaFloristas = await emLotes([...mapa.ativas, ...mapa.arquivadas], (lote) =>
    tx.insert(floristas)
      .values(lote.map(({ guilda, ...f }) => ({ ...f, guildaId: idGuilda.get(guilda)! })))
      .onConflictDoUpdate({ target: floristas.notionId, set: florista.set([...nomesFlorista]), setWhere: florista.setWhere })
      .returning({ nova: inserida }),
  )

  const idFlor = new Map((await tx.select({ id: flores.id, n: flores.notionId }).from(flores)).map((l) => [l.n, l.id]))
  const idFlorista = new Map(
    (await tx.select({ id: floristas.id, n: floristas.notionId }).from(floristas)).map((l) => [l.n, l.id]),
  )
  const posse = seMudou([floristaFlores.naCompeticao])
  const mudancaPosses = await emLotes(mapa.pares, (lote) =>
    tx.insert(floristaFlores)
      .values(lote.map((x) => ({
        floristaId: idFlorista.get(x.florista)!,
        florId: idFlor.get(x.flor)!,
        naCompeticao: x.naCompeticao,
      })))
      .onConflictDoUpdate({
        target: [floristaFlores.floristaId, floristaFlores.florId],
        set: posse.set(["naCompeticao"]),
        setWhere: posse.setWhere,
      })
      .returning({ nova: inserida }),
  )

  const validacao = await validar(tx, mapa)
  const mudancas = { floristas: mudancaFloristas, flores: mudancaFlores, florista_flores: mudancaPosses }
  // Sem mudança, sem registro: a segunda execução não altera nada.
  if (Object.values(mudancas).some((m) => m.inseridas || m.atualizadas)) {
    await tx.insert(auditoria).values({
      acao: ACAO,
      entidade: "importacao",
      depois: { ...mapa.totais, posse: opcoes.posse, reset: opcoes.reset, mudancas },
    })
  }
  const historico = await tx.select({ em: auditoria.criadoEm, depois: auditoria.depois })
    .from(auditoria).where(eq(auditoria.acao, ACAO)).orderBy(auditoria.id)
  return { mudancas, validacao, historico }
}

// Roda dentro da transação: se algo não bate, nada é gravado.
async function validar(tx: Tx, { totais }: Mapa) {
  const { rows } = await tx.execute<Record<string, number>>(sql`
    select (select count(*) from floristas where ativo)::int as ativas,
           (select count(*) from floristas where not ativo)::int as arquivadas,
           (select count(*) from flores)::int as flores,
           (select count(*) from florista_flores p join floristas f on f.id = p.florista_id where f.ativo)::int as "posseAtivas",
           (select count(*) from florista_flores p join floristas f on f.id = p.florista_id where not f.ativo)::int as "posseArquivadas",
           (select count(*) from florista_flores where na_competicao)::int as competicao,
           (select count(*) from floristas where is_admin)::int as admins,
           (select count(*) from florista_flores p join floristas f on f.id = p.florista_id
             where p.na_competicao and not f.ativo)::int as "competicaoArquivadas",
           (select count(*) from flores where raridade is null)::int as "semRaridade",
           (select count(*) from floristas f left join guildas g on g.id = f.guilda_id where g.id is null)::int as "semGuilda",
           (select count(*) from floristas where not ativo and (is_admin or senha_hash is not null))::int as "arquivadasComAcesso",
           (select count(*) from (select 1 from floristas where email is not null
             group by lower(email), guilda_id having count(*) > 1) r)::int as "emailsRepetidos"`)
  const obtido = rows[0]
  const itens: [string, number, number][] = [
    ["Floristas ativas", totais.ativas, obtido.ativas],
    ["Floristas arquivadas", totais.arquivadas, obtido.arquivadas],
    ["Flores", totais.flores, obtido.flores],
    ["Posses de ativas", totais.posseAtivas, obtido.posseAtivas],
    ["Posses de arquivadas", totais.posseArquivadas, obtido.posseArquivadas],
    ["Pares na competição", totais.competicao, obtido.competicao],
    ["Admins", totais.admins, obtido.admins],
    ["Competição de arquivadas", 0, obtido.competicaoArquivadas],
    ["Flores sem raridade", 0, obtido.semRaridade],
    ["Floristas sem guilda", 0, obtido.semGuilda],
    ["Arquivadas com admin ou senha", 0, obtido.arquivadasComAcesso],
    ["E-mails repetidos na mesma guilda", 0, obtido.emailsRepetidos],
  ]
  const errados = itens.filter(([, esperado, veio]) => esperado !== veio)
  if (errados.length) {
    throw new Error(
      `Validação falhou, nada foi gravado: ${errados.map(([n, e, v]) => `${n} (esperado ${e}, veio ${v})`).join("; ")}. ` +
        "Se o banco tem linhas que saíram do Notion ou outra opção de --posse, use --reset.",
    )
  }
  return itens
}

// ── Relatório ────────────────────────────────────────────────────────────
const tabela = (cabecalho: string[], linhas: (string | number)[][]) =>
  linhas.length
    ? [cabecalho, cabecalho.map(() => "---"), ...linhas].map((l) => `| ${l.join(" | ")} |`).join("\n")
    : "Nenhuma."
const lista = (itens: string[]) => itens.map((i) => `- ${i}`).join("\n") || "Nenhum."

function relatar(mapa: Mapa, opcoes: Opcoes, gravacao?: Awaited<ReturnType<typeof gravar>>) {
  const { lidas, totais } = mapa
  const quantas = (fs: NovaFlorista[], teste: (f: NovaFlorista) => boolean) => fs.filter(teste).length
  const porGuilda = (fs: NovaFlorista[]) =>
    `${quantas(fs, (f) => f.guilda === "matriz")} Matriz, ${quantas(fs, (f) => f.guilda === "baby")} Baby`
  const semPosse = new Map<string, string[]>()
  for (const x of mapa.semPosse) {
    const [florista, flor] = x.split("|").map(mascararId)
    semPosse.set(florista, [...(semPosse.get(florista) ?? []), flor])
  }
  const espacoDuplo = mapa.flores.filter((f) => /\s{2,}/.test(f.nome))
  const soFlorista = mapa.divergencias.reduce((s, d) => s + d.soFlorista, 0)
  const soFlor = mapa.divergencias.reduce((s, d) => s + d.soFlor, 0)
  const possesDescartadas = lidas.possesArquivo - totais.posseArquivadas

  const partes = [
    "# Importação do Notion para o Postgres (etapa 2b)",
    `Gerado por \`npm run import:notion\` em ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. ` +
      `Modo: ${opcoes.apply ? "**gravação** no banco `dev`" : "**simulação**, nada gravado"}; posse: \`${opcoes.posse}\`. ` +
      "Pessoas aparecem só pelo fim do ID da página no Notion.",
    "## Contagens",
    tabela(["Dado", "Lidas", "Importadas", "Ignoradas", "Motivo"], [
      ["Floristas ativas", lidas.ativas, totais.ativas, lidas.ativas - totais.ativas, "—"],
      ["Floristas arquivadas", lidas.arquivadas, totais.arquivadas, mapa.ignoradas.length, "ver Arquivadas ignoradas"],
      ["Flores", lidas.flores, totais.flores, lidas.flores - totais.flores, "—"],
      ["Posses de ativas", totais.posseAtivas + (opcoes.posse === "flor" ? soFlorista : 0), totais.posseAtivas,
        opcoes.posse === "flor" ? soFlorista : 0, "só no lado da florista"],
      ["Posses de arquivadas", lidas.possesArquivo, totais.posseArquivadas, possesDescartadas, "de arquivadas ignoradas"],
      ["Competição de ativas", lidas.competicao, totais.competicao, mapa.semPosse.length, "sem posse"],
      ["Competição de arquivadas", lidas.competicaoArquivadas, 0, lidas.competicaoArquivadas, "não se importa"],
    ]),
    lista([
      `Ativas: ${porGuilda(mapa.ativas)}. Arquivadas importadas: ${porGuilda(mapa.arquivadas)}.`,
      `Admins: ${totais.admins} (${[...ADMIN].map((c) => `${c} ${quantas(mapa.ativas, (f) => f.cargo === c)}`).join(", ")}).`,
      `Sem e-mail: ${quantas(mapa.ativas, (f) => !f.email)} ativas, ${quantas(mapa.arquivadas, (f) => !f.email)} arquivadas.`,
      `Sem ID de jogador: ${quantas(mapa.ativas, (f) => !f.gameId)} ativas, ${quantas(mapa.arquivadas, (f) => !f.gameId)} arquivadas.`,
      `Com senha: ${quantas(mapa.ativas, (f) => !!f.senhaHash)} ativas (hash copiado sem alteração).`,
      `Flores sem pontuação base: ${mapa.flores.filter((f) => f.pontosBase === null).length}; sem primeira aparição: ${mapa.flores.filter((f) => !f.primeiraAparicao).length}.`,
      `Flores por raridade: ${RARIDADES.map((r) => `${r} ${mapa.flores.filter((f) => f.raridade === r).length}`).join(", ")}.`,
    ]),
    "## Erros",
    lista(mapa.erros),
    "## Avisos",
    lista(mapa.avisos),
    "## Divergências de posse",
    `${soFlorista} posses só no lado da florista e ${soFlor} só no lado da flor. ` +
      (opcoes.posse === "flor" ? "Vale o lado da flor: as que só existem no lado da florista **não** foram importadas." : "Importada a união dos dois lados."),
    tabela(["Florista", "Guilda", "Lado da florista", "Lado da flor", "Só na florista", "Só na flor"],
      mapa.divergencias.map((d) => [d.id, d.guilda, d.ladoFlorista, d.ladoFlor, d.soFlorista, d.soFlor])),
    "## Competição descartada (sem posse)",
    tabela(["Florista", "Quantidade", "Flores"], [...semPosse].map(([id, fs]) => [id, fs.length, fs.join(", ")])),
    "## Arquivadas ignoradas",
    tabela(["Florista", "Motivo"], mapa.ignoradas.map((i) => [i.id, i.motivo])),
    "## Arquivadas que coincidem com uma ativa",
    "Regra: a arquivada fica de fora se o ID de jogador **ou** o e-mail for igual ao de uma ativa da mesma guilda. Em guildas diferentes, é importada.",
    tabela(["Arquivada", "Ativa", "Em comum", "Guilda", "Decisão", "Motivo"], mapa.coincidencias.map((c) =>
      c.mesmaGuilda
        ? [c.arquivada, c.ativa, c.igual, "a mesma", "não importada", "é a mesma conta; vale a página ativa"]
        : [c.arquivada, c.ativa, c.igual, "diferente", "importada", "são contas diferentes; o banco permite uma por guilda"])),
    "**Para a etapa 3:** a busca de login por e-mail deve filtrar `ativo = true`. Sem isso, um e-mail que também está numa conta arquivada pode encontrar a conta errada.",
    "## Flores com espaço duplo no nome",
    "Mantido como está, porque os pontos extras no Redis usam o nome exato. O Markdown pode juntar os espaços ao exibir.",
    lista(espacoDuplo.map((f) => `\`${f.nome}\` (${mascararId(f.notionId)})`)),
  ]
  if (gravacao) {
    partes.push(
      "## Gravação nesta execução",
      tabela(["Tabela", "Inseridas", "Atualizadas"],
        Object.entries(gravacao.mudancas).map(([t, m]) => [t, m.inseridas, m.atualizadas])),
      "## Validação por SQL (antes de confirmar a transação)",
      tabela(["Verificação", "Esperado", "No banco"], gravacao.validacao),
      "Competição sem posse é impossível pelo schema: `na_competicao` é uma coluna da própria linha de posse.",
      "## Importações registradas em `auditoria`",
      "Uma execução que não muda nada não gera registro.",
      tabela(["Quando (UTC)", "Inseridas (floristas / flores / posses)", "Atualizadas"], gravacao.historico.map((h) => {
        const m = (h.depois as { mudancas: Record<string, Mudanca> }).mudancas
        const ordem = [m.floristas, m.flores, m.florista_flores]
        return [h.em.toISOString().slice(0, 19).replace("T", " "), ordem.map((x) => x.inseridas).join(" / "),
          ordem.map((x) => x.atualizadas).join(" / ")]
      })),
    )
  }
  const texto = partes.join("\n\n") + "\n"
  conferirPrivacidade(texto, mapa)
  return texto + "\n## Privacidade\n\nConferido pelo script antes de gravar: nenhum e-mail, senha, nome de florista ou ID completo neste arquivo.\n"
}

// Procura no texto cada dado pessoal que está em memória.
function conferirPrivacidade(texto: string, mapa: Mapa) {
  const palavras = new Set(texto.split(/[^\p{L}\p{N}_]+/u))
  for (const f of [...mapa.ativas, ...mapa.arquivadas]) {
    const nomeAparece = /^[\p{L}\p{N}_]+$/u.test(f.nome) ? palavras.has(f.nome) : texto.includes(f.nome)
    const dados = [f.email, f.senhaHash, f.notionId, f.gameId && String(f.gameId)]
    if (nomeAparece || dados.some((d) => d && texto.includes(d))) {
      throw new Error(`Relatório não gravado: contém dado pessoal da florista ${mascararId(f.notionId)}.`)
    }
  }
  if (/\S@\S|\$2[aby]\$|:\/\//.test(texto)) throw new Error("Relatório não gravado: parece conter e-mail, hash ou URL.")
}

async function main() {
  const opcoes = lerOpcoes(process.argv.slice(2))
  carregarEnvDoBanco()
  carregarEnv(["NOTION_MIGRATION_TOKEN", "NOTION_MEMBERS_DB", "NOTION_FLOWERS_DB"])
  const { NOTION_MIGRATION_TOKEN, NOTION_MEMBERS_DB, NOTION_FLOWERS_DB } = process.env
  if (!NOTION_MIGRATION_TOKEN || !NOTION_MEMBERS_DB || !NOTION_FLOWERS_DB) {
    throw new Error("Faltam variáveis NOTION_* no .env.local.")
  }

  const mapa = mapear(await lerNotion(conectarNotion(NOTION_MIGRATION_TOKEN)), opcoes.posse)
  if (!opcoes.apply || mapa.erros.length) {
    console.log(relatar(mapa, { ...opcoes, apply: false }))
    if (mapa.erros.length) throw new Error(`${mapa.erros.length} erro(s) nos dados. Nada foi gravado.`)
    return
  }
  relatar(mapa, opcoes) // se a conferência de privacidade falhar, que seja antes de gravar
  const gravacao = await withTransaction((tx) => gravar(tx, mapa, opcoes))
  console.log("Transação confirmada:", JSON.stringify(gravacao.mudancas))
  writeFileSync(RELATORIO, relatar(mapa, opcoes, gravacao))
  console.log(`Relatório em ${RELATORIO}`)
}

main().catch((erro) => {
  console.error("Importação falhou:", erroSeguro(erro))
  process.exitCode = 1
})
