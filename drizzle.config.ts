import { defineConfig } from "drizzle-kit"
import { carregarEnv } from "./scripts/env"

carregarEnv()

export default defineConfig({
  dialect: "postgresql",
  schema: "./app/lib/db/schema.ts",
  out: "./drizzle",
  // Migrations usam a conexão direta (sem pooler).
  dbCredentials: { url: process.env.DATABASE_URL_UNPOOLED ?? "" },
  strict: true,
})
