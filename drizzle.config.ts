import { defineConfig } from "drizzle-kit"
import { carregarEnvDoBanco } from "./scripts/env"

carregarEnvDoBanco()

export default defineConfig({
  dialect: "postgresql",
  schema: "./app/lib/db/schema.ts",
  out: "./drizzle",
  // Migrations usam a conexão direta (sem pooler).
  dbCredentials: { url: process.env.DATABASE_URL_UNPOOLED ?? "" },
  strict: true,
})
