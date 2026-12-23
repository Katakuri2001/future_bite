"use client";

import { useEffect, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { cn } from "@/lib/utils";
import type { Reservation } from "@/lib/types";
import { CheckCircle2, XCircle, Armchair, Flag, Ban, Loader2 } from "lucide-react";

type ReservationStatus = Reservation["status"];

const statusColors: Record<string, string> = {
  confirmed: "bg-success/20 text-success",
  pending: "bg-warning/20 text-warning",
  seated: "bg-gold/20 text-gold",
  cancelled: "bg-error/20 text-error",
  "no-show": "bg-ivory-dim/20 text-ivory-dim",
  completed: "bg-ivory-dim/20 text-ivory-dim",
};

type Action = {
  label: string;
  status: ReservationStatus;
  icon: typeof CheckCircle2;
  tone?: "danger";
};

function actionsFor(status: ReservationStatus): Action[] {
  switch (status) {
    case "pending":
      return [
        { label: "Confirm", status: "confirmed", icon: CheckCircle2 },
        { label: "Cancel", status: "cancelled", icon: XCircle, tone: "danger" },
        { label: "No-show", status: "no-show", icon: Ban, tone: "danger" },
      ];
    case "confirmed":
      return [
        { label: "Seat", status: "seated", icon: Armchair },
        { label: "Complete", status: "completed", icon: Flag },
        { label: "Cancel", status: "cancelled", icon: XCircle, tone: "danger" },
        { label: "No-show", status: "no-show", icon: Ban, tone: "danger" },
      ];
    case "seated":
      return [{ label: "Complete", status: "completed", icon: Flag }];
    default:
      return [];
  }
}

export default function AdminReservationsPage() {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await fetch("/api/admin/reservations");
      const data = await res.json();
      if (data.success) setReservations(data.data || []);
      else setError(data.error || "Could not load reservations.");
    } catch {
      setError("Could not load reservations.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- initial load
  }, []);

  async function applyStatus(reservation: Reservation, status: ReservationStatus, override = false) {
    setBusyId(reservation.id);
    setError(null);
    try {
      const res = await fetch(`/api/reservations/${reservation.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, override }),
      });
      const data = await res.json();

      if (!data.success && data.conflict && status === "seated" && !override) {
        const ok = window.confirm(
          `${data.error || "Table is occupied."}\n\nSeat ${reservation.customerName} at table ${reservation.tableNumber} anyway?`
        );
        if (ok) {
          await applyStatus(reservation, status, true);
        }
        return;
      }

      if (!data.success) {
        setError(data.error || "Could not update reservation.");
        return;
      }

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
          <div>
            <h1 className="text-xl font-bold text-ivory">Reservations</h1>
            <p className="text-ivory-dim text-xs mt-1">
              Manage the reservation lifecycle. Seating checks for table conflicts.
            </p>
          </div>
          <a href="/reserve" className="btn-primary text-xs py-2 px-4">New Reservation</a>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-error/10 border border-error/30 text-error text-xs">
            {error}
          </div>
        )}

        <div className="bg-surface border border-border/50 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border/50">
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Guest</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Date & Time</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Party</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Table</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Experience</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Status</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td className="px-4 py-6 text-ivory-dim text-sm" colSpan={7}>Loading…</td></tr>
                ) : reservations.length === 0 ? (
                  <tr><td className="px-4 py-6 text-ivory-dim text-sm" colSpan={7}>No reservations.</td></tr>
                ) : reservations.map((res) => {
                  const actions = actionsFor(res.status);
                  const busy = busyId === res.id;
                  return (
                    <tr key={res.id} className="border-b border-border/30 hover:bg-surface-elevated transition-colors">
                      <td className="px-4 py-3">
                        <p className="text-ivory text-sm">{res.customerName}</p>
                        <p className="text-ivory-dim text-xs">{res.customerEmail || "—"}</p>
                        {res.confirmationCode && (
                          <p className="text-ivory-dim/70 text-[10px] font-mono mt-0.5">{res.confirmationCode}</p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-ivory text-sm">
                          {new Date(res.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                        </p>
                        <p className="text-ivory-dim text-xs">{res.time}</p>
                      </td>
                      <td className="px-4 py-3 text-ivory text-sm">{res.partySize}</td>
                      <td className="px-4 py-3 text-ivory text-sm">{res.tableNumber}</td>
                      <td className="px-4 py-3 text-ivory text-sm capitalize">{res.experience}</td>
                      <td className="px-4 py-3">
                        <span className={cn("text-[10px] uppercase tracking-wider px-2 py-1 inline-block", statusColors[res.status] || "bg-ivory-dim/20 text-ivory-dim")}>
                          {res.status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {actions.length === 0 ? (
                          <span className="text-ivory-dim text-xs">—</span>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            {actions.map((action) => {
                              const Icon = action.icon;
                              return (
                                <button
                                  key={action.status}
                                  onClick={() => void applyStatus(res, action.status)}
                                  disabled={busy}
                                  className={cn(
                                    "inline-flex items-center gap-1 px-2.5 py-1.5 text-[10px] uppercase tracking-wider border transition-colors disabled:opacity-50",
                                    action.tone === "danger"
                                      ? "border-border-light text-ivory-dim hover:border-error hover:text-error"
                                      : "border-border-light text-ivory-dim hover:border-gold hover:text-gold"
                                  )}
                                  aria-label={`${action.label} reservation for ${res.customerName}`}
                                >
                                  {busy ? <Loader2 size={10} className="animate-spin" /> : <Icon size={10} />}
                                  {action.label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
