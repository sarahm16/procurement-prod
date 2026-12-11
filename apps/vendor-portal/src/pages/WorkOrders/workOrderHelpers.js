// src/pages/WorkOrders/workOrderHelpers.js — shared by the list and the work order page.
import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";

/** The four statuses vendors see (the server works them out). */
export const STATUS = {
  Upcoming: { color: "primary", label: "Upcoming" },
  "In Progress": { color: "warning", label: "In Progress" },
  Completed: { color: "success", label: "Completed" },
  Cancelled: { color: "default", label: "Cancelled" },
};
export const statusColor = (s) => STATUS[s]?.color ?? "default";

/** Due dates are dates, not moments: read them in UTC so they don't shift a day. */
const asDate = (d) => (d ? new Date(d) : null);
export const fmtDate = (d, opts = { month: "short", day: "numeric", year: "numeric" }) =>
  d ? asDate(d).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" }) : "—";
export const dueParts = (d) => {
  const x = asDate(d);
  return x
    ? {
        month: x.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }).toUpperCase(),
        day: x.getUTCDate(),
        year: x.getUTCFullYear(),
      }
    : null;
};

/** Past its due date and not finished. */
export function isOverdue(wo) {
  if (!wo.due_date || wo.status === "Completed" || wo.status === "Cancelled") return false;
  const today = new Date();
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return asDate(wo.due_date).getTime() < todayUtc;
}

export const cityState = (site) => [site?.city, site?.state].filter(Boolean).join(", ");
export const fullAddress = (site) =>
  [site?.address, site?.address2, [cityState(site), site?.zipcode].filter(Boolean).join(" ")].filter(Boolean).join(", ");

/** Everything a vendor might type to find a work order. */
export const matches = (wo, query) => {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [
    wo.work_order_number,
    wo.site?.client,
    wo.site?.name,
    wo.site?.address,
    wo.site?.city,
    wo.site?.state,
    wo.site?.zipcode,
    wo.service,
    wo.type,
    wo.status,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return words.every((w) => text.includes(w));
};

/** GET /work-orders: this vendor's released work orders. */
export function useWorkOrders() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setError("");
    try {
      const { data } = await api.get("/work-orders");
      setRows(data);
    } catch (e) {
      setError(errorMessage(e, "Couldn't load your work orders."));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  return { rows, error, reload: load };
}

/**
 * useState that survives going into a work order and back (this tab only).
 * Falls back to plain state if the browser won't store it.
 */
export function useSessionState(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      const saved = sessionStorage.getItem(key);
      return saved == null ? initial : JSON.parse(saved);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* private mode etc.: keep it in memory */
    }
  }, [key, value]);
  return [value, setValue];
}
