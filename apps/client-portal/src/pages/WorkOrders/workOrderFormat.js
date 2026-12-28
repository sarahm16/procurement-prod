// src/pages/WorkOrders/workOrderFormat.js — small display helpers shared by
// the work orders list and a work order's page.

export const money = (n) =>
  n == null ? "—" : Number(n).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

/** A date-only value (due date), shown as stored, whatever the time zone. */
export const fmtDay = (d) =>
  d ? new Date(d).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : "—";

/** A moment (created, a message), in the viewer's time zone. */
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
export const fmtWhen = (d) => (d ? new Date(d).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "");

export const cityState = (site) => [site?.city, site?.state].filter(Boolean).join(", ");
export const fullAddress = (site) =>
  [site?.address, site?.address2, [cityState(site), site?.zipcode].filter(Boolean).join(" ")].filter(Boolean).join(", ");

/** Chip colors for the priorities that need attention. */
export const PRIORITY_COLOR = { Emergency: "error", High: "warning" };

/** Every word of the search has to match something on the row. */
export function matchesSearch(wo, q) {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [wo.work_order_number, wo.external_id, wo.service, wo.site?.name, wo.site?.city, wo.site?.state, wo.submitted_by, wo.status?.label, wo.priority]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return words.every((w) => hay.includes(w));
}
