import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core"
import { getDb } from "../app/lib/db"
import { config, guildas } from "../app/lib/db/schema"
import { MISSOES_MAX_BABY, MISSOES_MAX_MATRIZ } from "../app/lib/missoesMax"
import { carregarEnvDoBanco, erroSeguro, executadoDireto } from "./env"

// Idempotente: o que já existe não muda (preserva valores editados pela admin).
export async function semear<R extends PgQueryResultHKT, S extends Record<string, unknown>>(
  db: PgDatabase<R, S>,
) {
  const novasGuildas = await db
    .insert(guildas)
    .values([
      { slug: "matriz", nome: "Floralis", missoesSemanais: MISSOES_MAX_MATRIZ },
      { slug: "baby", nome: "Floralis Baby", missoesSemanais: MISSOES_MAX_BABY },
    ])
    .onConflictDoNothing({ target: guildas.slug })
    .returning({ slug: guildas.slug })

  const novasChaves = await db
    .insert(config)
    .values([
      { chave: "dias_atraso_missoes", valor: 3 },
      { chave: "dias_atraso_flores", valor: 7 },
    ])
    .onConflictDoNothing({ target: config.chave })
    .returning({ chave: config.chave })

  return { guildas: novasGuildas.map((g) => g.slug), config: novasChaves.map((c) => c.chave) }
}

async function main() {
  carregarEnvDoBanco()
  const inseridas = await semear(getDb())
  console.log(`Seed ok. Guildas inseridas: ${inseridas.guildas.join(", ") || "nenhuma"}`)
  console.log(`Chaves de config inseridas: ${inseridas.config.join(", ") || "nenhuma"}`)
}

if (executadoDireto("seed.ts")) {
  main().catch((erro) => {
    console.error("Seed falhou:", erroSeguro(erro))
    process.exitCode = 1
  })
}
