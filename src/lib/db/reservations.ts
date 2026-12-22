import { getDB, generateToken, notifyRealtime } from "./shared";
import { nextCounter } from "./counters";
import { setTableStatusByNumber } from "./tables";

export async function createReservation(data: any): Promise<any> {
  const counter = await nextCounter("reservation");
  const confirmationCode =
    data.confirmationCode || `FB-${new Date().getFullYear()}-${String(counter).padStart(4, "0")}`;
  const id = data.id || `res-${generateToken().slice(0, 8)}`;
  const tableNumber =
    data.tableNumber !== undefined ? data.tableNumber : data.table?.number || 1;
  const status = data.status || "confirmed";
  const reservation = {
    id,
    confirmationCode,
    customerName: data.customerName || data.name || "Guest",
    customerEmail: data.customerEmail || data.email || "",
    customerPhone: data.customerPhone || data.phone || "",
    date: data.date,
    time: data.time,
    partySize: data.partySize,
    tableNumber,
    experience: data.experience || "main",
    specialRequests: data.specialRequests || data.preferences?.join(", ") || "",
    preferences: data.preferences || [],
    status,
    createdAt: new Date().toISOString(),
  };
  await getDB()
    .prepare(
      `INSERT INTO reservations (id, branch_id, confirmation_code, customer_name, customer_email, customer_phone, date, time, party_size, table_number, experience, special_requests, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      confirmationCode,
      reservation.customerName,
      reservation.customerEmail,
      reservation.customerPhone,
      data.date,
      data.time,
      data.partySize,
      tableNumber,
      reservation.experience,
      reservation.specialRequests,
      status
    )
    .run();
  await notifyRealtime({ type: "reservations" });
  return reservation;
}

export async function listReservations(): Promise<any[]> {
  const { results } = await getDB()
    .prepare("SELECT * FROM reservations ORDER BY created_at DESC")
    .all<any>();
  return results.map((r: any) => ({
    id: r.id,
    confirmationCode: r.confirmation_code,
    customerName: r.customer_name,
    customerEmail: r.customer_email,
    customerPhone: r.customer_phone,
    date: r.date,
    time: r.time,
    partySize: r.party_size,
    tableNumber: r.table_number,
    experience: r.experience,
    specialRequests: r.special_requests,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function reservationsOn(date: string, time?: string): Promise<any[]> {
  // Filtering used to happen in JS over an unbounded `SELECT * FROM
  // reservations`, which scaled linearly with reservation count and was
  // trivially DoS-able on the public availability endpoint. Push it into SQL.
  const db = getDB();
  const params: any[] = [date];
  let sql = `SELECT * FROM reservations
              WHERE date = ? AND status NOT IN ('cancelled', 'no-show')`;
  if (time) {
    sql += " AND time = ?";
    params.push(time);
  }
  const { results } = await db.prepare(sql).bind(...params).all<any>();
  return (results || []).map((r: any) => ({
    id: r.id,
    branchId: r.branch_id,
    confirmationCode: r.confirmation_code,
    customerName: r.customer_name,
    customerEmail: r.customer_email,
    customerPhone: r.customer_phone,
    date: r.date,
    time: r.time,
    partySize: r.party_size,
    tableNumber: r.table_number,
    experience: r.experience,
    specialRequests: r.special_requests,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

// ---- Orders ----
/**
 * Flip a table's status. Best-effort: a missing table (walk-in, takeaway,
 * or a table that was deleted from the floor plan) must not break the order
 * path that called it.
 */
// ---- Waitlist ----

export async function joinWaitlist(data: {
  name: string;
  phone?: string;
  partySize: number;
  preferredTime?: string;
  experience?: string;
}): Promise<any> {
  const db = getDB();
  const id = `wl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await db
    .prepare(
      `INSERT INTO waitlist (id, branch_id, name, phone, party_size, preferred_time, experience, status)
       VALUES (?, 'default-branch', ?, ?, ?, ?, ?, 'waiting')`
    )
    .bind(
      id,
      data.name,
      data.phone || null,
      Math.max(1, Math.min(50, data.partySize || 2)),
      data.preferredTime || null,
      data.experience || "standard"
    )
    .run();
  return db.prepare("SELECT * FROM waitlist WHERE id = ?").bind(id).first<any>();
}

export async function listWaitlist(status?: string): Promise<any[]> {
  const db = getDB();
  const sql = status
    ? "SELECT * FROM waitlist WHERE status = ? ORDER BY created_at ASC"
    : "SELECT * FROM waitlist ORDER BY created_at ASC";
  const { results } = status
    ? await db.prepare(sql).bind(status).all<any>()
    : await db.prepare(sql).all<any>();
  return (results || []).map((r: any) => ({
    id: r.id,
    name: r.name,
    phone: r.phone,
    partySize: r.party_size,
    preferredTime: r.preferred_time,
    experience: r.experience,
    status: r.status,
    seatedTable: r.seated_table,
    seatedAt: r.seated_at,
    createdAt: r.created_at,
  }));
}

export async function seatWaitlistedGuest(
  id: string,
  tableNumber: number
): Promise<any | null> {
  const db = getDB();
  const row = await db
    .prepare("SELECT * FROM waitlist WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!row || row.status !== "waiting") return null;

  await db
    .prepare(
      `UPDATE waitlist SET status = 'seated', seated_table = ?,
              seated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?`
    )
    .bind(tableNumber, id)
    .run();

  await setTableStatusByNumber(tableNumber, "seated");
  return db.prepare("SELECT * FROM waitlist WHERE id = ?").bind(id).first<any>();
}

export async function cancelWaitlistEntry(id: string): Promise<any | null> {
  const db = getDB();
  const row = await db
    .prepare("SELECT * FROM waitlist WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!row || row.status !== "waiting") return null;

  await db
    .prepare(
      `UPDATE waitlist SET status = 'cancelled',
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ?`
    )
    .bind(id)
    .run();
  return db.prepare("SELECT * FROM waitlist WHERE id = ?").bind(id).first<any>();
}

// ---- Recipes (dish -> supply links) ----

