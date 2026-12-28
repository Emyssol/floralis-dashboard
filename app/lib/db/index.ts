import { neon, Pool } from "@neondatabase/serverless"
import { drizzle as drizzleHttp, type NeonHttpDatabase } from "drizzle-orm/neon-http"
import { drizzle as drizzleWs, type NeonDatabase } from "drizzle-orm/neon-serverless"
import * as schema from "./schema"

// Dois drivers, de propósito:
// - HTTP (getDb): cada consulta é um fetch, sem conexão para abrir ou vazar.
//   Ideal para funções serverless, mas não suporta transação interativa.
// - WebSocket (withTransaction): suporta transação interativa; o Pool abre e
//   fecha a cada chamada, porque a conexão não sobrevive entre requisições.
//   Usa o WebSocket global do Node, disponível a partir do Node 22.

export type Db = NeonHttpDatabase<typeof schema>
export type Tx = Parameters<Parameters<NeonDatabase<typeof schema>["transaction"]>[0]>[0]

// Lida só na hora do uso: importar este módulo sem DATABASE_URL não lança erro.
function getDatabaseUrl(): string {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL não está definida: não é possível acessar o Postgres.")
  return url
}

let db: Db | undefined

export function getDb(): Db {
  db ??= drizzleHttp(neon(getDatabaseUrl()), { schema })
  return db
}

export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString: getDatabaseUrl(), max: 1 })
  try {
    return await drizzleWs(pool, { schema }).transaction(fn)
  } finally {
    await pool.end()
  }
}
