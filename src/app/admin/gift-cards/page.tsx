"use client";

import { useEffect, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { formatKyat } from "@/lib/utils";
import { Loader2, Gift } from "lucide-react";

type GiftCard = {
  id: string;
  code: string;
  balance: number;
  originalAmount: number;
  status: string;
  purchaserName: string | null;
  purchaserEmail: string | null;
  purchasedAt: string | null;
  redeemedAt: string | null;
  createdAt: string;
};

export default function AdminGiftCardsPage() {
  const [cards, setCards] = useState<GiftCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [form, setForm] = useState({ amount: "", purchaserName: "", purchaserEmail: "" });

  const load = async () => {
    try {
      const res = await fetch("/api/gift-cards");
      const data = await res.json();
      if (data.success) setCards(data.data || []);
    } catch {
      setError("Could not load gift cards.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data fetch
    void load();
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const amount = Math.round(Number(form.amount));
    if (!amount || amount <= 0) { setError("Amount must be a positive number (kyat)."); return; }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/gift-cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount,
          purchaserName: form.purchaserName || undefined,
          purchaserEmail: form.purchaserEmail || undefined,
        }),
      });
      const data = await res.json();
      if (!data.success) { setError(data.error || "Could not create gift card"); return; }
      setFlash(`Created gift card ${data.data.code} (${formatKyat(data.data.balance)})`);
      setTimeout(() => setFlash(null), 5000);
      setForm({ amount: "", purchaserName: "", purchaserEmail: "" });
      await load();
    } catch {
      setError("Connection error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminLayout>
      <div>
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl font-bold text-ivory">Gift Cards</h1>
            <p className="text-ivory-dim text-xs mt-1">Sell store credit and track balances.</p>
          </div>
        </div>

        {error && <div className="mb-4 p-3 bg-error/10 border border-error/30 text-error text-xs">{error}</div>}
        {flash && <div className="mb-4 p-3 bg-success/10 border border-success/30 text-success text-xs">{flash}</div>}

        <form onSubmit={create} className="bg-surface border border-border/50 p-4 mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Amount (kyat)</span>
            <input value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} inputMode="numeric" className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none" placeholder="10000" />
          </label>
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Purchaser name</span>
            <input value={form.purchaserName} onChange={(e) => setForm((f) => ({ ...f, purchaserName: e.target.value }))} className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none" placeholder="Optional" />
          </label>
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Purchaser email</span>
            <input type="email" value={form.purchaserEmail} onChange={(e) => setForm((f) => ({ ...f, purchaserEmail: e.target.value }))} className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none" placeholder="Optional" />
          </label>
          <button type="submit" disabled={busy} className="btn-primary text-xs py-2.5 px-4 disabled:opacity-50 inline-flex items-center justify-center gap-2">
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Gift size={13} />}
            Sell gift card
          </button>
        </form>

        <div className="bg-surface border border-border/50 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border/50">
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Code</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Purchaser</th>
                  <th className="text-right text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Original</th>
                  <th className="text-right text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Balance</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Status</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Created</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td className="px-4 py-6 text-ivory-dim text-sm" colSpan={6}>Loading…</td></tr>
                ) : cards.length === 0 ? (
                  <tr><td className="px-4 py-6 text-ivory-dim text-sm" colSpan={6}>No gift cards yet.</td></tr>
                ) : cards.map((c) => (
                  <tr key={c.id} className="border-b border-border/30 hover:bg-surface-elevated transition-colors">
                    <td className="px-4 py-3 text-ivory font-mono text-sm">{c.code}</td>
                    <td className="px-4 py-3 text-ivory-muted text-sm">{c.purchaserName || c.purchaserEmail || "—"}</td>
                    <td className="px-4 py-3 text-ivory-muted text-sm text-right tabular-nums">{formatKyat(c.originalAmount)}</td>
                    <td className="px-4 py-3 text-gold text-sm font-medium text-right tabular-nums">{formatKyat(c.balance)}</td>
                    <td className="px-4 py-3"><span className="text-[10px] uppercase tracking-wider text-ivory-dim">{c.status}</span></td>
                    <td className="px-4 py-3 text-ivory-dim text-xs">{c.createdAt ? new Date(c.createdAt).toLocaleDateString() : "—"}</td>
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
