import { exigirDev } from "./env"

// Testa a trava com endereços fictícios; não lê o .env.local nem conecta.
const DEV = "ep-exemplo-dev-123"
const url = (endpoint: string) => `postgresql://usuario:SEGREDO@${endpoint}.regiao.aws.neon.tech/banco`
const certo = {
  DEV_ENDPOINT_ID: DEV,
  DATABASE_URL: url(`${DEV}-pooler`),
  DATABASE_URL_UNPOOLED: url(DEV),
}

const casos: [string, Record<string, string | undefined>, boolean][] = [
  ["as duas no dev", certo, true],
  ["DATABASE_URL em outro endpoint", { ...certo, DATABASE_URL: url("ep-outro-456-pooler") }, false],
  ["DATABASE_URL_UNPOOLED em outro endpoint", { ...certo, DATABASE_URL_UNPOOLED: url("ep-outro-456") }, false],
  ["endpoint que só começa igual", { ...certo, DATABASE_URL_UNPOOLED: url(`${DEV}4`) }, false],
  [
    "ID do dev só nos parâmetros da URL",
    { ...certo, DATABASE_URL_UNPOOLED: `${url("ep-outro-456")}?application_name=${DEV}` },
    false,
  ],
  ["sem DEV_ENDPOINT_ID", { ...certo, DEV_ENDPOINT_ID: undefined }, false],
  ["sem DATABASE_URL_UNPOOLED", { ...certo, DATABASE_URL_UNPOOLED: undefined }, false],
  ["URL inválida", { ...certo, DATABASE_URL: "SEGREDO" }, false],
]

let falhas = 0
for (const [nome, env, deveAceitar] of casos) {
  let mensagem = ""
  try {
    exigirDev(env)
  } catch (erro) {
    mensagem = (erro as Error).message
  }
  const recusou = mensagem.startsWith("TRAVA:")
  const ok = (deveAceitar ? !mensagem : recusou) && !/SEGREDO|neon\.tech/.test(mensagem)
  if (!ok) falhas++
  console.log(`${ok ? "ok   " : "FALHA"} ${nome}: ${mensagem || "aceito"}`)
}
if (falhas) process.exitCode = 1
