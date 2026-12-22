"use client";

import { useEffect, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { formatKyat } from "@/lib/utils";
import { Loader2, Gift, Eye, Ban, Printer, Copy, X } from "lucide-react";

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
  voidedAt?: string | null;
  voidReason?: string | null;
  createdBy?: string | null;
  createdAt: string;
};

type GiftCardEvent = {
  id: string;
  eventType: string;
  amount: number;
  receiptId: string | null;
  receiptNo: string | null;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
};

type GiftCardDetail = { card: GiftCard; events: GiftCardEvent[] };

export default function AdminGiftCardsPage() {
  const [cards, setCards] = useState<GiftCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [createdCard, setCreatedCard] = useState<GiftCard | null>(null);
  const [detail, setDetail] = useState<GiftCardDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [voidBusy, setVoidBusy] = useState(false);
  const [form, setForm] = useState({
    amount: "",
    purchaserName: "",
    purchaserEmail: "",
    paymentMethod: "cash",
    note: "",
  });

  const load = async () => {
    try {
      const res = await fetch("/api/gift-cards");
      const data = await res.json();
      if (data.success) setCards(data.data || []);
      else setError(data.error || "Could not load gift cards.");
    } catch {
      setError("Could not load gift cards.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- initial data fetch
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const amount = Math.round(Number(form.amount));
    if (!amount || amount <= 0) { setError("Amount must be a positive number (kyat)."); return; }
    if (form.purchaserEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.purchaserEmail.trim())) {
      setError("Purchaser email is invalid.");
      return;
    }
    if (form.purchaserName.trim() && !/^[\p{L}\p{M}\p{N} .,'-]+$/u.test(form.purchaserName.trim())) {
      setError("Purchaser name contains unsupported characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/gift-cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount,
          purchaserName: form.purchaserName.trim() || undefined,
          purchaserEmail: form.purchaserEmail.trim() || undefined,
          paymentMethod: form.paymentMethod || undefined,
          note: form.note.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!data.success) { setError(data.error || "Could not create gift card"); return; }
      setCreatedCard(data.data as GiftCard);
      setFlash(`Created gift card ${data.data.code} (${formatKyat(data.data.balance)})`);
      setTimeout(() => setFlash(null), 5000);
      setForm({ amount: "", purchaserName: "", purchaserEmail: "", paymentMethod: "cash", note: "" });
      await load();
    } catch {
      setError("Connection error.");
    } finally {
      setBusy(false);
    }
  }

  async function openDetail(id: string) {
    setDetailLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/gift-cards/${id}`);
      const data = await res.json();
      if (!data.success) { setError(data.error || "Could not load gift card"); return; }
      setDetail(data.data as GiftCardDetail);
      setVoidReason("");
    } catch {
      setError("Connection error.");
    } finally {
      setDetailLoading(false);
    }
  }

  async function voidOrExpireCard(action: "void" | "expire") {
    if (!detail) return;
    const reason = voidReason.trim();
    if (reason.length < 3) { setError("Reason is required (at least 3 characters)."); return; }
    setVoidBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/gift-cards/${detail.card.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason }),
      });
      const data = await res.json();
      if (!data.success) { setError(data.error || `Could not ${action} gift card`); return; }
      setDetail(data.data as GiftCardDetail);
      setFlash(`Gift card ${detail.card.code} ${action === "expire" ? "expired" : "voided"}.`);
      setTimeout(() => setFlash(null), 4000);
      await load();
    } catch {
      setError("Connection error.");
    } finally {
      setVoidBusy(false);
    }
  }

  function copyCode(code: string) {
    void navigator.clipboard?.writeText(code).catch(() => {});
    setFlash(`Copied ${code}`);
    setTimeout(() => setFlash(null), 2000);
  }

  function printCard(card: GiftCard) {
    const win = window.open("", "_blank", "width=480,height=640");
    if (!win) return;
    const safe = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    win.document.write(`<!doctype html><html><head><title>Gift Card ${safe(card.code)}</title>
      <style>body{font-family:ui-monospace,monospace;padding:32px;color:#111}
      .card{border:2px solid #111;padding:28px;max-width:360px;margin:0 auto;text-align:center}
      .brand{font-size:12px;letter-spacing:.25em;text-transform:uppercase;margin-bottom:18px}
      .code{font-size:28px;font-weight:700;letter-spacing:.12em;margin:18px 0}
      .amt{font-size:16px;margin-bottom:8px}.meta{font-size:11px;color:#444;margin-top:14px;line-height:1.6}
      @media print{button{display:none}}</style></head><body>
      <div class="card">
        <div class="brand">FutureBite Gift Card</div>
        <div class="amt">${formatKyat(card.originalAmount ?? card.balance)}</div>
        <div class="code">${safe(card.code)}</div>
        <div class="meta">Present this code at payment.<br/>Balance is redeemable until used or voided.
        ${card.purchaserName ? `<br/>For: ${safe(card.purchaserName)}` : ""}</div>
      </div>
      <p style="text-align:center;margin-top:18px"><button onclick="window.print()">Print</button></p>
      </body></html>`);
    win.document.close();
  }

  return (
    <AdminLayout>
      <div>
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl font-bold text-ivory">Gift Cards</h1>
            <p className="text-ivory-dim text-xs mt-1">Sell store credit, track balances, and audit redemptions.</p>
          </div>
        </div>

        {error && <div className="mb-4 p-3 bg-error/10 border border-error/30 text-error text-xs">{error}</div>}
        {flash && <div className="mb-4 p-3 bg-success/10 border border-success/30 text-success text-xs">{flash}</div>}

        {createdCard && (
          <div className="mb-6 bg-surface border border-gold/40 p-5">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div>
                <p className="text-[10px] tracking-[0.2em] uppercase text-gold mb-2">Gift card ready</p>
                <p className="text-3xl font-mono font-bold text-ivory tracking-wider">{createdCard.code}</p>
                <p className="text-ivory-muted text-sm mt-2">Balance: <span className="text-gold font-medium">{formatKyat(createdCard.balance)}</span></p>
                <p className="text-ivory-dim text-[11px] mt-1">Share this code with the purchaser. It can be redeemed at the POS.</p>
              </div>
              <div className="flex gap-2">
                <button onClick={() => copyCode(createdCard.code)} className="px-3 py-2 text-xs border border-border-light text-ivory-dim hover:border-gold hover:text-gold inline-flex items-center gap-2"><Copy size={13} />Copy code</button>
                <button onClick={() => printCard(createdCard)} className="px-3 py-2 text-xs border border-border-light text-ivory-dim hover:border-gold hover:text-gold inline-flex items-center gap-2"><Printer size={13} />Print</button>
                <button onClick={() => setCreatedCard(null)} className="px-3 py-2 text-xs border border-border-light text-ivory-dim hover:border-ivory hover:text-ivory inline-flex items-center gap-2"><X size={13} />Close</button>
              </div>
            </div>
          </div>
        )}

        <form onSubmit={create} className="bg-surface border border-border/50 p-4 mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-6 items-end">
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Amount (kyat)</span>
            <input value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} inputMode="numeric" className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none" placeholder="10000" />
          </label>
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Purchaser name</span>
            <input value={form.purchaserName} onChange={(e) => setForm((f) => ({ ...f, purchaserName: e.target.value }))} maxLength={100} className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none" placeholder="Optional" />
          </label>
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Purchaser email</span>
            <input type="email" value={form.purchaserEmail} onChange={(e) => setForm((f) => ({ ...f, purchaserEmail: e.target.value }))} maxLength={200} className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none" placeholder="Optional" />
          </label>
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Payment method</span>
            <select value={form.paymentMethod} onChange={(e) => setForm((f) => ({ ...f, paymentMethod: e.target.value }))} className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none">
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="qr">QR</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="block">
            <span className="block text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-1.5">Sale note</span>
            <input value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} maxLength={200} className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-sm focus:border-gold focus:outline-none" placeholder="Optional" />
          </label>
          <button type="submit" disabled={busy} className="btn-primary text-xs py-2.5 px-4 disabled:opacity-50 inline-flex items-center justify-center gap-2">
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Gift size={13} />}
            Sell gift card
          </button>
        </form>

        <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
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
                    <th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td className="px-4 py-6 text-ivory-dim text-sm" colSpan={7}>Loading…</td></tr>
                  ) : cards.length === 0 ? (
                    <tr><td className="px-4 py-6 text-ivory-dim text-sm" colSpan={7}>No gift cards yet.</td></tr>
                  ) : cards.map((c) => (
                    <tr key={c.id} className="border-b border-border/30 hover:bg-surface-elevated transition-colors">
                      <td className="px-4 py-3 text-ivory font-mono text-sm">{c.code}</td>
                      <td className="px-4 py-3 text-ivory-muted text-sm">{c.purchaserName || c.purchaserEmail || "—"}</td>
                      <td className="px-4 py-3 text-ivory-muted text-sm text-right tabular-nums">{formatKyat(c.originalAmount)}</td>
                      <td className="px-4 py-3 text-gold text-sm font-medium text-right tabular-nums">{formatKyat(c.balance)}</td>
                      <td className="px-4 py-3">
                        <span className={`text-[10px] uppercase tracking-wider ${c.status === "active" ? "text-success" : c.status === "voided" ? "text-error" : "text-ivory-dim"}`}>{c.status}</span>
                      </td>
                      <td className="px-4 py-3 text-ivory-dim text-xs">{c.createdAt ? new Date(c.createdAt).toLocaleDateString() : "—"}</td>
                      <td className="px-4 py-3 text-right">
                        <button onClick={() => void openDetail(c.id)} className="text-ivory-dim hover:text-gold inline-flex items-center gap-1 text-[11px]">
                          <Eye size={12} /> View
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-surface border border-border/50 p-4 min-h-[220px]">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-ivory">Card detail & audit</h2>
              {detailLoading && <Loader2 size={13} className="animate-spin text-ivory-dim" />}
            </div>
            {!detail ? (
              <p className="text-ivory-dim text-xs">Select a gift card to see sale/redemption/void history.</p>
            ) : (
              <div className="space-y-4">
                <div className="space-y-1 text-xs">
                  <p className="text-ivory font-mono text-base">{detail.card.code}</p>
                  <p className="text-ivory-dim">Status: <span className="text-ivory uppercase">{detail.card.status}</span></p>
                  <p className="text-ivory-dim">Balance: <span className="text-gold">{formatKyat(detail.card.balance)}</span> / {formatKyat(detail.card.originalAmount)}</p>
                  <p className="text-ivory-dim">Purchaser: <span className="text-ivory-muted">{detail.card.purchaserName || detail.card.purchaserEmail || "—"}</span></p>
                  <p className="text-ivory-dim">Sold by: <span className="text-ivory-muted">{detail.card.createdBy || "—"}</span></p>
                  {detail.card.voidReason && <p className="text-error/90">Void reason: {detail.card.voidReason}</p>}
                </div>

                <div>
                  <p className="text-[10px] tracking-[0.15em] uppercase text-ivory-dim mb-2">Audit history</p>
                  {detail.events.length === 0 ? (
                    <p className="text-ivory-dim text-xs">No events recorded.</p>
                  ) : (
                    <ul className="space-y-2">
                      {detail.events.map((ev) => (
                        <li key={ev.id} className="border border-border/30 p-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="uppercase tracking-wider text-[10px] text-ivory">{ev.eventType}</span>
                            <span className="text-ivory-dim">{ev.createdAt ? new Date(ev.createdAt).toLocaleString() : "—"}</span>
                          </div>
                          <p className="text-gold mt-1">{formatKyat(ev.amount)}</p>
                          <p className="text-ivory-dim mt-1">
                            {ev.createdBy ? `By ${ev.createdBy}` : "By system"}
                            {ev.receiptNo ? ` · Receipt ${ev.receiptNo}` : ev.receiptId ? ` · Receipt ${ev.receiptId}` : ""}
                          </p>
                          {ev.note && <p className="text-ivory-muted mt-1">{ev.note}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {detail.card.status === "active" && (
                  <div className="border-t border-border/40 pt-3 space-y-2">
                    <p className="text-[10px] tracking-[0.15em] uppercase text-ivory-dim">Void / expire card</p>
                    <input
                      value={voidReason}
                      onChange={(e) => setVoidReason(e.target.value)}
                      maxLength={300}
                      placeholder="Reason (required)"
                      className="w-full bg-bg border border-border-light text-ivory px-3 py-2 text-xs focus:border-gold focus:outline-none"
                    />
                    <div className="flex gap-2 flex-wrap">
                      <button
                        onClick={() => void voidOrExpireCard("void")}
                        disabled={voidBusy || voidReason.trim().length < 3}
                        className="px-3 py-2 text-xs border border-error/40 text-error hover:bg-error/10 disabled:opacity-50 inline-flex items-center gap-2"
                      >
                        {voidBusy ? <Loader2 size={12} className="animate-spin" /> : <Ban size={12} />}
                        Void gift card
                      </button>
                      <button
                        onClick={() => void voidOrExpireCard("expire")}
                        disabled={voidBusy || voidReason.trim().length < 3}
                        className="px-3 py-2 text-xs border border-border-light text-ivory-dim hover:border-gold hover:text-gold disabled:opacity-50 inline-flex items-center gap-2"
                      >
                        Expire gift card
                      </button>
                    </div>
                    <p className="text-[10px] text-ivory-dim">Voided/expired cards cannot be redeemed. This action is audited.</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
