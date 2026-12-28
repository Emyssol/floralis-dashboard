import { Client } from "@notionhq/client"
import { carregarEnv, erroSeguro } from "./env"

// Inspeção SOMENTE LEITURA do Notion. Imprime apenas estrutura e contagens:
// nunca grava dados em disco e nunca mostra nomes de pessoas, e-mails, hashes,
// URLs ou tokens. Uso: npm run notion:inspect

/* eslint-disable @typescript-eslint/no-explicit-any -- as propriedades do Notion são dinâmicas */
type Pagina = any
type Base = { id: string; nome: string; props: Record<string, any>; paginas: Pagina[] }

// ── Cliente com allowlist ────────────────────────────────────────────────
const LEITURA = new Set([
  "databases.retrieve",
  "databases.query",
  "dataSources.retrieve",
  "dataSources.query",
  "pages.retrieve",
  "pages.properties.retrieve",
  "search",
])
const GRUPOS = new Set(["databases", "dataSources", "pages", "pages.properties"])

export function somenteLeitura<T extends object>(alvo: T, prefixo = ""): T {
  return new Proxy(alvo, {
    get(objeto, chave) {
      const caminho = prefixo + String(chave)
      const valor = Reflect.get(objeto, chave)
      if (LEITURA.has(caminho) && typeof valor === "function") {
        return (args: unknown) => naFila(() => valor.call(objeto, args))
      }
      if (GRUPOS.has(caminho) && valor) return somenteLeitura(valor as object, `${caminho}.`)
      throw new Error(`Bloqueado pela allowlist de leitura: ${caminho}`)
    },
    set() {
      throw new Error("Bloqueado: o cliente é somente leitura")
    },
  })
}

// ── Fila: ~3 req/s, com retry e backoff ──────────────────────────────────
const INTERVALO_MS = 350
const MAX_TENTATIVAS = 5
const uso = { requisicoes: 0, limitadas: 0, repetidas: 0, esperaApiMs: 0 }
let fila: Promise<unknown> = Promise.resolve()
let ultimoInicio = 0
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms))

function naFila<R>(fn: () => Promise<R>): Promise<R> {
  const vez = fila.then(() => comRetry(fn))
  fila = vez.catch(() => undefined)
  return vez
}

async function comRetry<R>(fn: () => Promise<R>): Promise<R> {
  for (let tentativa = 1; ; tentativa++) {
    await dormir(Math.max(0, ultimoInicio + INTERVALO_MS - Date.now()))
    ultimoInicio = Date.now()
    uso.requisicoes++
    try {
      const resposta = await fn()
      uso.esperaApiMs += Date.now() - ultimoInicio
      return resposta
    } catch (erro: any) {
      if (erro?.status === 429) uso.limitadas++
      // Erros 4xx (exceto 429) são definitivos; rede, 429 e 5xx valem nova tentativa.
      const definitivo = erro?.status >= 400 && erro.status < 500 && erro.status !== 429
      if (definitivo || tentativa >= MAX_TENTATIVAS) throw erro
      uso.repetidas++
      const cabecalhos = erro?.headers
      const retryAfter = Number(cabecalhos?.get?.("retry-after") ?? cabecalhos?.["retry-after"]) || 0
      await dormir(Math.max(retryAfter * 1000, 1000 * 2 ** (tentativa - 1)))
    }
  }
}

let notion: Client

// ── Leitura ──────────────────────────────────────────────────────────────
async function paginar(buscar: (cursor?: string) => Promise<any>): Promise<any[]> {
  const itens: any[] = []
  let cursor: string | undefined
  do {
    const r = await buscar(cursor)
    itens.push(...r.results)
    cursor = r.next_cursor ?? undefined
  } while (cursor)
  return itens
}

async function lerBase(id: string): Promise<Base> {
  const db: any = await notion.databases.retrieve({ database_id: id })
  const paginas = await paginar((c) =>
    notion.databases.query({ database_id: id, start_cursor: c, page_size: 100 })
  )
  return { id: db.id, nome: textoDe(db.title).trim(), props: db.properties, paginas }
}

// Relations grandes vêm truncadas na consulta: completa página a página.
async function completarRelacoes(base: Base) {
  let truncadas = 0
  for (const pagina of base.paginas) {
    for (const prop of Object.values<any>(pagina.properties)) {
      if (prop.type !== "relation" || !prop.has_more) continue
      truncadas++
      const itens = await paginar((c) =>
        notion.pages.properties.retrieve({ page_id: pagina.id, property_id: prop.id, start_cursor: c })
      )
      prop.relation = itens.map((i) => i.relation)
    }
  }
  return truncadas
}

// ── Utilitários ──────────────────────────────────────────────────────────
const textoDe = (partes: any[] | undefined) => (partes ?? []).map((p) => p.plain_text).join("")
const mascararId = (id: string) => `…${id.replaceAll("-", "").slice(-4)}`
const linha = (texto = "") => console.log(texto)
const contar = (valores: string[]) => {
  const mapa = new Map<string, number>()
  for (const v of valores) mapa.set(v, (mapa.get(v) ?? 0) + 1)
  return [...mapa].sort((a, b) => b[1] - a[1])
}
const formatar = (contagem: [string, number][]) =>
  contagem.map(([v, n]) => `${v}=${n}`).join("; ") || "—"

function vazio(prop: any): boolean {
  const valor = prop?.[prop?.type]
  if (valor === null || valor === undefined || valor === "" || valor === false) return true
  if (Array.isArray(valor)) return valor.length === 0
  if (prop.type === "formula" || prop.type === "rollup") return vazio(valor)
  return false
}

// ── Estrutura genérica de uma base ───────────────────────────────────────
function relatarEstrutura(base: Base, nomes: Map<string, string>) {
  linha(`\n## ${base.nome} (${mascararId(base.id)}) — ${base.paginas.length} páginas`)
  for (const [nome, def] of Object.entries<any>(base.props)) {
    const props = base.paginas.map((p) => p.properties[nome]).filter(Boolean)
    const detalhes = [`preenchidas ${props.filter((p) => !vazio(p)).length}/${base.paginas.length}`]

    if (["select", "status", "multi_select"].includes(def.type)) {
      const usados = props.flatMap((p) =>
        def.type === "multi_select" ? p.multi_select.map((o: any) => o.name) : [p[def.type]?.name].filter(Boolean)
      )
      const contagem = new Map(contar(usados))
      detalhes.push(formatar(def[def.type].options.map((o: any) => [o.name, contagem.get(o.name) ?? 0])))
    } else if (def.type === "relation") {
      const r = def.relation
      detalhes.push(
        `-> ${nomes.get(r.database_id) ?? `fora do alcance ${mascararId(r.database_id)}`}`,
        r.type === "dual_property" ? `espelho de "${r.dual_property.synced_property_name}"` : "mão única",
        `ligações ${props.reduce((s, p) => s + p.relation.length, 0)}`
      )
    } else if (def.type === "rollup") {
      const r = def.rollup
      detalhes.push(`${r.function}(${r.relation_property_name} → ${r.rollup_property_name})`)
    } else if (def.type === "formula") {
      detalhes.push(`resultado: ${formatar(contar(props.map((p) => p.formula.type)))}`)
    } else if (def.type === "number") {
      const ns = props.map((p) => p.number).filter((n) => n !== null)
      if (ns.length) {
        const inteiros = ns.filter(Number.isSafeInteger).length
        detalhes.push(`min ${Math.min(...ns)}, max ${Math.max(...ns)}, inteiros ${inteiros}/${ns.length}`)
        const distintos = contar(ns.map(String))
        if (distintos.length <= 12) detalhes.push(formatar(distintos))
      }
    } else if (def.type === "rich_text" || def.type === "title") {
      const tamanhos = props.map((p) => textoDe(p[def.type]).length)
      detalhes.push(`maior texto ${Math.max(0, ...tamanhos)} caracteres`)
    } else if (def.type === "files") {
      const arquivos = props.flatMap((p) => p.files)
      detalhes.push(
        `arquivos ${arquivos.length}`,
        formatar(contar(arquivos.map((a: any) => a.type))),
        `páginas com mais de um: ${props.filter((p) => p.files.length > 1).length}`
      )
    } else if (def.type === "checkbox") {
      detalhes.push(`marcadas ${props.filter((p) => p.checkbox).length}`)
    }
    linha(`- ${nome} | ${def.type} | ${detalhes.join(" | ")}`)
  }
}

// ── Verificações específicas ─────────────────────────────────────────────
const P = {
  nick: "🎮 Nick do jogo",
  email: "Email",
  jogador: "ID de Jogador (a)",
  servidor: "Servidor",
  guilda: "🎖️ Guilda",
  cargo: "🏷️ Cargo",
  status: "⚔️ Status na competição",
  senha: "🔑 Senha (hash)",
  tem: "🌸 Flores que tem",
  competicao: "🎖️ Flores para Competição",
  ok: "🆗",
  flor: "🌸 Nome da Flor",
  raridade: "💗 Raridade",
  origem: "🛒 Origem",
  pontos: "⭐ Pontuação Base",
  diamantes: "💎 Diamantes para Dobrar",
  foto: "🖼️ Foto da Flor",
  avatar: "🖼️ Avatar",
  quemTem: "👑 Quem tem",
  preferida: "💎 Preferida por",
}
const emailDe = (p: Pagina): string => p.properties[P.email]?.email ?? ""
const tituloDe = (p: Pagina, nome: string) => textoDe(p.properties[nome]?.title)
const selecao = (p: Pagina, nome: string): string => p.properties[nome]?.select?.name ?? "(vazio)"
const numero = (p: Pagina, nome: string): number | null => p.properties[nome]?.number ?? null
const ligacoes = (p: Pagina, nome: string): string[] =>
  (p.properties[nome]?.relation ?? []).map((r: any) => r.id)
const normalizar = (t: string) =>
  t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim()
const faixa = (ns: number[]) => {
  const o = [...ns].sort((a, b) => a - b)
  return o.length ? `min ${o[0]}, mediana ${o[Math.floor(o.length / 2)]}, max ${o[o.length - 1]}` : "—"
}

function agrupar(paginas: Pagina[], chave: (p: Pagina) => string) {
  const grupos = new Map<string, Pagina[]>()
  for (const p of paginas) {
    const k = chave(p)
    if (k) grupos.set(k, [...(grupos.get(k) ?? []), p])
  }
  return grupos
}
const repetidos = (paginas: Pagina[], chave: (p: Pagina) => string) =>
  [...agrupar(paginas, chave).values()].filter((g) => g.length > 1)

function relatarPessoas(base: Base) {
  linha(`\n# Verificações: ${base.nome}`)
  const ps = base.paginas
  const emails = ps.map(emailDe)
  linha(`- guilda × cargo: ${formatar(contar(ps.map((p) => `${selecao(p, P.guilda)} / ${selecao(p, P.cargo)}`)))}`)
  linha(`- guilda × status: ${formatar(contar(ps.map((p) => `${selecao(p, P.guilda)} / ${selecao(p, P.status)}`)))}`)
  linha(`- e-mails: vazios ${emails.filter((e) => !e.trim()).length}; com maiúsculas ${emails.filter((e) => e !== e.toLowerCase()).length}; com espaço nas pontas ${emails.filter((e) => e !== e.trim()).length}; inválidos ${emails.filter((e) => e.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim())).length}`)
  const chaves: [string, (p: Pagina) => string][] = [
    ["e-mail", (p) => emailDe(p).trim().toLowerCase()],
    ["nick", (p) => normalizar(tituloDe(p, P.nick))],
    ["ID de jogador", (p) => String(numero(p, P.jogador) ?? "")],
  ]
  for (const [rotulo, chave] of chaves) {
    const grupos = repetidos(ps, chave)
    const entre = grupos.filter((g) => new Set(g.map((p) => selecao(p, P.guilda))).size > 1).length
    const dentro = grupos.filter((g) => new Set(g.map((p) => selecao(p, P.guilda))).size < g.length).length
    linha(`- ${rotulo} repetido: ${grupos.length} grupos (entre guildas ${entre}; dentro da mesma guilda ${dentro}; tamanhos ${grupos.map((g) => g.length).join(",") || "—"})`)
  }
  const duplas = repetidos(ps, chaves[0][1])
  linha(`- contas com o mesmo e-mail: mesmo nick em ${duplas.filter((g) => new Set(g.map(chaves[1][1])).size === 1).length}; mesmo ID em ${duplas.filter((g) => new Set(g.map(chaves[2][1])).size === 1).length}; mesmo cargo em ${duplas.filter((g) => new Set(g.map((p) => selecao(p, P.cargo))).size === 1).length}; alguma admin em ${duplas.filter((g) => g.some((p) => /Líder|Co-líder|Ancião/.test(selecao(p, P.cargo)))).length}`)
  const hashes = ps.map((p) => textoDe(p.properties[P.senha]?.rich_text)).filter(Boolean)
  linha(`- senhas: ${hashes.length}; formato bcrypt ${hashes.filter((h) => /^\$2[aby]\$\d\d\$.{53}$/.test(h)).length}; em conta com e-mail repetido ${duplas.flat().filter((p) => textoDe(p.properties[P.senha]?.rich_text)).length}`)
  const comAmbos = ps.filter((p) => numero(p, P.jogador) !== null && numero(p, P.servidor) !== null)
  linha(`- Servidor = primeiros dígitos do ID: ${comAmbos.filter((p) => Math.floor(numero(p, P.jogador)! / 1e6) === numero(p, P.servidor)).length}/${comAmbos.length}`)
  linha(`- tamanho do ID em dígitos: ${formatar(contar(ps.flatMap((p) => numero(p, P.jogador) ?? []).map((n) => String(String(n).length))))}`)
  linha(`- 🆗 desmarcado: ${formatar(contar(ps.filter((p) => !p.properties[P.ok]?.checkbox).map((p) => `${selecao(p, P.guilda)} / ${selecao(p, P.cargo)}`)))}`)
  linha(`- nick vazio ${ps.filter((p) => !tituloDe(p, P.nick).trim()).length}; com espaço nas pontas ${ps.filter((p) => tituloDe(p, P.nick) !== tituloDe(p, P.nick).trim()).length}`)
  linha(`- flores que tem, por florista: ${faixa(ps.map((p) => ligacoes(p, P.tem).length))}`)
  linha(`- flores para competição, por florista: ${faixa(ps.map((p) => ligacoes(p, P.competicao).length))}; sem nenhuma ${ps.filter((p) => !ligacoes(p, P.competicao).length).length}`)
  relatarDatas(ps)
}

// O app busca o e-mail em minúsculas com "equals": isso acha quem tem maiúsculas?
async function testarLogin(base: Base) {
  const comMaiuscula = base.paginas.map(emailDe).filter((e) => e !== e.toLowerCase())
  let achadas = 0
  for (const email of comMaiuscula) {
    const r = await notion.databases.query({
      database_id: base.id,
      filter: { property: P.email, email: { equals: email.trim().toLowerCase() } },
    })
    if (r.results.length) achadas++
  }
  linha(`- login: busca em minúsculas encontra ${achadas} de ${comMaiuscula.length} e-mails com maiúsculas`)
}

function relatarDatas(ps: Pagina[]) {
  const mes = (campo: string) => ps.map((p) => p[campo].slice(0, 10)).sort()
  const criadas = mes("created_time")
  const editadas = mes("last_edited_time")
  linha(`- criadas entre ${criadas[0]} e ${criadas.at(-1)}; última edição entre ${editadas[0]} e ${editadas.at(-1)}`)
}

async function relatarRelacoes(membros: Base, flores: Base, arquivo: Base | undefined) {
  linha("\n# Verificações: posse e competição")
  const florIds = new Set(flores.paginas.map((p) => p.id))
  const donos = new Map(membros.paginas.map((p) => [p.id, p]))
  const idsArquivo = new Set((arquivo?.paginas ?? []).map((p) => p.id))
  const orfaos = new Set<string>()

  const pares = (paginas: Pagina[], prop: string, inverter: boolean, rotulo: string) => {
    const set = new Set<string>()
    let total = 0
    let fora = 0
    for (const p of paginas) {
      for (const alvo of ligacoes(p, prop)) {
        total++
        const existe = inverter ? donos.has(alvo) : florIds.has(alvo)
        if (!existe) {
          fora++
          orfaos.add(alvo)
        }
        set.add(inverter ? `${alvo}|${p.id}` : `${p.id}|${alvo}`)
      }
    }
    linha(`- ${rotulo}: ${total} ligações; ${set.size} pares distintos; ${fora} apontam para fora da base esperada`)
    return set
  }
  const temF = pares(membros.paginas, P.tem, false, `florista "${P.tem}"`)
  const temB = pares(flores.paginas, P.quemTem, true, `flor "${P.quemTem}"`)
  const compF = pares(membros.paginas, P.competicao, false, `florista "${P.competicao}"`)
  const compB = pares(flores.paginas, P.preferida, true, `flor "${P.preferida}"`)
  const so = (a: Set<string>, b: Set<string>) => [...a].filter((x) => !b.has(x))
  const difPosse = so(temF, temB)
  linha(`- posse: só no lado da florista ${difPosse.length}; só no lado da flor ${so(temB, temF).length}`)
  linha(`  floristas afetadas ${new Set(difPosse.map((x) => x.split("|")[0])).size}; flores afetadas ${new Set(difPosse.map((x) => x.split("|")[1])).size}; flor fora da base em ${difPosse.filter((x) => !florIds.has(x.split("|")[1])).length}`)
  // Terceira opinião: o rollup e o filtro do próprio Notion.
  const flor = new Map(flores.paginas.map((p) => [p.id, p]))
  const rollup = (p: Pagina) => p.properties["👥 Quantidade de Floristas"]?.rollup?.number ?? 0
  const afetadas = [...new Set(difPosse.map((x) => x.split("|")[1]))].map((id) => flor.get(id)!)
  linha(`  rollup das flores afetadas: igual ao lado da flor em ${afetadas.filter((p) => rollup(p) === ligacoes(p, P.quemTem).length).length}, maior em ${afetadas.filter((p) => rollup(p) > ligacoes(p, P.quemTem).length).length}, de ${afetadas.length}; donas por flor afetada: ${faixa(afetadas.map((p) => ligacoes(p, P.quemTem).length))}`)
  linha(`  rollup ≠ lado da flor nas demais: ${flores.paginas.filter((p) => !afetadas.includes(p) && rollup(p) !== ligacoes(p, P.quemTem).length).length}`)
  for (const id of new Set(difPosse.map((x) => x.split("|")[0]))) {
    const filtradas = await paginar((c) =>
      notion.databases.query({ database_id: flores.id, filter: { property: P.quemTem, relation: { contains: id } }, start_cursor: c, page_size: 100 })
    )
    const doPar = (s: Set<string>) => [...s].filter((x) => x.startsWith(id)).length
    linha(`  florista ${mascararId(id)} (${selecao(donos.get(id), P.guilda)}): lado da florista ${doPar(temF)}, lado da flor ${doPar(temB)}, filtro do Notion ${filtradas.length}`)
  }
  const porFlor = contar(difPosse.map((x) => x.split("|")[1]))
  linha(`  faltas por flor: ${faixa(porFlor.map(([, n]) => n))}`)
  linha(`- competição: só no lado da florista ${so(compF, compB).length}; só no lado da flor ${so(compB, compF).length}`)
  const semPosse = so(compF, temB)
  linha(`- competição sem posse: ${semPosse.length} pares, ${new Set(semPosse.map((x) => x.split("|")[0])).size} floristas (contra "${P.quemTem}"); ${so(compF, temF).length} (contra "${P.tem}")`)

  if (arquivo) {
    for (const prop of [P.tem, P.competicao]) {
      const alvos = arquivo.paginas.flatMap((p) => ligacoes(p, prop))
      linha(`- arquivo "${prop}": ${alvos.length} ligações; fora da base Flores ${alvos.filter((a) => !florIds.has(a)).length}`)
    }
    const noArquivo = [...temB, ...compB].filter((x) => idsArquivo.has(x.split("|")[0])).length
    linha(`- ligações de Flores que apontam para o Arquivo: ${noArquivo}`)
    const chave = (p: Pagina) => emailDe(p).trim().toLowerCase()
    const ativos = { email: new Set(membros.paginas.map(chave)), jogador: new Set(membros.paginas.map((p) => numero(p, P.jogador))) }
    linha(`- arquivadas que também estão em Floristas: por e-mail ${arquivo.paginas.filter((p) => chave(p) && ativos.email.has(chave(p))).length}; por ID ${arquivo.paginas.filter((p) => numero(p, P.jogador) !== null && ativos.jogador.has(numero(p, P.jogador))).length}`)
    const vazias = arquivo.paginas.filter((p) => !p.properties[P.guilda]?.select)
    linha(`- arquivadas sem guilda: ${vazias.length}; delas com e-mail ${vazias.filter((p) => chave(p)).length}, com ID ${vazias.filter((p) => numero(p, P.jogador) !== null).length}, com flores ${vazias.filter((p) => ligacoes(p, P.tem).length).length}`)
  }

  // Amostra dos alvos desconhecidos: página apagada, de outra base ou inacessível?
  const destinos: string[] = []
  for (const id of [...orfaos].slice(0, 10)) {
    try {
      const pagina: any = await notion.pages.retrieve({ page_id: id })
      destinos.push(`${pagina.archived || pagina.in_trash ? "na lixeira" : "ativa"}, pai ${mascararId(pagina.parent.database_id ?? "0000")}`)
    } catch (erro: any) {
      destinos.push(`erro ${erro?.code ?? "desconhecido"}`)
    }
  }
  linha(`- alvos fora da base: ${orfaos.size} distintos; amostra: ${formatar(contar(destinos))}`)
}

function relatarFlores(base: Base) {
  linha(`\n# Verificações: ${base.nome}`)
  const ps = base.paginas
  const nome = (p: Pagina) => tituloDe(p, P.flor)
  for (const g of repetidos(ps, (p) => nome(p).toLowerCase().trim())) {
    linha(`- nome repetido (sem caixa): "${nome(g[0])}" ×${g.length}; raridades ${g.map((p) => selecao(p, P.raridade)).join("/")}; donas ${g.map((p) => ligacoes(p, P.quemTem).length).join("/")}`)
  }
  linha(`- grupos repetidos: sem caixa ${repetidos(ps, (p) => nome(p).toLowerCase().trim()).length}; sem caixa, acento e espaço extra ${repetidos(ps, (p) => normalizar(nome(p))).length}`)
  linha(`- nomes: espaço nas pontas ${ps.filter((p) => nome(p) !== nome(p).trim()).length}; espaço duplo ${ps.filter((p) => /\s{2,}/.test(nome(p).trim())).length}; quebra de linha ${ps.filter((p) => /\n/.test(nome(p))).length}; vazios ${ps.filter((p) => !nome(p).trim()).length}; com "::" ${ps.filter((p) => nome(p).includes("::")).length}`)
  linha(`- título em vários trechos (o app lê só o primeiro): ${ps.filter((p) => p.properties[P.flor].title.length > 1).length}`)
  linha(`- raridade × pontos: ${formatar(contar(ps.map((p) => `${selecao(p, P.raridade)} / ${numero(p, P.pontos) ?? "vazio"}`)))}`)
  linha(`- diamantes = 3 × pontos: ${ps.filter((p) => numero(p, P.pontos) !== null && numero(p, P.diamantes) === numero(p, P.pontos)! * 3).length}/${ps.length}`)
  linha(`- origem, categoria antes de "→": ${formatar(contar(ps.map((p) => selecao(p, P.origem).split("→")[0].trim())))}`)
  linha(`- flores sem nenhuma dona: ${ps.filter((p) => !ligacoes(p, P.quemTem).length).length}`)
  relatarDatas(ps)
  linha("- flores conhecidas não resolvidas:")
  for (const alvo of ["White Flamingo Flower", "Yellow Dancing Lady Orchid", "Yellow Himalayan Poppy"]) {
    const exata = ps.filter((p) => normalizar(nome(p)) === normalizar(alvo))
    const semCor = normalizar(alvo).split(" ").slice(1).join(" ")
    const nucleo = semCor.replace(/ (flower|orchid|poppy)$/, "")
    const parecidas = ps.filter((p) => normalizar(nome(p)).includes(nucleo))
    linha(`  · ${alvo}: exatas ${exata.length} (idêntica ${exata.filter((p) => nome(p) === alvo).length}, com foto ${exata.filter((p) => !vazio(p.properties[P.foto])).length}, com pontos ${exata.filter((p) => numero(p, P.pontos) !== null).length}); parecidas: ${parecidas.map((p) => `"${nome(p)}" [${selecao(p, P.raridade)}, ${selecao(p, P.origem)}, donas ${ligacoes(p, P.quemTem).length}]`).join(", ") || "nenhuma"}`)
  }
}

// Só metadados das imagens. HEAD não baixa o conteúdo; se o servidor recusar
// na primeira amostra (links assinados só para GET), desiste.
async function relatarImagens(base: Base, prop: string) {
  linha(`\n# Verificações: imagens de ${base.nome}`)
  const arquivos = base.paginas.flatMap((p) => (p.properties[prop]?.files ?? []).slice(0, 1))
  const urls: string[] = arquivos.map((a: any) => a[a.type].url)
  const extensao = (u: string) => new URL(u).pathname.split(".").pop()!.toLowerCase().slice(0, 5)
  linha(`- hospedagem: ${formatar(contar(arquivos.map((a: any) => a.type)))}; hosts ${formatar(contar(urls.map((u) => new URL(u).hostname)))}`)
  linha(`- extensões: ${formatar(contar(urls.map(extensao)))}`)
  linha(`- sem imagem: ${base.paginas.length - arquivos.length}; com capa da página: ${base.paginas.filter((p) => p.cover).length}`)
  const validade = arquivos.map((a: any) => a.file?.expiry_time).filter(Boolean)
  if (validade.length) linha(`- links expiram em até ${Math.round((Math.max(...validade.map((v: string) => Date.parse(v))) - Date.now()) / 60000)} min`)
  const tamanhos: number[] = []
  const respostas: string[] = []
  const passo = Math.max(1, Math.floor(urls.length / 40))
  for (const url of urls.filter((_, i) => i % passo === 0).slice(0, 40)) {
    await dormir(100)
    const r = await fetch(url, { method: "HEAD" }).catch(() => null)
    respostas.push(String(r?.status ?? "falha"))
    if (!r?.ok) break
    tamanhos.push(Number(r.headers.get("content-length")) / 1024)
  }
  linha(`- HEAD: ${formatar(contar(respostas))}; tamanho em KB: ${faixa(tamanhos.map(Math.round))}`)
}

async function main() {
  const inicio = Date.now()
  carregarEnv(["NOTION_MIGRATION_TOKEN", "NOTION_MEMBERS_DB", "NOTION_FLOWERS_DB", "NOTION_SOLICITACOES_DB"])
  const { NOTION_MIGRATION_TOKEN, NOTION_MEMBERS_DB, NOTION_FLOWERS_DB, NOTION_SOLICITACOES_DB } = process.env
  if (!NOTION_MIGRATION_TOKEN || !NOTION_MEMBERS_DB || !NOTION_FLOWERS_DB || !NOTION_SOLICITACOES_DB) {
    throw new Error("Faltam variáveis NOTION_* no .env.local.")
  }
  notion = somenteLeitura(new Client({ auth: NOTION_MIGRATION_TOKEN, timeoutMs: 90_000 }))

  const encontradas = await paginar((c) =>
    notion.search({ filter: { property: "object", value: "database" }, start_cursor: c, page_size: 100 })
  )
  const semHifen = (id: string) => id.replaceAll("-", "")
  const papeis = new Map([
    [semHifen(NOTION_MEMBERS_DB), "NOTION_MEMBERS_DB"],
    [semHifen(NOTION_FLOWERS_DB), "NOTION_FLOWERS_DB"],
    [semHifen(NOTION_SOLICITACOES_DB), "NOTION_SOLICITACOES_DB"],
  ])
  const nomes = new Map<string, string>()
  linha("# Bases visíveis para a integração (search)")
  for (const db of encontradas) {
    const nome = textoDe(db.title).trim()
    nomes.set(db.id, nome)
    linha(`- ${nome || "(sem título)"} ${mascararId(db.id)} ${papeis.get(semHifen(db.id)) ?? "sem variável"}`)
  }

  const alvos = new Set<string>(papeis.keys())
  for (const [id, nome] of nomes) {
    if (/florista|flores/i.test(nome)) alvos.add(semHifen(id))
  }
  const bases: Base[] = []
  for (const id of alvos) {
    const base = await lerBase(id)
    const truncadas = await completarRelacoes(base)
    bases.push(base)
    relatarEstrutura(base, nomes)
    linha(`  (relations truncadas completadas: ${truncadas})`)
  }

  const [membros, flores] = bases
  const arquivo = bases.find((b) => /arquivo/i.test(b.nome))
  relatarPessoas(membros)
  await testarLogin(membros)
  if (arquivo) relatarPessoas(arquivo)
  relatarFlores(flores)
  await relatarRelacoes(membros, flores, arquivo)
  await relatarImagens(flores, P.foto)
  await relatarImagens(membros, P.avatar)

  const segundos = (Date.now() - inicio) / 1000
  linha(`\n# Uso da API\n${JSON.stringify({ ...uso, segundos: Math.round(segundos), reqPorSegundo: +(uso.requisicoes / segundos).toFixed(2) })}`)
}

main().catch((erro) => {
  console.error("Inspeção falhou:", erroSeguro(erro))
  process.exitCode = 1
})
