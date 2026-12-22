import { getDB } from "./shared";
import { nextCounter } from "./counters";

export async function getAnalytics(): Promise<any> {
  const today = new Date().toISOString().slice(0, 10);
  const [resRows, orderRows, kitchenRow, revenueRow, recentOrders, coversRow, receiptsRow, lowStockRow] =
    await Promise.all([
      getDB()
        .prepare("SELECT COUNT(*) as c FROM reservations WHERE date = ?")
        .bind(today)
        .first<any>(),
      getDB()
        .prepare("SELECT COUNT(*) as c FROM orders WHERE created_at >= ?")
        .bind(today + "T00:00:00")
        .first<any>(),
      getDB()
        .prepare("SELECT COUNT(*) as c FROM kitchen_orders WHERE status IN ('pending', 'preparing', 'plating')")
        .first<any>(),
      getDB()
        .prepare("SELECT COALESCE(SUM(total), 0) as s, COALESCE(AVG(total), 0) as a FROM orders WHERE created_at >= ? AND status != 'cancelled'")
        .bind(today + "T00:00:00")
        .first<any>(),
      getDB()
        .prepare("SELECT oi.name, SUM(oi.quantity) as orders FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.status != 'cancelled' GROUP BY oi.name ORDER BY orders DESC LIMIT 5")
        .all<any>(),
      getDB()
        .prepare("SELECT COALESCE(SUM(capacity), 0) as s FROM tables WHERE status = 'seated'")
        .first<any>(),
      getDB()
        .prepare("SELECT COUNT(*) as c FROM receipts WHERE created_at >= ?")
        .bind(today + "T00:00:00")
        .first<any>(),
      getDB()
        .prepare("SELECT COUNT(*) as c FROM supplies WHERE current_stock < minimum_stock")
        .first<any>(),
    ]);

  // Weekly revenue from daily_sales
  // Weekly revenue is derived from receipts that actually exist, rather than
  // from `daily_sales`, which nothing ever wrote to — that chart was
  // permanently empty. Grouping paid receipts by day gives the same number
  // without a separate rollup table to keep in sync.
  const { results: weeklyRows } = await getDB()
    .prepare(
      `SELECT substr(COALESCE(paid_at, created_at), 1, 10) AS day,
              COALESCE(SUM(total), 0) AS revenue
         FROM receipts
        WHERE status = 'paid'
          AND COALESCE(paid_at, created_at) >= ?
        GROUP BY day
        ORDER BY day ASC
        LIMIT 7`
    )
    .bind(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10))
    .all<any>();
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const weeklyRevenue = (weeklyRows || []).map((w: any) => ({
    day: dayNames[new Date(w.day).getDay()],
    revenue: w.revenue,
  }));

  // Occupancy is real covers, not a fabricated formula: seated tables' capacity
  // divided by total table capacity. `currentCovers` below is the seated sum.
  const totalCapacity = await getDB()
    .prepare("SELECT COALESCE(SUM(capacity), 0) as s FROM tables")
    .first<any>();
  const occupancy =
    totalCapacity?.s && totalCapacity.s > 0
      ? Math.round(((coversRow?.s || 0) / totalCapacity.s) * 1000) / 10
      : 0;

  return {
    todayReservations: resRows?.c || 0,
    todayOrders: orderRows?.c || 0,
    todayReceipts: receiptsRow?.c || 0,
    currentCovers: coversRow?.s || 0,
    kitchenQueue: kitchenRow?.c || 0,
    revenue: revenueRow?.s || 0,
    averageOrderValue: Math.round(revenueRow?.a || 0),
    occupancy,
    lowStockCount: lowStockRow?.c || 0,
    popularDishes: (recentOrders?.results || []).map((d: any) => ({
      name: d.name,
      orders: d.orders,
    })),
    weeklyRevenue,
  };
}

// ---- Receipts (POS — E-receipts & physical receipts) ----

/**
 * POS checkout — one atomic D1 batch: paid+completed order, its items, and the
 * receipt. If any statement fails nothing is written (no orphaned paid orders).
 * Completed sales skip the kitchen queue (no `kitchen_orders` row, items are
 * `served` immediately) and the receipt number is generated from the `receipt`
 * counter inside the same call as the batch (self-seeding via nextCounter).
 */
