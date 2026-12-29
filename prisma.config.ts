import "dotenv/config";
import path from "node:path";
import { defineConfig } from "prisma/config";

/**
 * Resolve a SQLite URL relative to the project root so the CLI and the runtime
 * driver adapter always open the exact same database file.
 */
function resolveDatabaseUrl(): string {
  const raw = process.env.DATABASE_URL?.trim() || "file:./dev.db";
  if (!raw.startsWith("file:")) return raw;

  const filePath = raw.slice("file:".length);
  if (filePath.startsWith("/") || path.isAbsolute(filePath)) return raw;

  return `file:${path.resolve(process.cwd(), filePath)}`;
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: resolveDatabaseUrl(),
  },
});
