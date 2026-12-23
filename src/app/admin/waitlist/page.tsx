"use client";

import { useEffect, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { cn } from "@/lib/utils";
import { CheckCircle2, XCircle, Loader2 } from "lucide-react";

type WaitlistEntry = {
  id: string;
  name: string;
  phone: string | null;
  partySize: number;
  preferredTime: string | null;
  experience: string;
  status: string;
  seatedTable: number | null;
  seatedAt: string | null;
  createdAt: string;
};

const statusColors: Record<string, string> = {
  waiting: "bg-warning/20 text-warning",
  seated: "bg-success/20 text-success",
  cancelled: "bg-ivory-dim/20 text-ivory-dim",
};

function formatCreatedAt(value: string) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value || "—";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function AdminWaitlistPage() {
  const [entries, setEntries] = useState<WaitlistEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tableById, setTableById] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await fetch("/api/waitlist");
      const data = await res.json();
      if (data.success) setEntries(data.data || []);
      else setError(data.error || "Could not load waitlist.");
    } catch {
      setError("Could not load waitlist.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- initial load
  }, []);

  async function seat(id: string, override = false) {
    const tableNumber = Number(tableById[id]);
    if (!tableNumber || tableNumber < 1) {
      setError("Enter a table number to seat this guest.");
      return;
    }
    const entry = entries.find((e) => e.id === id);
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/waitlist/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "seat", tableNumber, override }),
      });
      const data = await res.json();
      if (!data.success && data.conflict && !override) {
        const ok = window.confirm(
          `${data.error || "Table is occupied."}\n\nSeat ${entry?.name || "this guest"} at table ${tableNumber} anyway?`
        );
        if (ok) {
          await seat(id, true);
        }
        return;
      }
      if (!data.success) {
        setError(data.error || "Could not seat guest");
        return;
      }
      await load();
    } catch {
      setError("Connection error.");
    } finally {
      setBusyId(null);
    }
  }

  async function cancel(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/waitlist/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error || "Could not cancel entry");
        return;
      }
      await load();
    } catch {
      setError("Connection error.");
    } finally {
      setBusyId(null);
    }
  }

  const waiting = entries.filter((e) => e.status === "waiting");

  return (
    <AdminLayout>
      <div>
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl font-bold text-ivory">Waitlist</h1>
            <p className="text-ivory-dim text-xs mt-1">
              {waiting.length} guest{waiting.length === 1 ? "" : "s"} waiting
            </p>
          </div>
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
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Party</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Arrived</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Preferred</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Status</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td className="px-4 py-6 text-ivory-dim text-sm" colSpan={6}>Loading…</td></tr>
                ) : entries.length === 0 ? (
                  <tr><td className="px-4 py-6 text-ivory-dim text-sm" colSpan={6}>No waitlist entries.</td></tr>
                ) : entries.map((e) => (
                  <tr key={e.id} className="border-b border-border/30 hover:bg-surface-elevated transition-colors">
                    <td className="px-4 py-3">
                      <p className="text-ivory text-sm">{e.name}</p>
                      <p className="text-ivory-dim text-xs">{e.phone || "No phone"}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-ivory text-sm">{e.partySize} guest{e.partySize === 1 ? "" : "s"}</p>
                      <p className="text-ivory-dim text-xs capitalize">{e.experience || "standard"}</p>
                    </td>
                    <td className="px-4 py-3 text-ivory-muted text-sm">{formatCreatedAt(e.createdAt)}</td>
                    <td className="px-4 py-3 text-ivory-muted text-sm">{e.preferredTime || "Any time"}</td>
                    <td className="px-4 py-3">
                      <span className={cn("text-[10px] uppercase tracking-wider px-2 py-1 inline-block", statusColors[e.status] || "bg-ivory-dim/20 text-ivory-dim")}>
                        {e.status}{e.seatedTable ? ` · T${e.seatedTable}` : ""}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {e.status === "waiting" ? (
                        <div className="flex items-center gap-2">
                          <input
                            value={tableById[e.id] || ""}
                            onChange={(ev) => setTableById((m) => ({ ...m, [e.id]: ev.target.value }))}
                            placeholder="Table #"
                            className="w-20 bg-bg border border-border-light text-ivory px-2 py-1.5 text-xs focus:border-gold focus:outline-none"
                            aria-label={`Table number for ${e.name}`}
                          />
                          <button
                            onClick={() => void seat(e.id)}
                            disabled={busyId === e.id}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[10px] uppercase tracking-wider border border-border-light text-ivory-dim hover:border-gold hover:text-gold transition-colors disabled:opacity-50"
                          >
                            {busyId === e.id ? <Loader2 size={10} className="animate-spin" /> : <CheckCircle2 size={10} />}
                            Seat
                          </button>
                          <button
                            onClick={() => void cancel(e.id)}
                            disabled={busyId === e.id}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[10px] uppercase tracking-wider border border-border-light text-ivory-dim hover:border-error hover:text-error transition-colors disabled:opacity-50"
                          >
                            <XCircle size={10} />
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <span className="text-ivory-dim text-xs">—</span>
                      )}
                    </td>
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
