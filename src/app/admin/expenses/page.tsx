"use client";

import { useEffect, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { formatKyat } from "@/lib/utils";
import { Loader2, Trash2 } from "lucide-react";

type Expense = {
  id: string;
  category: string;
  amount: number;
  description: string | null;
  date: string;
  createdBy: string | null;
  createdAt: string;
};

const CATEGORIES = ["rent", "utilities", "payroll", "marketing", "equipment", "maintenance", "other"] as const;

export default function AdminExpensesPage() {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    category: "other" as (typeof CATEGORIES)[number],
    amount: "",
    description: "",
    date: new Date().toISOString().slice(0, 10),
  });

  const load = async () => {
    try {
      const res = await fetch("/api/admin/expenses");
      const data = await res.json();
      if (data.success) setExpenses(data.data || []);
    } catch {
      setError("Could not load expenses.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- initial data fetch
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const amount = Number(form.amount);
    if (!amount || amount <= 0) { setError("Amount must be a positive number."); return; }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: form.category,
          amount: Math.round(amount),
          description: form.description || undefined,
          date: form.date,
        }),
      });
      const data = await res.json();
      if (!data.success) { setError(data.error || "Could not save expense"); return; }
      setForm((f) => ({ ...f, amount: "", description: "" }));
      await load();
    } catch {
      setError("Connection error.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/expenses?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = await res.json();
      if (!data.success) { setError(data.error || "Could not delete expense"); return; }
      await load();
    } catch {
      setError("Connection error.");
    } finally {
      setBusy(false);
    }
  }

  const total = expenses.reduce((s, x) => s + (x.amount || 0), 0);

  return (
    <AdminLayout>
      <div>
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl font-bold text-ivory">Expenses</h1>
            <p className="text-ivory-dim text-xs mt-1">Operating costs (not inventory). Total shown: {formatKyat(total)}</p>
          </div>
        </div>

        {error && <div className="mb-4 p-3 bg-error/10 border border-error/30 text-error text-xs">{error}</div>}

        <form onSubmit={create} className="bg-surface border border-border/50 p-4 mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Category</span>
            <select value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value as typeof CATEGORIES[number] }))} className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none">
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Amount (kyat)</span>
            <input value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} inputMode="numeric" className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none" placeholder="0" />
          </label>
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Date</span>
            <input type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none" />
          </label>
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Description</span>
            <input value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none" placeholder="Optional" />
          </label>
          <button type="submit" disabled={busy} className="btn-primary text-xs py-2.5 px-4 disabled:opacity-50 inline-flex items-center justify-center gap-2">
            {busy ? <Loader2 size={13} className="animate-spin" /> : null}
            Add expense
          </button>
        </form>

        <div className="bg-surface border border-border/50 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border/50">
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Date</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Category</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Description</th>
                  <th className="text-right text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">Amount</th>
                  <th className="text-left text-[10px] tracking-[0.1em] uppercase text-ivory-dim px-4 py-3">By</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td className="px-4 py-6 text-ivory-dim text-sm" colSpan={6}>Loading…</td></tr>
                ) : expenses.length === 0 ? (
                  <tr><td className="px-4 py-6 text-ivory-dim text-sm" colSpan={6}>No expenses recorded.</td></tr>
                ) : expenses.map((x) => (
                  <tr key={x.id} className="border-b border-border/30 hover:bg-surface-elevated transition-colors">
                    <td className="px-4 py-3 text-ivory-muted text-sm">{x.date}</td>
                    <td className="px-4 py-3 text-ivory text-sm capitalize">{x.category}</td>
                    <td className="px-4 py-3 text-ivory-dim text-sm">{x.description || "—"}</td>
                    <td className="px-4 py-3 text-gold text-sm font-medium text-right tabular-nums">{formatKyat(x.amount)}</td>
                    <td className="px-4 py-3 text-ivory-dim text-xs">{x.createdBy || "—"}</td>
                    <td className="px-4 py-3 text-right">
                      <button onClick={() => void remove(x.id)} disabled={busy} className="p-1.5 text-ivory-dim hover:text-error transition-colors disabled:opacity-50" aria-label={`Delete expense ${x.category}`}>
                        <Trash2 size={14} />
                      </button>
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
