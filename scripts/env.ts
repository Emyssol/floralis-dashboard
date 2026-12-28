import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseEnv } from "node:util"

const POSTGRES = ["DATABASE_URL", "DATABASE_URL_UNPOOLED"]

// Põe em process.env apenas as variáveis pedidas (por padrão, só as do
// Postgres); as demais do .env.local ficam de fora do script. O arquivo tem
// prioridade sobre o shell, para nunca usar outro banco ou token por engano.
export function carregarEnv(nomes: readonly string[] = POSTGRES) {
  const arquivo = parseEnv(readFileSync(resolve(process.cwd(), ".env.local"), "utf8"))
  for (const nome of nomes) {
    const valor = arquivo[nome]
    if (valor) process.env[nome] = valor
    else delete process.env[nome]
  }
}

// Mensagem de erro sem connection strings nem hosts do Neon.
export function erroSeguro(erro: unknown): string {
  const partes: string[] = []
  for (let e = erro; e instanceof Error; e = e.cause) partes.push(e.message)
  return (partes.join(" | ") || String(erro))
    .replace(/postgres(ql)?:\/\/\S+/gi, "[url oculta]")
    .replace(/[\w.-]+\.neon\.tech/gi, "[host oculto]")
}
