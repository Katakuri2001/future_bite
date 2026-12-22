"use client";

import { useEffect, useMemo, useState } from "react";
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
  createdAt?: string;
  orderType: string;
  deliveryAddress: string | null;
  deliveryFee: number;
  deliveryStatus: string | null;
  deliveryStatusUpdatedAt: string | null;
}

function fmtTimestamp(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString();
}

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<"all" | "delivery" | "dine-in" | "takeaway">("all");
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<string>("all");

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
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- initial data fetch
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

  const visible = useMemo(() => {
    return orders.filter((o) => {
      if (typeFilter !== "all" && o.orderType !== typeFilter) return false;
      if (typeFilter === "delivery" && deliveryStatusFilter !== "all") {
        return (o.deliveryStatus || "pending") === deliveryStatusFilter;
      }
      return true;
    });
  }, [orders, typeFilter, deliveryStatusFilter]);

  return (
    <AdminLayout>
      <div>
        <div className="flex items-center justify-between mb-6 gap-4 flex-wrap">
          <h1 className="text-xl font-bold text-ivory">Orders</h1>
          <div className="flex items-center gap-2 flex-wrap">
            {(["all", "delivery", "dine-in", "takeaway"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTypeFilter(t)}
                className={cn(
                  "px-3 py-1.5 text-[10px] uppercase tracking-wider border transition-colors",
                  typeFilter === t ? "bg-gold/20 text-gold border-gold/40" : "text-ivory-dim border-border/50 hover:text-ivory"
                )}
              >
                {t === "all" ? "All" : t}
              </button>
            ))}
          </div>
        </div>

        {typeFilter === "delivery" && (
          <div className="mb-4 flex items-center gap-2 flex-wrap">
            <span className="text-[10px] uppercase tracking-wider text-ivory-dim">Delivery status</span>
            <select
              value={deliveryStatusFilter}
              onChange={(e) => setDeliveryStatusFilter(e.target.value)}
              className="bg-bg border border-border-light text-ivory px-2 py-1.5 text-[11px] focus:border-gold focus:outline-none"
              aria-label="Filter delivery status"
            >
              <option value="all">All statuses</option>
              {DELIVERY_STATUSES.map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
            </select>
          </div>
        )}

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
                {visible.map((order) => (
                  <tr key={order.orderId || order.id} className="border-b border-border/30 hover:bg-surface-elevated transition-colors">
                    <td className="px-4 py-3 text-ivory font-mono text-sm">#{order.id}</td>
                    <td className="px-4 py-3 text-ivory text-sm">
                      <div>{order.orderType === "dine-in" ? `Table ${order.table ?? "—"}` : order.orderType}</div>
                      {order.deliveryAddress && <div className="text-ivory-dim text-[10px] max-w-[240px] truncate" title={order.deliveryAddress}>{order.deliveryAddress}</div>}
                      {order.orderType === "delivery" && <div className="text-ivory-dim text-[10px]">Fee: {formatPrice(order.deliveryFee || 0)}</div>}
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
                        <div className="space-y-1.5 min-w-[180px]">
                          <select
                            value={order.deliveryStatus || ""}
                            disabled={busyId === order.orderId}
                            onChange={(e) => void setDeliveryStatus(order.orderId, e.target.value)}
                            className="bg-bg border border-border-light text-ivory px-2 py-1.5 text-[11px] focus:border-gold focus:outline-none w-full"
                            aria-label={`Delivery status for ${order.orderNumber}`}
                          >
                            <option value="">Set status…</option>
                            {DELIVERY_STATUSES.map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
                          </select>
                          <div className="text-[10px] text-ivory-dim">
                            <span className="uppercase tracking-wider">{(order.deliveryStatus || "pending").replaceAll("_", " ")}</span>
                            <span className="ml-1">· {fmtTimestamp(order.deliveryStatusUpdatedAt)}</span>
                          </div>
                        </div>
                      ) : (
                        <span className="text-ivory-dim text-xs">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-ivory-dim text-sm font-mono">{order.time}</td>
                  </tr>
                ))}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-ivory-dim text-sm">No orders found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
