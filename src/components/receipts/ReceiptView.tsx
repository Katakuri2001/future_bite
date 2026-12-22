"use client";

import Image from "next/image";
import { formatPrice } from "@/lib/utils";
import type { Receipt } from "@/lib/types";
import { pointsLine } from "@/lib/receipt-points";
import { restaurant } from "@/lib/data";

const receiptMeta = {
  address: "123 Innovation Avenue, Yangon, Myanmar",
  phone: "+95 9 123 456 789",
  email: "hello@futurebite.com",
};

/**
 * Shared receipt layout for E-receipts and physical (print) receipts.
 * The parent controls printing — this stays visible under `@media print`
 * while the app UI around it is hidden with `print:hidden`.
 */
export default function ReceiptView({ receipt }: { receipt: Receipt }) {
  const date = new Date(receipt.createdAt);
  const points = pointsLine({
    pointsEarned: receipt.pointsEarned ?? 0,
    pointsBalance: receipt.pointsBalance ?? null,
    status: receipt.status,
  });
  const meta = {
    address: restaurant.address || receiptMeta.address,
    phone: restaurant.phone || receiptMeta.phone,
  };

  return (
    <div className="bg-white text-neutral-900 w-full max-w-sm mx-auto font-mono text-xs leading-relaxed">
      {/* Header */}
      <div className="text-center border-b-2 border-dashed border-neutral-800 pb-4 mb-4">
        <div className="flex justify-center mb-2">
          <Image
            src="/future_bite_logo.jpeg"
            alt={restaurant.name}
            width={96}
            height={52}
            className="h-8 w-auto object-contain"
          />
        </div>
        <h1 className="text-lg font-bold tracking-[0.2em]">
          {restaurant.name.toUpperCase()}
        </h1>
        <p className="mt-1">{meta.address}</p>
        <p>{meta.phone}</p>
      </div>

      {/* Meta */}
      <div className="mb-4 space-y-0.5">
        <div className="flex justify-between">
          <span>Receipt</span>
          <span className="font-bold">{receipt.receiptNo}</span>
        </div>
        <div className="flex justify-between">
          <span>Order</span>
          <span>{receipt.orderNumber}</span>
        </div>
        <div className="flex justify-between">
          <span>Date</span>
          <span>{date.toLocaleString()}</span>
        </div>
        {receipt.tableNumber && (
          <div className="flex justify-between">
            <span>Table</span>
            <span>{receipt.tableNumber}</span>
          </div>
        )}
        {receipt.orderType === "delivery" && (
          <div className="flex justify-between">
            <span>Type</span>
            <span>DELIVERY</span>
          </div>
        )}
        {receipt.deliveryAddress && (
          <div className="flex justify-between gap-4">
            <span>Deliver to</span>
            <span className="text-right">{receipt.deliveryAddress}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span>Customer</span>
          <span>{receipt.customerName}</span>
        </div>
        {receipt.createdBy && (
          <div className="flex justify-between">
            <span>Cashier</span>
            <span>{receipt.createdBy}</span>
          </div>
        )}
      </div>

      {/* Items */}
      <div className="border-y-2 border-dashed border-neutral-800 py-3 mb-4">
        <div className="flex justify-between font-bold mb-2">
          <span>ITEM</span>
          <span>AMOUNT</span>
        </div>
        {(receipt.items || []).map((it) => (
          <div key={it.id} className="py-1">
            <div className="flex justify-between">
              <span>
                {it.quantity} × {it.name}
              </span>
              <span>{formatPrice(it.price * it.quantity)}</span>
            </div>
            {it.variants?.map((v) => (
              <div key={v} className="text-neutral-500 pl-3">
                • {v}
              </div>
            ))}
            {it.addons?.map((a) => (
              <div key={a.name} className="flex justify-between pl-3 text-neutral-500">
                <span>+ {a.name}</span>
                <span>{formatPrice(a.price)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* Totals */}
      <div className="space-y-1 mb-4">
        {/* `subtotal` is stored net of any coupon. Showing it raw would give a
            guest who was quoted 15,640 a slip reading "Subtotal 3,600" with no
            reason why. Gross = net + discount, which always equals the item
            lines above, so the bill stays checkable by hand. */}
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>{formatPrice(receipt.subtotal + (receipt.discount || 0))}</span>
        </div>
        {receipt.discount > 0 && (
          <div className="flex justify-between text-neutral-600">
            <span>
              Coupon{receipt.couponCode ? ` ${receipt.couponCode}` : ""}
            </span>
            <span>− {formatPrice(receipt.discount)}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span>Tax (10%)</span>
          <span>{formatPrice(receipt.tax)}</span>
        </div>
        <div className="flex justify-between">
          <span>Service Charge (5%)</span>
          <span>{formatPrice(receipt.serviceCharge)}</span>
        </div>
        {(receipt.deliveryFee || 0) > 0 && (
          <div className="flex justify-between">
            <span>Delivery Fee</span>
            <span>{formatPrice(receipt.deliveryFee || 0)}</span>
          </div>
        )}
        <div className="flex justify-between text-sm font-bold border-t border-neutral-800 pt-2 mt-2">
          <span>TOTAL</span>
          <span>{formatPrice((() => {
            const fee = receipt.deliveryFee || 0;
            const base = receipt.subtotal + receipt.tax + receipt.serviceCharge;
            const withFee = base + fee;
            // Older records stored total without delivery fee. Compensate only when
            // total is closer to base (missing fee) than to base+fee (already correct).
            if (fee > 0 && Math.abs(receipt.total - withFee) > Math.abs(receipt.total - base) && Math.abs(receipt.total - base) <= 1) {
              return receipt.total + fee;
            }
            return receipt.total;
          })())}</span>
        </div>
        {receipt.discount > 0 && (
          <p className="text-[10px] text-neutral-500 pt-1">
            Saved {formatPrice(receipt.discount)}
          </p>
        )}
      </div>

      {/* Royal Points — only shown when a balance was actually earned. A
          walk-in table has no account, and an unpaid or voided bill has earned
          nothing; printing "0 points" beside a real total reads as a shortfall. */}
      {points && (
        <div className="border-t border-dashed border-neutral-800 pt-3 mb-4 space-y-1">
          <div className="flex justify-between">
            <span>Royal Points earned</span>
            <span>+{points.earned}</span>
          </div>
          <div className="flex justify-between">
            <span>Your balance</span>
            <span>{points.balance}</span>
          </div>
        </div>
      )}

      {/* Payments */}
      <div className="border-t-2 border-dashed border-neutral-800 pt-3 pb-3 space-y-1">
        <div className="flex justify-between uppercase tracking-wider">
          <span>Status</span>
          <span>{(receipt.status || "paid").toUpperCase()}</span>
        </div>
        {receipt.payments && receipt.payments.length > 0 ? (
          <div className="pt-1 space-y-1">
            <p className="text-neutral-500 uppercase tracking-wider">Payments</p>
            {receipt.payments.map((p) => (
              <div key={p.id} className="flex justify-between">
                <span>
                  {p.method === "giftcard" ? "Gift card" : p.method.toUpperCase()}
                  {p.createdAt ? ` · ${new Date(p.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
                </span>
                <span>{formatPrice(p.amount)}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex justify-between uppercase tracking-wider">
            <span>Paid via {receipt.paymentMethod === "giftcard" ? "Gift card" : receipt.paymentMethod}</span>
            <span>{receipt.receiptType === "e" ? "E-RECEIPT" : "RECEIPT"}</span>
          </div>
        )}
        {receipt.refundedAt && (
          <div className="pt-2 text-neutral-700 space-y-0.5">
            <div className="flex justify-between">
              <span>Refunded</span>
              <span>{new Date(receipt.refundedAt).toLocaleString()}</span>
            </div>
            {receipt.refundReason && <p className="text-neutral-500">Reason: {receipt.refundReason}</p>}
          </div>
        )}
      </div>

      {/* Footer */}
      <p className="text-center text-neutral-600">
        Thank you for dining with us!
      </p>
      <p className="text-center text-neutral-500 mt-1">
        {restaurant.email}
      </p>
    </div>
  );
}