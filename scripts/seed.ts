import { getDb } from "../app/lib/db"
import { guildas } from "../app/lib/db/schema"
import { MISSOES_MAX_BABY, MISSOES_MAX_MATRIZ } from "../app/lib/missoesMax"
import { carregarEnv, erroSeguro } from "./env"

async function main() {
  carregarEnv()

  // Idempotente: se o slug já existe, nada muda (preserva um teto já editado).
  const inseridas = await getDb()
    .insert(guildas)
    .values([
      { slug: "matriz", nome: "Floralis", missoesSemanais: MISSOES_MAX_MATRIZ },
      { slug: "baby", nome: "Floralis Baby", missoesSemanais: MISSOES_MAX_BABY },
    ])
    .onConflictDoNothing({ target: guildas.slug })
    .returning({ slug: guildas.slug })

  console.log(`Seed ok. Guildas inseridas: ${inseridas.map((g) => g.slug).join(", ") || "nenhuma"}`)
}

main().catch((erro) => {
  console.error("Seed falhou:", erroSeguro(erro))
  process.exitCode = 1
})
