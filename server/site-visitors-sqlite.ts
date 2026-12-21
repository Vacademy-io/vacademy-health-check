/**
 * A D1-shaped database on Node's built-in SQLite, so `pnpm dev` and the tests run the very same
 * SQL as production (server/site-visitors.ts).
 *
 * NODE ONLY. Imported by vite.config.ts (dev middleware) and tests/, never by
 * functions/[[route]].ts: the Pages Function uses the real D1 binding. `node:sqlite` is loaded
 * on first use rather than at the top of the file, so a build on an older Node (which only loads
 * vite.config.ts, and never calls this) is not affected.
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { SiteDb, SiteStatement } from "./site-visitors.ts";

export interface SqliteSiteDb extends SiteDb {
  close(): void;
}

/** Opens (and creates) a SQLite file, or ":memory:" for a throwaway database. */
export async function sqliteSiteDb(file: string): Promise<SqliteSiteDb> {
  const { DatabaseSync: Database } = await import("node:sqlite");
  const db: DatabaseSync = new Database(file);

  type Runnable = SiteStatement & { runNow(): { results: unknown[] } };
  const statement = (sql: string, values: SQLInputValue[] = []): Runnable => ({
    bind: (...next) => statement(sql, next),
    // `all` also runs statements that return no rows (they give an empty list), like D1's.
    runNow: () => ({ results: db.prepare(sql).all(...values) as unknown[] }),
    async all<T>() {
      return this.runNow() as { results: T[] };
    },
    async run() {
      return this.runNow();
    },
  });

  return {
    prepare: (sql) => statement(sql),
    // D1 runs a batch as one transaction; so does this.
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const out = statements.map((s) => (s as Runnable).runNow());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    close: () => db.close(),
  };
}
