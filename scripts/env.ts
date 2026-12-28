import { readFileSync } from "node:fs"
import { basename, resolve } from "node:path"
import { parseEnv } from "node:util"

const CONEXOES = ["DATABASE_URL", "DATABASE_URL_UNPOOLED"]

// Põe em process.env apenas as variáveis pedidas; as demais do .env.local ficam de fora do script. O arquivo tem
// prioridade sobre o shell, para nunca usar outro banco ou token por engano.
export function carregarEnv(nomes: readonly string[]) {
  const arquivo = parseEnv(readFileSync(resolve(process.cwd(), ".env.local"), "utf8"))
  for (const nome of nomes) {
    const valor = arquivo[nome]
    if (valor) process.env[nome] = valor
    else delete process.env[nome]
  }
}

// Trava de ambiente: recusa qualquer banco que não seja o branch dev do Neon.
// Compara o endpoint inteiro, sem o sufixo -pooler, e nunca mostra a string.
export function exigirDev(env: Record<string, string | undefined>) {
  const dev = env.DEV_ENDPOINT_ID?.trim()
  if (!dev) throw new Error("TRAVA: DEV_ENDPOINT_ID não está definida no .env.local.")
  for (const nome of CONEXOES) {
    const valor = env[nome]
    if (!valor) throw new Error(`TRAVA: ${nome} não está definida no .env.local.`)
    if (!URL.canParse(valor)) throw new Error(`TRAVA: ${nome} não é uma URL válida.`)
    const endpoint = new URL(valor).hostname.split(".")[0].replace(/-pooler$/, "")
    if (endpoint !== dev) {
      throw new Error(`TRAVA: ${nome} não aponta para o branch dev (DEV_ENDPOINT_ID). Nada foi executado.`)
    }
  }
}

// Entrada única dos scripts que falam com o Postgres.
export function carregarEnvDoBanco() {
  carregarEnv([...CONEXOES, "DEV_ENDPOINT_ID"])
  exigirDev(process.env)
}

// Mensagem de erro sem connection strings, hosts do Neon nem os dados da
// consulta: o Drizzle põe todos os parâmetros (e-mails, hashes) na mensagem.
export function erroSeguro(erro: unknown): string {
  const partes: string[] = []
  for (let e = erro; e instanceof Error; e = e.cause) {
    const { code, constraint } = e as { code?: string; constraint?: string }
    const texto = e.message.startsWith("Failed query:") ? "Consulta recusada pelo banco" : e.message
    partes.push([texto, code, constraint].filter(Boolean).join(" — "))
  }
  return (partes.join(" | ") || String(erro))
    .replace(/postgres(ql)?:\/\/\S+/gi, "[url oculta]")
    .replace(/[\w.-]+\.neon\.tech/gi, "[host oculto]")
}

// Falso quando o script é importado por outro, para não rodar o main() dele.
export function executadoDireto(arquivo: string): boolean {
  return basename(process.argv[1] ?? "") === arquivo
}
