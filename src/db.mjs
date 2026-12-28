import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
export function newDB() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('drizzle/0000_rooms.sql', 'utf8'));
  return {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      const op = (...params) => ({
        first: async () => stmt.get(...params) ?? null,
        run: async () => ({ meta: stmt.run(...params) }),
        bind: op,
      });
      return op();
    },
  };
}
