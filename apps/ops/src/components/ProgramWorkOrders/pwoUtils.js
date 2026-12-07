// components/ProgramWorkOrders/pwoUtils.js

export const money = (n) =>
  n == null ? "—" : Number(n).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const qty = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 }));

/** "Dec 2, 2026" from "2026-12-02" without the day shifting. */
export const fmtDay = (ymd) =>
  ymd
    ? new Date(`${String(ymd).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    : "No date";

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** "2", "3 × 8" for an entry's quantity. */
export const entryQty = (e) => (e.people > 1 ? `${e.people} × ${qty(e.amount)}` : qty(e.amount));

export const UNIT_STATUS = {
  open: { label: "Open", color: "default" },
  complete: { label: "Done", color: "success" },
  removed: { label: "Removed", color: "warning" },
};

export const apiError = (e, fallback) => e?.response?.data?.error ?? fallback;
