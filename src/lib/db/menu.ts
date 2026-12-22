import { getDB, notifyRealtime, safeJson, slugify } from "./shared";

export async function listCategories() {
  const { results } = await getDB()
    .prepare(
      "SELECT id, name, slug, description, display_order FROM categories WHERE is_active = 1 ORDER BY display_order ASC"
    )
    .all();
  return results.map((c: any) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    description: c.description,
    displayOrder: c.display_order,
  }));
}

export async function listDishes() {
  const { results } = await getDB()
    .prepare(
      "SELECT d.*, c.name as category, c.slug as category_slug FROM dishes d JOIN categories c ON c.id = d.category_id WHERE d.is_available = 1 ORDER BY d.display_order ASC, d.name ASC"
    )
    .all();
  return results.map((d: any) => ({
    id: d.id,
    name: d.name,
    slug: d.slug,
    description: d.description,
    price: d.price,
    category: d.category,
    categorySlug: d.category_slug,
    imageUrl: d.image_url,
    ingredients: safeJson(d.ingredients),
    allergens: safeJson(d.allergens),
    dietary: safeJson(d.dietary),
    isAvailable: d.is_available === 1,
    isFeatured: d.is_featured === 1,
    preparationTime: d.preparation_time,
  }));
}

export async function getAllDishes() {
  const { results } = await getDB()
    .prepare("SELECT d.*, c.name as category_name FROM dishes d LEFT JOIN categories c ON c.id = d.category_id")
    .all();
  return results.map((d: any) => ({
    id: d.id,
    name: d.name,
    slug: d.slug,
    description: d.description,
    price: d.price,
    category: d.category_name || "",
    categoryId: d.category_id,
    imageUrl: d.image_url,
    ingredients: safeJson(d.ingredients),
    allergens: safeJson(d.allergens),
    dietary: safeJson(d.dietary),
    isAvailable: d.is_available === 1,
    isFeatured: d.is_featured === 1,
    preparationTime: d.preparation_time,
    costPrice: d.cost_price,
    pointsValue: d.points_value,
    displayOrder: d.display_order,
    createdAt: d.created_at,
  }));
}

export async function getDishBySlug(slug: string) {
  const row = await getDB()
    .prepare("SELECT d.*, c.name as category, c.slug as category_slug FROM dishes d JOIN categories c ON c.id = d.category_id WHERE d.slug = ?")
    .bind(slug)
    .first<any>();
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    price: row.price,
    category: row.category,
    categorySlug: row.category_slug,
    imageUrl: row.image_url,
    ingredients: safeJson(row.ingredients),
    allergens: safeJson(row.allergens),
    dietary: safeJson(row.dietary),
    isAvailable: row.is_available === 1,
    isFeatured: row.is_featured === 1,
    preparationTime: row.preparation_time,
  };
}

export async function getDishById(id: string) {
  const row = await getDB()
    .prepare("SELECT d.*, c.name as category_name FROM dishes d LEFT JOIN categories c ON c.id = d.category_id WHERE d.id = ?")
    .bind(id)
    .first<any>();
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    price: row.price,
    category: row.category_name || "",
    categoryId: row.category_id,
    imageUrl: row.image_url,
    ingredients: safeJson(row.ingredients),
    allergens: safeJson(row.allergens),
    dietary: safeJson(row.dietary),
    isAvailable: row.is_available === 1,
    isFeatured: row.is_featured === 1,
    preparationTime: row.preparation_time,
    costPrice: row.cost_price,
    pointsValue: row.points_value,
    displayOrder: row.display_order,
  };
}

/** Fetch full rows for a set of dish ids (POS checkout price validation). */
/**
 * Resolve addons by id for checkout.
 *
 * The client sends ids and quantities only; every price comes from here, so a
 * tampered request cannot set its own amounts at the point of payment.
 */
export async function getAddonsByIds(ids: string[]): Promise<any[]> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return [];
  const placeholders = unique.map(() => "?").join(",");
  const { results } = await getDB()
    .prepare(
      `SELECT id, name, price, is_available FROM addons
        WHERE id IN (${placeholders}) AND is_available = 1`
    )
    .bind(...unique)
    .all<any>();
  return results.map((a: any) => ({
    id: a.id,
    name: a.name,
    price: a.price,
  }));
}

export async function getDishesByIds(ids: string[]): Promise<any[]> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return [];
  const placeholders = unique.map(() => "?").join(",");
  const { results } = await getDB()
    .prepare(`SELECT * FROM dishes WHERE id IN (${placeholders})`)
    .bind(...unique)
    .all<any>();
  return results.map((d: any) => ({
    id: d.id,
    name: d.name,
    slug: d.slug,
    description: d.description,
    price: d.price,
    categoryId: d.category_id,
    imageUrl: d.image_url,
    ingredients: safeJson(d.ingredients),
    allergens: safeJson(d.allergens),
    dietary: safeJson(d.dietary),
    isAvailable: d.is_available === 1,
    isFeatured: d.is_featured === 1,
    preparationTime: d.preparation_time,
  }));
}

export async function createDish(data: any): Promise<any> {
  const id = data.id || `dish-${Date.now()}`;
  await getDB()
    .prepare(
      `INSERT INTO dishes (id, branch_id, category_id, name, slug, description, price, image_url, ingredients, allergens, dietary, is_available, is_featured, preparation_time, cost_price, points_value, display_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      (typeof data.category_id === "string" && data.category_id) ||
        (typeof data.categoryId === "string" && data.categoryId) ||
        "cat-1",
      data.name,
      data.slug || slugify(data.name),
      data.description || "",
      parseInt(data.price) || 0,
      data.imageUrl || data.image_url || "",
      JSON.stringify(data.ingredients || []),
      JSON.stringify(data.allergens || []),
      JSON.stringify(data.dietary || []),
      data.isAvailable === undefined ? 1 : data.isAvailable ? 1 : 0,
      data.isFeatured === undefined ? 0 : data.isFeatured ? 1 : 0,
      parseInt(data.preparationTime) || 15,
      parseInt(data.costPrice) || 0,
      parseInt(data.pointsValue) || 0,
      parseInt(data.displayOrder) || 0
    )
    .run();
  return { id, ...data, createdAt: new Date().toISOString() };
}

export async function updateDish(id: string, updates: any): Promise<any> {
  const sets: string[] = [];
  const params: any[] = [];
  const map: Record<string, any> = {
    name: "name",
    description: "description",
    price: "price",
    isAvailable: "is_available",
    isFeatured: "is_featured",
    slug: "slug",
    category: "category_id",
    categoryId: "category_id",
    imageUrl: "image_url",
    ingredients: "ingredients",
    allergens: "allergens",
    dietary: "dietary",
    preparationTime: "preparation_time",
    costPrice: "cost_price",
    pointsValue: "points_value",
    displayOrder: "display_order",
  };
  for (const [key, col] of Object.entries(map)) {
    if (updates[key] !== undefined) {
      sets.push(`${col} = ?`);
      if (key === "isAvailable" || key === "isFeatured") {
        params.push(updates[key] ? 1 : 0);
      } else if (
        key === "ingredients" ||
        key === "allergens" ||
        key === "dietary"
      ) {
        params.push(JSON.stringify(updates[key] || []));
      } else {
        params.push(updates[key]);
      }
    }
  }
  if (sets.length === 0) return null;
  sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  params.push(id);
  await getDB()
    .prepare(`UPDATE dishes SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...params)
    .run();
  return getDishById(id);
}

/**
 * Remove a dish from the menu without destroying its history.
 *
 * A hard DELETE cannot work here: `order_items.menu_item_id` and
 * `menu_set_items.dish_id` both reference `dishes(id)` with no ON DELETE, and
 * `PRAGMA foreign_keys` is ON, so deleting any dish that has ever been ordered
 * fails with a FOREIGN KEY constraint error and the route returns a bare 500
 * while the dish silently remains.
 *
 * Soft-deleting keeps every past receipt and kitchen ticket intact — which is
 * what a receipt register needs — while removing the dish from the customer
 * menu, which `/api/menu` already does by filtering on `is_available`.
 *
 * Also detaches the dish from any menu set so a retired dish stops appearing
 * in current tasting menus.
 */
export async function deleteDish(id: string): Promise<boolean> {
  const result: any = await getDB().batch([
    getDB()
      .prepare(
        `UPDATE dishes SET is_available = 0,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE id = ?`
      )
      .bind(id),
    getDB()
      .prepare("DELETE FROM menu_set_items WHERE dish_id = ?")
      .bind(id),
  ]);

  // D1 batch results are per-statement; the UPDATE is first, so a miss shows
  // up as zero changes and the caller can report "not found" honestly.
  const changed = Number(result?.[0]?.meta?.changes ?? 0);
  return changed > 0;
}

// ---- Menu Sets (named sets of dishes — tasting menus / combos) ----
function decorateMenuSet(row: any, itemRows: any[]): any {
  const set = {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    price: row.price,
    imageUrl: row.image_url,
    isAvailable: row.is_available === 1,
    isFeatured: row.is_featured === 1,
    displayOrder: row.display_order,
    createdAt: row.created_at,
  };
  const computed = itemRows.reduce(
    (sum, e) => sum + (e.dish_price || 0) * (e.quantity || 1),
    0
  );
  return {
    ...set,
    items: itemRows.map((e) => ({
      dishId: e.dish_id,
      name: e.dish_name,
      quantity: e.quantity,
      price: e.dish_price,
      imageUrl: e.dish_image,
      displayOrder: e.display_order,
    })),
    computedPrice: computed,
    effectivePrice: set.price > 0 ? set.price : computed,
  };
}

export async function listMenuSets(): Promise<any[]> {
  const { results } = await getDB()
    .prepare("SELECT * FROM menu_sets ORDER BY display_order ASC, name ASC")
    .all<any>();
  if (results.length === 0) return [];
  // Attach item listings + computed prices.
  const ids = results.map((s) => s.id);
  const placeholders = ids.map(() => "?").join(",");
  const { results: items } = await getDB()
    .prepare(
      `SELECT msi.menu_set_id, msi.quantity, msi.display_order, d.id as dish_id, d.name as dish_name,
              d.price as dish_price, d.image_url as dish_image
       FROM menu_set_items msi
       JOIN dishes d ON d.id = msi.dish_id
       WHERE msi.menu_set_id IN (${placeholders})
       ORDER BY msi.display_order ASC`
    )
    .bind(...ids)
    .all<any>();
  const grouped: Record<string, any[]> = {};
  for (const it of items) {
    (grouped[it.menu_set_id] ||= []).push(it);
  }
  return results.map((s) => decorateMenuSet(s, grouped[s.id] || []));
}

export async function getMenuSetById(id: string): Promise<any | null> {
  const row = await getDB()
    .prepare("SELECT * FROM menu_sets WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!row) return null;
  const { results: items } = await getDB()
    .prepare(
      `SELECT msi.quantity, msi.display_order, d.id as dish_id, d.name as dish_name,
              d.price as dish_price, d.image_url as dish_image
       FROM menu_set_items msi
       JOIN dishes d ON d.id = msi.dish_id
       WHERE msi.menu_set_id = ?
       ORDER BY msi.display_order ASC`
    )
    .bind(id)
    .all<any>();
  return decorateMenuSet(row, items);
}

export async function createMenuSet(data: any): Promise<any> {
  const id = data.id || `set-${Date.now()}`;
  const slug = data.slug || slugify(data.name);
  await getDB()
    .prepare(
      `INSERT INTO menu_sets (id, branch_id, name, slug, description, price, image_url, is_available, is_featured, display_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      "default-branch",
      data.name,
      slug,
      data.description || "",
      parseInt(data.price) || 0,
      data.imageUrl || "",
      data.isAvailable === undefined ? 1 : data.isAvailable ? 1 : 0,
      data.isFeatured === undefined ? 0 : data.isFeatured ? 1 : 0,
      parseInt(data.displayOrder) || 0
    )
    .run();
  await replaceMenuSetItems(id, data.items || []);
  await notifyRealtime({ type: "menu" });
  return getMenuSetById(id);
}

export async function updateMenuSet(id: string, updates: any): Promise<any> {
  const current = await getDB()
    .prepare("SELECT * FROM menu_sets WHERE id = ?")
    .bind(id)
    .first<any>();
  if (!current) return null;
  const sets: string[] = [];
  const params: any[] = [];
  const map: Record<string, string> = {
    name: "name",
    slug: "slug",
    description: "description",
    price: "price",
    imageUrl: "image_url",
    isAvailable: "is_available",
    isFeatured: "is_featured",
    displayOrder: "display_order",
  };
  for (const [key, col] of Object.entries(map)) {
    if (updates[key] !== undefined) {
      sets.push(`${col} = ?`);
      params.push(
        key === "isAvailable" || key === "isFeatured"
          ? updates[key]
            ? 1
            : 0
          : updates[key]
      );
    }
  }
  if (sets.length > 0) {
    sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
    params.push(id);
    await getDB()
      .prepare(`UPDATE menu_sets SET ${sets.join(", ")} WHERE id = ?`)
      .bind(...params)
      .run();
  }
  if (updates.items !== undefined) {
    await replaceMenuSetItems(id, updates.items);
  }
  await notifyRealtime({ type: "menu" });
  return getMenuSetById(id);
}

async function replaceMenuSetItems(menuSetId: string, items: any[]): Promise<void> {
  const db = getDB();
  await db
    .prepare("DELETE FROM menu_set_items WHERE menu_set_id = ?")
    .bind(menuSetId)
    .run();
  if (items.length === 0) return;
  await db.batch(
    items.map((it: any, i: number) =>
      db
        .prepare(
          `INSERT INTO menu_set_items (id, menu_set_id, dish_id, quantity, display_order)
           VALUES (?, ?, ?, ?, ?)`
        )
        .bind(
          `msi-${menuSetId}-${i}`,
          menuSetId,
          it.dishId,
          parseInt(it.quantity) || 1,
          i
        )
    )
  );
}

export async function deleteMenuSet(id: string): Promise<boolean> {
  await getDB().prepare("DELETE FROM menu_sets WHERE id = ?").bind(id).run();
  await notifyRealtime({ type: "menu" });
  return true;
}

// ---- Tables ----
