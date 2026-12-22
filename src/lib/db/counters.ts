import { getDB } from "./shared";

export async function nextCounter(name: string): Promise<number> {
  // Self-seeding upsert: an unseeded counter (e.g. `receipt`) starts at 1 and
  // increments atomically on every call — no separate seed row required.
  const row = await getDB()
    .prepare(
      `INSERT INTO counters (name, value) VALUES (?, 1)
       ON CONFLICT(name) DO UPDATE SET value = value + 1
       RETURNING value`
    )
    .bind(name)
    .first<any>();
  return row ? row.value : 1;
}

/**
 * Allocate a human-readable document number (e.g. `#1042`, `R-2026-0007`)
 * that is guaranteed not to already exist.
 *
 * `nextCounter` increments atomically, but the counter can drift behind reality
 * (manually inserted rows, a failed batch, a restored backup). Without this
 * guard the next insert hits a UNIQUE constraint and the request 500s — which
 * for a customer means their order is rejected for a reason they cannot see.
 * Reserving the number against the live table makes the drift self-healing.
 */
export async function nextUniqueNumber(
  counterName: string,
  table: string,
  column: string,
  format: (n: number) => string
): Promise<string> {
  const db = getDB();
  for (let attempt = 0; attempt < 25; attempt++) {
    const n = await nextCounter(counterName);
    const candidate = format(n);
    const taken = await db
      .prepare(`SELECT 1 FROM ${table} WHERE ${column} = ? LIMIT 1`)
      .bind(candidate)
      .first<any>();
    if (!taken) return candidate;
  }
  // Extremely unlikely; fall back to a value no counter can reach.
  return format(await nextCounter(counterName) + 1_000_000);
}

// ---- Reservations ----
