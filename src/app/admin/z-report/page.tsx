"use client";

import { useEffect, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { formatKyat } from "@/lib/utils";
import { Printer, RefreshCw } from "lucide-react";

type ZReport = {
  date: string;
  summary: {
    receipts: number;
    paidReceipts: number;
    grossSales: number;
    giftCardSales: number;
    giftCardSalesCount: number;
    totalRefunds: number;
    totalSales: number;
    totalTips: number;
    totalExpenses: number;
    net: number;
  };
  payments: {
    cash: { count: number; total: number; tips: number };
    card: number;
    qr: number;
    giftCard: number;
  };
  refunds: Array<{ id: string; orderId: string; receiptId: string | null; amount: number; reason: string | null; createdBy: string | null; createdAt: string }>;
  giftCardSales: { count: number; total: number; items: Array<{ id: string; giftCardId: string; amount: number; note: string | null; createdBy: string | null; createdAt: string }> };
  expenses: { total: number; byCategory: Record<string, number> };
};

export default function AdminZReportPage() {
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [report, setReport] = useState<ZReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async (d: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/z-report?date=${encodeURIComponent(d)}`);
      const data = await res.json();
      if (!data.success) { setError(data.error || "Could not load Z report"); setReport(null); return; }
      setReport(data.data as ZReport);
    } catch {
      setError("Could not load Z report.");
      setReport(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(date); }, [date]); // eslint-disable-line react-hooks/set-state-in-effect -- load on date change

  const s = report?.summary;

  return (
    <AdminLayout>
      <div>
        <div className="flex items-start justify-between gap-4 mb-6 flex-wrap print:hidden">
          <div>
            <h1 className="text-xl font-bold text-ivory">Z-Report (Close of Day)</h1>
            <p className="text-ivory-dim text-xs mt-1">Sales, payments, refunds, and expenses for a business day.</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <input
              type="date"
              value={date}
              max={today}
              onChange={(e) => setDate(e.target.value)}
              className="bg-bg border border-border-light text-ivory px-3 py-2 text-xs focus:border-gold focus:outline-none [color-scheme:dark]"
              aria-label="Report date"
            />
            <button onClick={() => void load(date)} className="px-3 py-2 text-xs border border-border-light text-ivory-dim hover:border-gold hover:text-gold inline-flex items-center gap-2">
              <RefreshCw size={13} /> Refresh
            </button>
            <button onClick={() => window.print()} className="px-3 py-2 text-xs border border-border-light text-ivory-dim hover:border-gold hover:text-gold inline-flex items-center gap-2">
              <Printer size={13} /> Print
            </button>
          </div>
        </div>

        {error && <div className="mb-4 p-3 bg-error/10 border border-error/30 text-error text-xs print:hidden">{error}</div>}

        <div className="bg-surface border border-border/50 p-6 print:border-black print:bg-white print:text-black print:p-0">
          <div className="mb-6 border-b border-border/40 pb-4 print:border-black/30">
            <p className="text-[10px] tracking-[0.25em] uppercase text-gold print:text-black">FutureBite</p>
            <h2 className="text-lg font-bold text-ivory print:text-black mt-1">Z-Report</h2>
            <p className="text-ivory-dim text-sm mt-1 print:text-black/70">Date: <span className="text-ivory print:text-black font-medium">{report?.date || date}</span></p>
            <p className="text-ivory-dim text-[11px] mt-1 print:text-black/60">Generated: {new Date().toLocaleString()}</p>
          </div>

          {loading ? (
            <p className="text-ivory-dim text-sm">Loading…</p>
          ) : !report || !s ? (
            <p className="text-ivory-dim text-sm">No report data.</p>
          ) : (
            <div className="space-y-6">
              <section>
                <h3 className="text-[10px] tracking-[0.2em] uppercase text-ivory-dim print:text-black/70 mb-3">Summary</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    ["Receipts issued", String(s.receipts)],
                    ["Paid receipts", String(s.paidReceipts)],
                    ["Gross sales (receipts)", formatKyat(s.grossSales)],
                    ["Refunds", formatKyat(s.totalRefunds)],
                    ["Net sales (receipts − refunds)", formatKyat(s.totalSales)],
                    ["Gift card sales collected (excluded)", formatKyat(s.giftCardSales)],
                    ["Tips", formatKyat(s.totalTips)],
                    ["Expenses", formatKyat(s.totalExpenses)],
                    ["Net (sales + tips − expenses)", formatKyat(s.net)],
                  ].map(([label, value]) => (
                    <div key={label} className="border border-border/30 p-3 print:border-black/20">
                      <p className="text-[10px] uppercase tracking-wider text-ivory-dim print:text-black/60">{label}</p>
                      <p className="text-ivory print:text-black font-semibold mt-1 tabular-nums">{value}</p>
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <h3 className="text-[10px] tracking-[0.2em] uppercase text-ivory-dim print:text-black/70 mb-3">Payments</h3>
                <table className="w-full text-sm">
                  <tbody>
                    <tr className="border-b border-border/20 print:border-black/10"><td className="py-2 text-ivory-muted print:text-black/80">Cash ({report.payments.cash.count} payments)</td><td className="py-2 text-right text-ivory print:text-black tabular-nums">{formatKyat(report.payments.cash.total)}</td></tr>
                    <tr className="border-b border-border/20 print:border-black/10"><td className="py-2 text-ivory-muted print:text-black/80">Cash tips</td><td className="py-2 text-right text-ivory print:text-black tabular-nums">{formatKyat(report.payments.cash.tips)}</td></tr>
                    <tr className="border-b border-border/20 print:border-black/10"><td className="py-2 text-ivory-muted print:text-black/80">Card</td><td className="py-2 text-right text-ivory print:text-black tabular-nums">{formatKyat(report.payments.card)}</td></tr>
                    <tr className="border-b border-border/20 print:border-black/10"><td className="py-2 text-ivory-muted print:text-black/80">QR</td><td className="py-2 text-right text-ivory print:text-black tabular-nums">{formatKyat(report.payments.qr)}</td></tr>
                    <tr className="border-b border-border/20 print:border-black/10"><td className="py-2 text-ivory-muted print:text-black/80">Gift card redemptions (payment method)</td><td className="py-2 text-right text-ivory print:text-black tabular-nums">{formatKyat(report.payments.giftCard)}</td></tr>
                  </tbody>
                </table>
              </section>

              <section>
                <h3 className="text-[10px] tracking-[0.2em] uppercase text-ivory-dim print:text-black/70 mb-3">Gift card sales (collected)</h3>
                <p className="text-[11px] text-ivory-dim print:text-black/60 mb-2">Cash collected for gift cards sold (liability). Excluded from net sales to avoid double-counting when cards are redeemed. Redemptions appear under Payments.</p>
                {report.giftCardSales.items.length === 0 ? (
                  <p className="text-ivory-dim print:text-black/70 text-sm">No gift card sales recorded.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border/30 print:border-black/20 text-left">
                          <th className="py-2 text-[10px] uppercase tracking-wider text-ivory-dim print:text-black/60">Time</th>
                          <th className="py-2 text-[10px] uppercase tracking-wider text-ivory-dim print:text-black/60">Amount</th>
                          <th className="py-2 text-[10px] uppercase tracking-wider text-ivory-dim print:text-black/60">Note</th>
                          <th className="py-2 text-[10px] uppercase tracking-wider text-ivory-dim print:text-black/60">By</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.giftCardSales.items.map((r) => (
                          <tr key={r.id} className="border-b border-border/10 print:border-black/10">
                            <td className="py-2 text-ivory-muted print:text-black/80">{new Date(r.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</td>
                            <td className="py-2 text-ivory print:text-black tabular-nums">{formatKyat(r.amount)}</td>
                            <td className="py-2 text-ivory-muted print:text-black/80">{r.note || "—"}</td>
                            <td className="py-2 text-ivory-muted print:text-black/80">{r.createdBy || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section>
                <h3 className="text-[10px] tracking-[0.2em] uppercase text-ivory-dim print:text-black/70 mb-3">Refunds</h3>
                {report.refunds.length === 0 ? (
                  <p className="text-ivory-dim print:text-black/70 text-sm">No refunds recorded.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border/30 print:border-black/20 text-left">
                          <th className="py-2 text-[10px] uppercase tracking-wider text-ivory-dim print:text-black/60">Time</th>
                          <th className="py-2 text-[10px] uppercase tracking-wider text-ivory-dim print:text-black/60">Amount</th>
                          <th className="py-2 text-[10px] uppercase tracking-wider text-ivory-dim print:text-black/60">Reason</th>
                          <th className="py-2 text-[10px] uppercase tracking-wider text-ivory-dim print:text-black/60">By</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.refunds.map((r) => (
                          <tr key={r.id} className="border-b border-border/10 print:border-black/10">
                            <td className="py-2 text-ivory-muted print:text-black/80">{new Date(r.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</td>
                            <td className="py-2 text-ivory print:text-black tabular-nums">{formatKyat(r.amount)}</td>
                            <td className="py-2 text-ivory-muted print:text-black/80">{r.reason || "—"}</td>
                            <td className="py-2 text-ivory-muted print:text-black/80">{r.createdBy || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section>
                <h3 className="text-[10px] tracking-[0.2em] uppercase text-ivory-dim print:text-black/70 mb-3">Expenses by category</h3>
                {Object.keys(report.expenses.byCategory).length === 0 ? (
                  <p className="text-ivory-dim print:text-black/70 text-sm">No expenses recorded.</p>
                ) : (
                  <table className="w-full text-sm">
                    <tbody>
                      {Object.entries(report.expenses.byCategory).map(([cat, amt]) => (
                        <tr key={cat} className="border-b border-border/20 print:border-black/10">
                          <td className="py-2 text-ivory-muted print:text-black/80">{cat}</td>
                          <td className="py-2 text-right text-ivory print:text-black tabular-nums">{formatKyat(amt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>

              <div className="pt-4 border-t border-border/40 print:border-black/20 text-[10px] text-ivory-dim print:text-black/60">
                End of Z-report · {report.date}
              </div>
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
