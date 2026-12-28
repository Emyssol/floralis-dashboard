import { Client } from "@notionhq/client"

// Acesso SOMENTE LEITURA ao Notion, comum à inspeção e ao importador.

/* eslint-disable @typescript-eslint/no-explicit-any -- as propriedades do Notion são dinâmicas */
export type Pagina = any
export type Base = { id: string; nome: string; props: Record<string, any>; paginas: Pagina[] }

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

function somenteLeitura<T extends object>(alvo: T, prefixo = ""): T {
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
export const uso = { requisicoes: 0, limitadas: 0, repetidas: 0, esperaApiMs: 0 }
let fila: Promise<unknown> = Promise.resolve()
let ultimoInicio = 0
export const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms))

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

export const conectarNotion = (token: string) =>
  somenteLeitura(new Client({ auth: token, timeoutMs: 90_000 }))

// ── Leitura ──────────────────────────────────────────────────────────────
export async function paginar(buscar: (cursor?: string) => Promise<any>): Promise<any[]> {
  const itens: any[] = []
  let cursor: string | undefined
  do {
    const r = await buscar(cursor)
    itens.push(...r.results)
    cursor = r.next_cursor ?? undefined
  } while (cursor)
  return itens
}

export async function lerBase(notion: Client, id: string): Promise<Base> {
  const db: any = await notion.databases.retrieve({ database_id: id })
  const paginas = await paginar((c) =>
    notion.databases.query({ database_id: id, start_cursor: c, page_size: 100 })
  )
  return { id: db.id, nome: textoDe(db.title).trim(), props: db.properties, paginas }
}

// Relations grandes vêm truncadas na consulta: completa página a página.
export async function completarRelacoes(notion: Client, base: Base) {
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

// ── Propriedades ─────────────────────────────────────────────────────────
export const textoDe = (partes: any[] | undefined) => (partes ?? []).map((p) => p.plain_text).join("")
export const mascararId = (id: string) => `…${id.replaceAll("-", "").slice(-4)}`
export const P = {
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
  aparicao: "📅 Primeira Aparição",
  bio: "📝 Bio",
  aniversario: "🎂 Aniversário",
  desde: "🌷 Floralis since:",
}
export const emailDe = (p: Pagina): string => p.properties[P.email]?.email ?? ""
export const tituloDe = (p: Pagina, nome: string) => textoDe(p.properties[nome]?.title)
export const selecao = (p: Pagina, nome: string): string => p.properties[nome]?.select?.name ?? "(vazio)"
export const numero = (p: Pagina, nome: string): number | null => p.properties[nome]?.number ?? null
export const ligacoes = (p: Pagina, nome: string): string[] =>
  (p.properties[nome]?.relation ?? []).map((r: any) => r.id)
