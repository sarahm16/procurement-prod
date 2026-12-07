// services/programs/rates.js
//
// How a program work order is priced. Every line is quantity × rate:
//
//   HVAC PM 4–10 tons     3 unit  @ $300.00   (counted from completed units)
//   Supervisor            6 hour  @ $145.00   (summed from ops' entries)
//   Standard employee    24 hour  @ $125.00   (3 people × 8 hours)
//
// A rate item's quantity comes from one of two places:
//   units    completed equipment records whose tonnage falls in the item's
//            range (min < tons <= max; no range = every unit)
//   entries  WorkEntries ops logged: people × amount (hours, or a count)
//
// Rates
//   client  the site's rate (RateItemSitePrices), else the item's default
//   vendor  the vendor's rate at that site, else the vendor's everywhere rate
// Both are copied onto the unit record (when it's completed) or the entry
// (when it's saved), so a later rate change doesn't rewrite finished work.
//
// Pure functions: the routes load the rows and pass them in.

const num = (v) => (v == null || v === "" ? null : Number(v));
const round2 = (n) => Math.round(n * 100) / 100;

export const QUANTITY_SOURCES = ["units", "entries"];

/* ── Rates ───────────────────────────────────────────────────────────── */

/**
 * Rates for one work order's site and vendor.
 *   sitePrices    [{ rate_item_id, site_id, client_rate }]
 *   vendorPrices  [{ rate_item_id, vendor_id, site_id, vendor_rate }]
 * Returns rateFor(item) → { client_rate, vendor_rate, problems: [] }
 */
export function makeRates({ siteId, vendorId, sitePrices = [], vendorPrices = [] }) {
  return (item) => {
    const site = sitePrices.find((p) => p.rate_item_id === item.id && p.site_id === siteId);
    const mine = vendorPrices.filter((p) => p.rate_item_id === item.id && p.vendor_id === vendorId);
    const vendor = mine.find((p) => p.site_id === siteId) ?? mine.find((p) => p.site_id == null);
    const client_rate = num(site?.client_rate ?? item.client_rate);
    const vendor_rate = num(vendor?.vendor_rate);
    const problems = [];
    if (client_rate == null) problems.push(`No client rate for ${item.label} at this site`);
    if (vendorId == null) problems.push("No vendor on the work order");
    else if (vendor_rate == null) problems.push(`No vendor rate for ${item.label}`);
    return { client_rate, vendor_rate, problems };
  };
}

/* ── Units → rate item ───────────────────────────────────────────────── */

const unitItems = (items) =>
  items
    .filter((i) => i.quantity_source === "units" && i.active !== false)
    .map((i) => ({ ...i, min_tons: num(i.min_tons), max_tons: num(i.max_tons) }))
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.min_tons ?? -1) - (b.min_tons ?? -1));

/**
 * The rate item a unit bills under, or { item: null, problem }.
 * A program with one unbounded units item prices every unit the same.
 */
export function itemForUnit(equipment, items) {
  const list = unitItems(items);
  if (!list.length) return { item: null, problem: "This program has no per-unit rate items" };
  const flat = list.find((i) => i.min_tons == null && i.max_tons == null);
  if (flat) return { item: flat };
  const t = num(equipment?.tonnage);
  if (t == null || !Number.isFinite(t)) return { item: null, problem: "Tonnage is needed to price this unit" };
  const item = list.find((i) => (i.min_tons == null || t > i.min_tons) && (i.max_tons == null || t <= i.max_tons));
  return item ? { item } : { item: null, problem: `No rate item covers ${t} tons` };
}

/** Rate items whose ranges overlap or leave gaps, as sentences (for the setup screen). */
export function rangeProblems(items) {
  const list = unitItems(items).filter((i) => i.min_tons != null || i.max_tons != null);
  const problems = [];
  for (let k = 1; k < list.length; k++) {
    const a = list[k - 1];
    const b = list[k];
    if (a.max_tons == null) problems.push(`${a.label} has no upper limit, so ${b.label} is never used`);
    else if ((b.min_tons ?? -Infinity) < a.max_tons) problems.push(`${a.label} and ${b.label} overlap`);
    else if (b.min_tons > a.max_tons) problems.push(`Nothing covers ${a.max_tons}–${b.min_tons} tons`);
  }
  return problems;
}

/* ── Lines ───────────────────────────────────────────────────────────── */

/**
 * The work order's invoice lines.
 *   items    the program's RateItems
 *   records  equipment records: [{ status, rate_item_id, client_rate, vendor_rate }]
 *   entries  WorkEntries: [{ rate_item_id, people, amount, client_rate, vendor_rate }]
 * Lines are per rate item and rate (an item that billed at two rates gets two
 * lines). Returns {
 *   lines: [{ rate_item_id, label, unit, trade_id, quantity, client_rate, vendor_rate,
 *             client_total, vendor_total }],
 *   client_total, vendor_total, margin_pct,
 *   units: { complete, removed, open }, unpriced,
 *   ready_to_close   no open units, something to bill, everything priced
 * }
 */
export function buildLines({ items, records = [], entries = [] }) {
  const byId = new Map(items.map((i, idx) => [i.id, { ...i, idx }]));
  const units = { complete: 0, removed: 0, open: 0 };
  let unpriced = 0;
  const lines = new Map();

  const add = (itemId, qty, c, v) => {
    const item = byId.get(itemId);
    const client = num(c);
    const vendor = num(v);
    if (!item || client == null || vendor == null) unpriced += 1;
    const key = `${itemId}|${client}|${vendor}`;
    const line = lines.get(key) ?? {
      rate_item_id: itemId ?? null,
      label: item?.label ?? "Not priced",
      unit: item?.unit ?? "unit",
      trade_id: item?.trade_id ?? null,
      quantity: 0,
      client_rate: client,
      vendor_rate: vendor,
      order: item?.idx ?? 999,
    };
    line.quantity = round2(line.quantity + qty);
    lines.set(key, line);
  };

  for (const r of records) {
    units[r.status] = (units[r.status] ?? 0) + 1;
    if (r.status === "complete") add(r.rate_item_id, 1, r.client_rate, r.vendor_rate);
  }
  for (const e of entries) {
    const qty = (num(e.people) ?? 1) * (num(e.amount) ?? 0);
    if (qty) add(e.rate_item_id, qty, e.client_rate, e.vendor_rate);
  }

  const out = [...lines.values()]
    .sort((a, b) => a.order - b.order || (a.client_rate ?? 0) - (b.client_rate ?? 0))
    .map(({ order, ...l }) => ({
      ...l,
      client_total: round2((l.client_rate ?? 0) * l.quantity),
      vendor_total: round2((l.vendor_rate ?? 0) * l.quantity),
    }));
  const client_total = round2(out.reduce((s, l) => s + l.client_total, 0));
  const vendor_total = round2(out.reduce((s, l) => s + l.vendor_total, 0));
  return {
    lines: out,
    client_total,
    vendor_total,
    margin_pct: client_total > 0 ? Math.round(((client_total - vendor_total) / client_total) * 1000) / 10 : null,
    units,
    unpriced,
    ready_to_close: units.open === 0 && out.length > 0 && unpriced === 0,
  };
}

/** The lines as WorkOrderServices rows, written at check-out. */
export const toServiceRows = (workOrderId, lines) =>
  lines.map((l) => ({
    work_order_id: workOrderId,
    trade_id: l.trade_id,
    rate_item_id: l.rate_item_id,
    description: l.label,
    quantity: l.quantity,
    unit: l.unit,
    client_rate: l.client_rate,
    vendor_rate: l.vendor_rate,
    client_price: l.client_total,
    vendor_price: l.vendor_total,
  }));
