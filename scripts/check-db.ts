import { neon } from "@neondatabase/serverless"
import { carregarEnvDoBanco, erroSeguro } from "./env"

const TIPOS: Record<string, string> = { p: "PK", f: "FK", u: "UNIQUE", c: "CHECK" }

// Totais depois da migration 0001; atualizar a cada migration nova.
const ESPERADO = {
  tabelas: 9,
  constraints: "PK 9, FK 9, UNIQUE 3, CHECK 11",
  indices: 21,
  migrations: 2,
}

// Compara os dois endereços sem imprimir nenhum deles.
function mesmoBanco(a: string, b: string): boolean {
  const alvo = (texto: string) => {
    const url = new URL(texto)
    return url.hostname.replace("-pooler.", ".") + url.pathname
  }
  return alvo(a) === alvo(b)
}

// Conferência somente leitura: só faz SELECT.
async function main() {
  carregarEnvDoBanco()
  const { DATABASE_URL, DATABASE_URL_UNPOOLED } = process.env
  if (!DATABASE_URL || !DATABASE_URL_UNPOOLED) {
    throw new Error("Defina DATABASE_URL e DATABASE_URL_UNPOOLED no .env.local.")
  }
  if (!mesmoBanco(DATABASE_URL, DATABASE_URL_UNPOOLED)) {
    throw new Error("DATABASE_URL e DATABASE_URL_UNPOOLED apontam para bancos diferentes.")
  }
  console.log("DATABASE_URL e DATABASE_URL_UNPOOLED apontam para o mesmo banco.")

  const sql = neon(DATABASE_URL_UNPOOLED, { readOnly: true })

  // IDs para comparar com o painel do Neon (não são segredo).
  const [alvo] = await sql`
    select current_setting('neon.branch_id', true) as branch,
           current_setting('neon.endpoint_id', true) as endpoint`
  console.log(`Branch do Neon: ${alvo.branch} (endpoint ${alvo.endpoint})`)

  const tabelas = await sql`
    select n.nspname as esquema, c.relname as nome
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
    order by 1, 2`
  const doApp = tabelas.filter((t) => t.esquema === "public")
  const outras = tabelas.filter((t) => t.esquema !== "public")

  console.log(`\nTabelas em public: ${doApp.length}`)
  for (const t of doApp) console.log(`  ${t.nome}`)
  console.log(`Tabelas em outros schemas: ${outras.length}`)
  for (const t of outras) console.log(`  ${t.esquema}.${t.nome}`)

  const constraints = await sql`
    select c.conrelid::regclass::text as tabela, c.conname as nome, c.contype as tipo,
           pg_get_constraintdef(c.oid) as definicao
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace
    where n.nspname = 'public' and c.conrelid <> 0 and c.contype in ('p', 'f', 'u', 'c')
    order by 1, 3, 2`
  const porTipo = Object.entries(TIPOS)
    .map(([tipo, nome]) => `${nome} ${constraints.filter((c) => c.tipo === tipo).length}`)
    .join(", ")
  console.log(`\nConstraints: ${constraints.length} (${porTipo})`)
  for (const c of constraints) console.log(`  ${c.tabela}: ${c.nome} — ${c.definicao}`)

  const indices = await sql`
    select tablename as tabela, indexname as nome, indexdef as definicao
    from pg_indexes where schemaname = 'public' order by 1, 2`
  console.log(`\nÍndices (inclui os de PK e UNIQUE): ${indices.length}`)
  for (const i of indices) {
    console.log(`  ${i.tabela}: ${i.nome} — ${String(i.definicao).replace(/^.* USING /, "")}`)
  }

  let migrations = 0
  if (outras.some((t) => t.esquema === "drizzle" && t.nome === "__drizzle_migrations")) {
    const [{ total }] = await sql`select count(*)::int as total from drizzle.__drizzle_migrations`
    migrations = total
    console.log(`\nMigrations aplicadas: ${total}`)
  } else {
    console.log("\nMigrations aplicadas: 0 (sem tabela de registro)")
  }

  if (doApp.some((t) => t.nome === "guildas")) {
    const guildas = await sql`select slug, nome, missoes_semanais from guildas order by id`
    console.log(`\nGuildas: ${guildas.length}`)
    for (const g of guildas) console.log(`  ${g.slug} | ${g.nome} | teto ${g.missoes_semanais}`)
  }

  if (doApp.some((t) => t.nome === "config")) {
    const chaves = await sql`select chave, valor, jsonb_typeof(valor) as tipo from config order by 1`
    console.log(`\nConfig: ${chaves.length}`)
    for (const c of chaves) console.log(`  ${c.chave} = ${JSON.stringify(c.valor)} (${c.tipo})`)
  }

  if (tabelas.length === 0) console.log("\nBanco vazio.")

  const obtido = { tabelas: doApp.length, constraints: porTipo, indices: indices.length, migrations }
  const diferencas = (Object.keys(ESPERADO) as (keyof typeof ESPERADO)[]).filter(
    (chave) => obtido[chave] !== ESPERADO[chave],
  )
  for (const d of diferencas) console.log(`\nDIFERENTE em ${d}: esperado ${ESPERADO[d]}, veio ${obtido[d]}`)
  if (diferencas.length) process.exitCode = 1
  else console.log("\nTotais conferem com o esperado.")
}

main().catch((erro) => {
  console.error("Conferência falhou:", erroSeguro(erro))
  process.exitCode = 1
})
