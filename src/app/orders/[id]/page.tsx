"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Loader2, AlertCircle, ArrowLeft, MapPin, Clock, Package } from "lucide-react";
import { formatKyat } from "@/lib/utils";

const STEPS = ["pending", "preparing", "out_for_delivery", "delivered"] as const;

function stepIndex(status: string | null): number {
  if (!status) return 0;
  const idx = STEPS.indexOf(status as any);
  if (idx >= 0) return idx;
  if (status === "failed" || status === "cancelled") return -1;
  return 0;
}

function fmt(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString();
}

export default function OrderTrackingPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<any>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/orders/${id}`);
        if (res.status === 401) { router.replace("/login"); return; }
        const json = await res.json();
        if (json.success) setOrder(json.data);
        else setError(json.error || "Order not found.");
      } catch {
        setError("Connection error. Please refresh.");
      } finally {
        setLoading(false);
      }
    })();
  }, [id, router]);

  if (loading) {
    return (
      <div className="min-h-screen bg-bg flex items-center justify-center gap-3 text-ivory-dim">
        <Loader2 size={18} className="animate-spin" />
        <span className="text-sm tracking-widest uppercase">Loading order</span>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="min-h-screen bg-bg flex items-center justify-center p-4">
        <div className="text-center">
          <AlertCircle size={28} className="text-error mx-auto mb-4" strokeWidth={1.5} />
          <p className="text-ivory-muted text-sm">{error || "Order not found."}</p>
          <Link href="/account" className="inline-block mt-4 text-gold text-sm hover:underline">Back to account</Link>
        </div>
      </div>
    );
  }

  const isDelivery = order.orderType === "delivery";
  const current = order.deliveryStatus || "pending";
  const idx = stepIndex(order.deliveryStatus);
  const isTerminalBad = current === "failed" || current === "cancelled";

  return (
    <div className="min-h-screen bg-bg py-16 px-4 pb-24">
      <div className="container-narrow mx-auto max-w-3xl">
        <Link href="/account" className="inline-flex items-center gap-2 text-ivory-dim hover:text-gold text-xs tracking-widest uppercase mb-8">
          <ArrowLeft size={14} /> Back to account
        </Link>

        <p className="text-label mb-3">Order tracking</p>
        <h1 className="text-display-md text-ivory mb-2">{order.orderNumber}</h1>
        <p className="text-ivory-dim text-sm mb-10">Placed {fmt(order.createdAt)}</p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <section className="bg-surface border border-border/50 p-6">
            <div className="flex items-center gap-2 mb-4">
              <Package size={16} className="text-gold" />
              <h2 className="text-display text-lg text-ivory">Delivery status</h2>
            </div>

            {isDelivery ? (
              <>
                <p className="text-sm text-ivory mb-4">
                  Current status: <span className="text-gold uppercase tracking-wider text-xs">{String(current).replaceAll("_", " ")}</span>
                </p>

                {isTerminalBad ? (
                  <div className="p-3 border border-error/30 bg-error/5 text-error text-sm">
                    This delivery was {current}.
                  </div>
                ) : (
                  <ol className="space-y-3">
                    {STEPS.map((step, i) => {
                      const done = idx >= i;
                      const active = idx === i;
                      return (
                        <li key={step} className="flex items-center gap-3">
                          <span className={cnDot(done, active)} />
                          <span className={done ? "text-ivory text-sm" : "text-ivory-dim text-sm"}>
                            {step.replaceAll("_", " ")}
                          </span>
                          {active && <span className="text-[10px] uppercase tracking-wider text-gold ml-auto">Current</span>}
                        </li>
                      );
                    })}
                  </ol>
                )}

                <div className="mt-6 pt-4 border-t border-border/40 space-y-2 text-sm">
                  <div className="flex items-start gap-2 text-ivory-dim">
                    <Clock size={14} className="mt-0.5 shrink-0" />
                    <span>Last updated: <span className="text-ivory">{fmt(order.deliveryStatusUpdatedAt || order.updatedAt)}</span></span>
                  </div>
                  <div className="flex items-start gap-2 text-ivory-dim">
                    <MapPin size={14} className="mt-0.5 shrink-0" />
                    <span>Deliver to: <span className="text-ivory">{order.deliveryAddress || "—"}</span></span>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-ivory-dim text-sm">This order is {order.orderType}. Delivery tracking is available for delivery orders.</p>
            )}
          </section>

          <section className="bg-surface border border-border/50 p-6">
            <h2 className="text-display text-lg text-ivory mb-4">Order summary</h2>
            <div className="space-y-2 text-sm">
              <Row label="Order type" value={order.orderType} />
              <Row label="Payment" value={order.paymentStatus} />
              <Row label="Subtotal" value={formatKyat(order.subtotal)} />
              {order.discount > 0 && <Row label="Discount" value={`-${formatKyat(order.discount)}`} />}
              <Row label="Tax" value={formatKyat(order.tax)} />
              <Row label="Service charge" value={formatKyat(order.serviceCharge)} />
              <Row label="Delivery fee" value={formatKyat(order.deliveryFee || 0)} />
              <div className="border-t border-border/40 pt-2 flex justify-between text-ivory font-medium">
                <span>Total</span>
                <span className="text-gold">{formatKyat(order.total)}</span>
              </div>
            </div>

            {order.items?.length > 0 && (
              <div className="mt-6 pt-4 border-t border-border/40">
                <p className="text-ivory-dim text-xs tracking-widest uppercase mb-3">Items</p>
                <ul className="space-y-1.5">
                  {order.items.map((it: any, i: number) => (
                    <li key={i} className="flex justify-between text-sm text-ivory-dim">
                      <span>{it.quantity} × {it.name}</span>
                      <span className="tabular-nums">{formatKyat(it.price * it.quantity)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-ivory-dim">
      <span>{label}</span>
      <span className="text-ivory">{value}</span>
    </div>
  );
}

function cnDot(done: boolean, active: boolean): string {
  const base = "inline-block w-2.5 h-2.5 rounded-full border";
  if (active) return `${base} bg-gold border-gold`;
  if (done) return `${base} bg-gold/40 border-gold/40`;
  return `${base} bg-transparent border-ivory-dim/40`;
}
