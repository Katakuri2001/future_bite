"use client";

import { useEffect, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { cn, formatPrice } from "@/lib/utils";

const statusColors: Record<string, string> = {
  pending: "bg-warning/20 text-warning",
  preparing: "bg-gold/20 text-gold",
  plating: "bg-accent text-ivory",
  ready: "bg-success/20 text-success",
  served: "bg-ivory-dim/20 text-ivory-dim",
  completed: "bg-ivory-dim/20 text-ivory-dim",
};

const DELIVERY_STATUSES = ["pending", "preparing", "out_for_delivery", "delivered", "failed", "cancelled"] as const;

interface AdminOrder {
  id: string;
  orderId: string;
  orderNumber: string;
  table: number | null;
  items: string;
  total: number;
  status: string;
  time: string;
  orderType: string;
  deliveryAddress: string | null;
  deliveryFee: number;
  deliveryStatus: string | null;
}

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await fetch("/api/admin/orders");
      const data = await res.json();
      if (data.success) setOrders(data.data);
    } catch {
      setError("Could not load orders.");
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data fetch
    void load();
  }, []);

  async function setDeliveryStatus(orderId: string, deliveryStatus: string) {
    setBusyId(orderId);
    setError(null);
    try {
      const res = await fetch("/api/admin/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, deliveryStatus }),
      });
      const data = await res.json();
      if (!data.success) { setError(data.error || "Could not update delivery status"); return; }
      await load();
    } catch {
      setError("Connection error.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <AdminLayout>
      <div>
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-xl font-bold text-ivory">Orders</h1>
        </div>
        {error && <div className="mb-4 p-3 bg-error/10 border border-error/30 text-error text-xs">{error}</div>}

        <div className="bg-surface border border-border/50 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border/50">
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Order</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Type / Table</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Items</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Total</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Status</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Delivery</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Elapsed</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.orderId || order.id} className="border-b border-border/30 hover:bg-surface-elevated transition-colors">
                    <td className="px-4 py-3 text-ivory font-mono text-sm">#{order.id}</td>
                    <td className="px-4 py-3 text-ivory text-sm">
                      <div>{order.orderType === "dine-in" ? `Table ${order.table ?? "—"}` : order.orderType}</div>
                      {order.deliveryAddress && <div className="text-ivory-dim text-[10px] max-w-[220px] truncate">{order.deliveryAddress}</div>}
                    </td>
                    <td className="px-4 py-3 text-ivory-muted text-sm max-w-xs truncate">{order.items}</td>
                    <td className="px-4 py-3 text-gold text-sm font-medium">{formatPrice(order.total)}</td>
                    <td className="px-4 py-3">
                      <span className={cn("text-[10px] uppercase tracking-wider px-2 py-1 inline-block", statusColors[order.status] || "bg-ivory-dim/20 text-ivory-dim")}>
                        {order.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {order.orderType === "delivery" ? (
                        <select
                          value={order.deliveryStatus || ""}
                          disabled={busyId === order.orderId}
                          onChange={(e) => void setDeliveryStatus(order.orderId, e.target.value)}
                          className="bg-bg border border-border-light text-ivory px-2 py-1.5 text-[11px] focus:border-gold focus:outline-none"
                          aria-label={`Delivery status for ${order.orderNumber}`}
                        >
                          <option value="">Set status…</option>
                          {DELIVERY_STATUSES.map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
                        </select>
                      ) : (
                        <span className="text-ivory-dim text-xs">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-ivory-dim text-sm font-mono">{order.time}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
