import { getDB } from "./shared";
import type { DbTable } from "./types";

export async function listTables(): Promise<DbTable[]> {
  const { results } = await getDB()
    .prepare("SELECT * FROM tables WHERE is_active = 1 ORDER BY number ASC")
    .all<any>();
  return results.map((t) => ({
    id: t.id,
    number: t.number,
    capacity: t.capacity,
    experience: t.experience,
    status: t.status,
    location: t.location || "",
    x: t.x || 0,
    y: t.y || 0,
    width: t.width || 80,
    height: t.height || 60,
  }));
}

export async function createTable(data: any): Promise<any> {
  const id = data.id || `tbl-${Date.now()}`;
  const number =
    data.number !== undefined && data.number !== null
      ? parseInt(data.number)
      : await nextTableNumber();
  await getDB()
    .prepare(
      `INSERT INTO tables (id, branch_id, number, capacity, experience, status, location, x, y, width, height, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .bind(
      id,
      "default-branch",
      number,
      parseInt(data.capacity) || 2,
      data.experience || "main",
      data.status || "available",
      data.location || "",
      data.x !== undefined ? parseInt(data.x) : 0,
      data.y !== undefined ? parseInt(data.y) : 0,
      data.width !== undefined ? parseInt(data.width) : 80,
      data.height !== undefined ? parseInt(data.height) : 60
    )
    .run();
  const created = await listTables();
  return created.find((t: any) => t.id === id) || { id, number, ...data };
}

export async function updateTable(id: string, updates: any): Promise<any> {
  const sets: string[] = [];
  const params: any[] = [];
  const map: Record<string, string> = {
    number: "number",
    capacity: "capacity",
    experience: "experience",
    status: "status",
    location: "location",
    x: "x",
    y: "y",
    width: "width",
    height: "height",
  };
  for (const [key, col] of Object.entries(map)) {
    if (updates[key] !== undefined) {
      sets.push(`${col} = ?`);
      params.push(updates[key]);
    }
  }
  if (sets.length === 0) return null;
  sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  params.push(id);
  await getDB()
    .prepare(`UPDATE tables SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...params)
    .run();
  const all = await listTables();
  return all.find((t: any) => t.id === id) || null;
}

export async function deleteTable(id: string): Promise<boolean> {
  await getDB()
    .prepare("UPDATE tables SET is_active = 0 WHERE id = ?")
    .bind(id)
    .run();
  return true;
}

async function nextTableNumber(): Promise<number> {
  const row = await getDB()
    .prepare("SELECT COALESCE(MAX(number), 0) as max FROM tables")
    .first<any>();
  return (row?.max || 0) + 1;
}

// ---- Counters ----
export async function setTableStatusByNumber(
  tableNumber: number | null | undefined,
  status: string
): Promise<void> {
  if (!tableNumber) return;
  try {
    await getDB()
      .prepare("UPDATE tables SET status = ? WHERE number = ?")
      .bind(status, tableNumber)
      .run();
  } catch {
    // Table may not exist (takeaway, deleted). Never fail the order path.
  }
}

