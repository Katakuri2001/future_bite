import { getDB } from "./shared";

export async function listStaff(): Promise<any[]> {
  const { results } = await getDB()
    .prepare("SELECT * FROM staff WHERE is_active = 1 ORDER BY name ASC")
    .all<any>();
  return results.map((s: any) => ({
    id: s.id,
    name: s.name,
    email: s.email,
    role: s.role,
    phone: s.phone,
    isActive: s.is_active === 1,
    shift: s.shift,
  }));
}

export async function createStaff(data: any): Promise<any> {
  const id = data.id || `staff-${Date.now()}`;
  await getDB()
    .prepare(
      `INSERT INTO staff (id, branch_id, name, email, role, phone, is_active, shift)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      data.name,
      data.email || "",
      data.role || "waiter",
      data.phone || "",
      data.isActive === undefined ? 1 : data.isActive ? 1 : 0,
      data.shift || "Evening"
    )
    .run();
  return { id, ...data, createdAt: new Date().toISOString() };
}

// ---- Inventory / Ingredients ----
