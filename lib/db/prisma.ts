import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/lib/generated/prisma/client";

const globalForPrisma = globalThis as unknown as {
  __argusPrisma?: PrismaClient;
};

function createPrismaClient(): PrismaClient {
  const url = process.env.DATABASE_URL?.trim() || "file:./dev.db";
  // better-sqlite3 resolves relative "file:./..." URLs against process.cwd(),
  // which is the project root for `next dev` / `next start`.
  const adapter = new PrismaBetterSqlite3({ url });
  return new PrismaClient({ adapter });
}

export const prisma: PrismaClient =
  globalForPrisma.__argusPrisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.__argusPrisma = prisma;
}
