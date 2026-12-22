import { getDB, notifyRealtime } from "./shared";

export async function getRecipe(dishId: string): Promise<any[]> {
  const db = getDB();
  const { results } = await db
    .prepare(
      `SELECT ds.supply_id, ds.quantity, s.name, s.unit, s.current_stock
         FROM dish_supplies ds
         JOIN supplies s ON s.id = ds.supply_id
        WHERE ds.dish_id = ?`
    )
    .bind(dishId)
    .all<any>();
  return (results || []).map((r: any) => ({
    supplyId: r.supply_id,
    name: r.name,
    unit: r.unit,
    quantity: r.quantity,
    currentStock: r.current_stock,
  }));
}

export async function setRecipe(
  dishId: string,
  supplies: { supplyId: string; quantity: number }[]
): Promise<void> {
  const db = getDB();
  const statements = [
    db.prepare("DELETE FROM dish_supplies WHERE dish_id = ?").bind(dishId),
    ...supplies.map((s) =>
      db
        .prepare(
          "INSERT INTO dish_supplies (dish_id, supply_id, quantity) VALUES (?, ?, ?)"
        )
        .bind(dishId, s.supplyId, s.quantity)
    ),
  ];
  await db.batch(statements);
}

/**
 * Decrement stock for every dish in a paid order, using the recipe links.
 *
 * A dish with no recipe decrements nothing — the feature is opt-in, so
 * existing catalogues keep working unchanged. Each movement is logged as a
 * `usage` transaction with the order number as its reference, so the stock
 * ledger stays auditable.
 */
export async function decrementStockForOrder(
  orderId: string,
  orderNumber?: string
): Promise<void> {
  const db = getDB();
  const { results: items } = await db
    .prepare("SELECT menu_item_id, quantity FROM order_items WHERE order_id = ?")
    .bind(orderId)
    .all<any>();

  if (!items || items.length === 0) return;

  // Collect the recipe lines for every dish in this order.
  const dishIds = [...new Set(items.map((i: any) => i.menu_item_id))];
  const placeholders = dishIds.map(() => "?").join(",");
  const { results: recipes } = await db
    .prepare(
      `SELECT dish_id, supply_id, quantity FROM dish_supplies
        WHERE dish_id IN (${placeholders})`
    )
    .bind(...dishIds)
    .all<any>();

  if (!recipes || recipes.length === 0) return;

  const recipeByDish = new Map<string, { supplyId: string; quantity: number }[]>();
  for (const r of recipes) {
    if (!recipeByDish.has(r.dish_id)) recipeByDish.set(r.dish_id, []);
    recipeByDish.get(r.dish_id)!.push({
      supplyId: r.supply_id,
      quantity: r.quantity,
    });
  }

  // Aggregate the total quantity to remove per supply, across all dishes.
  const toRemove = new Map<string, number>();
  for (const item of items) {
    const recipe = recipeByDish.get(item.menu_item_id);
    if (!recipe) continue;
    for (const line of recipe) {
      const current = toRemove.get(line.supplyId) || 0;
      toRemove.set(line.supplyId, current + line.quantity * item.quantity);
    }
  }

  if (toRemove.size === 0) return;

  const statements: any[] = [];
  for (const [supplyId, qty] of toRemove) {
    statements.push(
      db
        .prepare(
          `UPDATE supplies SET current_stock = current_stock - ?,
                  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id = ?`
        )
        .bind(qty, supplyId)
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO supply_transactions (id, branch_id, supply_id, type, quantity, total_cost, reference, notes, created_by)
           VALUES (?, 'default-branch', ?, 'usage', ?, 0, ?, ?, 'system')`
        )
        .bind(
          `tx-${Date.now()}-${supplyId}`,
          supplyId,
          -qty,
          orderNumber || orderId,
          `Auto-decremented by paid order ${orderNumber || orderId}`
        )
    );
  }

  await db.batch(statements);

  // A dish whose recipe depends on a supply that just ran out is no longer
  // sellable. Mark it unavailable so it drops off the customer menu and the
  // kitchen cannot keep plating it. A dish with no recipe is unaffected.
  await autoHideSoldOutDishes();
}

/**
 * Mark any dish unavailable when one of its recipe supplies has run out.
 *
 * Runs after stock decrement. Dishes with no recipe link are never touched,
 * so the feature is opt-in and backward-compatible.
 */
export async function autoHideSoldOutDishes(): Promise<void> {
  const db = getDB();
  const { results } = await db
    .prepare(
      `SELECT DISTINCT ds.dish_id
         FROM dish_supplies ds
         JOIN supplies s ON s.id = ds.supply_id
        WHERE s.current_stock <= 0`
    )
    .all<any>();

  if (!results || results.length === 0) return;

  const placeholders = results.map(() => "?").join(",");
  await db
    .prepare(
      `UPDATE dishes SET is_available = 0,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id IN (${placeholders}) AND is_available = 1`
    )
    .bind(...results.map((r: any) => r.dish_id))
    .run();
}

// ---- Expenses ----

export async function listExpenses(opts: { from?: string; to?: string } = {}): Promise<any[]> {
  const db = getDB();
  const params: any[] = [];
  let sql = "SELECT * FROM expenses WHERE 1=1";
  if (opts.from) { sql += " AND date >= ?"; params.push(opts.from); }
  if (opts.to) { sql += " AND date <= ?"; params.push(opts.to); }
  sql += " ORDER BY date DESC, created_at DESC";
  const { results } = await db.prepare(sql).bind(...params).all<any>();
  return (results || []).map((r: any) => ({
    id: r.id,
    category: r.category,
    amount: r.amount,
    description: r.description,
    date: r.date,
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));
}

export async function createExpense(data: {
  category: string;
  amount: number;
  description?: string;
  date: string;
  createdBy?: string;
}): Promise<any> {
  const db = getDB();
  const id = `exp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await db
    .prepare(
      `INSERT INTO expenses (id, branch_id, category, amount, description, date, created_by)
       VALUES (?, 'default-branch', ?, ?, ?, ?, ?)`
    )
    .bind(id, data.category, data.amount, data.description || null, data.date, data.createdBy || null)
    .run();
  return db.prepare("SELECT * FROM expenses WHERE id = ?").bind(id).first<any>();
}

export async function deleteExpense(id: string): Promise<boolean> {
  const db = getDB();
  const result: any = await db
    .prepare("DELETE FROM expenses WHERE id = ?")
    .bind(id)
    .run();
  return (result?.meta?.changes ?? 0) > 0;
}

export async function listSupplies(): Promise<any[]> {
  const { results } = await getDB()
    .prepare("SELECT * FROM supplies ORDER BY name ASC")
    .all<any>();
  return results.map((s: any) => ({
    id: s.id,
    name: s.name,
    unit: s.unit,
    currentStock: s.current_stock,
    minimumStock: s.minimum_stock,
    cost: s.cost,
    supplier: s.supplier,
    status: s.status,
    lastUpdated: s.last_updated,
  }));
}

export async function createSupply(data: any): Promise<any> {
  const id = data.id || `sup-${Date.now()}`;
  const currentStock = parseFloat(data.currentStock) || 0;
  const minimumStock = parseFloat(data.minimumStock) || 0;
  const stockStatus =
    currentStock <= 0
      ? "critical"
      : currentStock <= minimumStock
      ? "low"
      : "healthy";
  await getDB()
    .prepare(
      `INSERT INTO supplies (id, branch_id, name, unit, current_stock, minimum_stock, cost, supplier, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      data.name,
      data.unit || "pcs",
      currentStock,
      minimumStock,
      parseFloat(data.cost) || 0,
      data.supplier || "",
      stockStatus
    )
    .run();
  if (data.notes || currentStock > 0) {
    await logSupplyTransaction(
      id,
      data.initialType || "adjustment",
      currentStock,
      data.cost,
      data.notes || "Initial stock"
    );
  }
  return { id, ...data, currentStock, minimumStock, status: stockStatus };
}

export async function updateSupply(id: string, updates: any): Promise<any> {
  const sets: string[] = [];
  const params: any[] = [];
  const map: Record<string, string> = {
    name: "name",
    unit: "unit",
    supplier: "supplier",
    cost: "cost",
    minimumStock: "minimum_stock",
    currentStock: "current_stock",
    status: "status",
  };
  for (const [key, col] of Object.entries(map)) {
    if (updates[key] !== undefined) {
      sets.push(`${col} = ?`);
      params.push(updates[key]);
    }
  }
  if (sets.length === 0) return null;
  sets.push("last_updated = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  params.push(id);
  await getDB()
    .prepare(`UPDATE supplies SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...params)
    .run();
  await ensureSupplyStatus(id);
  const all = await listSupplies();
  return all.find((s: any) => s.id === id) || null;
}

export async function deleteSupply(id: string): Promise<boolean> {
  await getDB().prepare("DELETE FROM supplies WHERE id = ?").bind(id).run();
  return true;
}

export async function adjustSupplyStock(
  id: string,
  delta: number,
  type: string,
  notes = "",
  createdBy = ""
): Promise<any> {
  const current = await getDB()
    .prepare("SELECT * FROM supplies WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!current) return null;
  const newStock = Math.max(0, (current.current_stock || 0) + delta);
  await getDB()
    .prepare(
      `UPDATE supplies SET current_stock = ?, status = ?, last_updated = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`
    )
    .bind(
      newStock,
      newStock <= 0 ? "critical" : newStock <= (current.minimum_stock || 0) ? "low" : "healthy",
      id
    )
    .run();
  await logSupplyTransaction(
    id,
    type,
    delta,
    current.cost,
    notes,
    createdBy
  );
  const all = await listSupplies();
  return all.find((s: any) => s.id === id) || { id, currentStock: newStock };
}

export async function logSupplyTransaction(
  supplyId: string,
  type: string,
  quantity: number,
  unitCost = 0,
  notes = "",
  createdBy = ""
): Promise<any> {
  const id = `txn-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const record = {
    id,
    supplyId,
    type,
    quantity,
    unitCost,
    totalCost: parseFloat(unitCost.toString()) * Math.abs(parseFloat(quantity.toString()) || 0),
    notes,
    createdBy,
    createdAt: new Date().toISOString(),
  };
  await getDB()
    .prepare(
      `INSERT INTO supply_transactions (id, branch_id, supply_id, type, quantity, unit_cost, total_cost, reference, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      supplyId,
      type,
      quantity,
      record.unitCost,
      record.totalCost,
      "",
      notes,
      createdBy
    )
    .run();
  return record;
}

export async function listSupplyTransactions(supplyId?: string): Promise<any[]> {
  const sql = supplyId
    ? "SELECT * FROM supply_transactions WHERE supply_id = ? ORDER BY created_at DESC"
    : "SELECT * FROM supply_transactions ORDER BY created_at DESC";
  const { results } = supplyId
    ? await getDB().prepare(sql).bind(supplyId).all<any>()
    : await getDB().prepare(sql).all<any>();
  return results.map((t: any) => ({
    id: t.id,
    supplyId: t.supply_id,
    type: t.type,
    quantity: t.quantity,
    unitCost: t.unit_cost,
    totalCost: t.total_cost,
    notes: t.notes,
    createdBy: t.created_by,
    createdAt: t.created_at,
  }));
}


async function ensureSupplyStatus(id: string): Promise<void> {
  const row = await getDB()
    .prepare("SELECT * FROM supplies WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!row) return;
  const status =
    (row.current_stock || 0) <= 0
      ? "critical"
      : (row.current_stock || 0) <= (row.minimum_stock || 0)
      ? "low"
      : "healthy";
  if (row.status !== status) {
    await getDB()
      .prepare("UPDATE supplies SET status = ? WHERE id = ?")
      .bind(status, id)
      .run();
  }
}

// ---- Analytics ----
