// services/programs/rateSheet.js
//
// Per-site rates in bulk. A client with 100+ sites is priced in a
// spreadsheet, not on a screen: export the sheet, fill it in (or paste the
// client's price list into it), import it back, check the preview, confirm.
//
// Client rate sheet: one row per site, one column per rate item.
//   Site ID | Store | City | State | HVAC PM 0–4 tons | HVAC PM 4–10 tons | HVAC PM 10+ tons
//   A blank cell means the site uses the item's default rate.
//
// Vendor rate sheet: one row per vendor and site, one column per rate item.
//   Vendor ID | Vendor | Site ID | Store | HVAC PM 0–4 tons | …
//   A blank Site ID is the vendor's rate everywhere. A blank cell means no
//   rate for that item there.
//
// Name columns (Store, City, Vendor…) are for people; only the IDs are read.
// Rate columns are matched to rate items by label, ignoring case and spacing.
// Import is all or nothing: any error and nothing is saved.
//
// The frontend reads/writes .xlsx or .csv into plain arrays (SheetJS); these
// functions only deal with { headers, rows }.

const num = (v) => (v == null || v === "" ? null : Number(v));
const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[\s–—-]+/g, " ")
    .trim();
const MAX_RATE = 1_000_000;

const CLIENT_INFO = ["Site ID", "Store", "City", "State"];
const VENDOR_INFO = ["Vendor ID", "Vendor", "Site ID", "Store"];

/* ── Export ──────────────────────────────────────────────────────────── */

/**
 * kind "client": sites [{ id, store, city, state }], prices = RateItemSitePrices
 * kind "vendor": rows come from prices (RateItemVendorPrices) grouped by
 *                vendor + site; pass vendors [{ id, company }] and sites for names
 */
export function buildSheet({
  kind,
  items,
  sites = [],
  vendors = [],
  prices = [],
}) {
  const cols = items.filter((i) => i.active !== false);
  const siteById = new Map(sites.map((s) => [s.id, s]));
  const rate = (p) => (p ? num(p.client_rate ?? p.vendor_rate) : null);

  if (kind === "client") {
    const at = new Map(
      prices.map((p) => [`${p.rate_item_id}|${p.site_id}`, p]),
    );
    return {
      headers: [...CLIENT_INFO, ...cols.map((i) => i.label)],
      rows: sites.map((s) => [
        s.id,
        s.store ?? "",
        s.city ?? "",
        s.state ?? "",
        ...cols.map((i) => rate(at.get(`${i.id}|${s.id}`)) ?? ""),
      ]),
    };
  }

  const vendorById = new Map(vendors.map((v) => [v.id, v]));
  const groups = new Map();
  for (const p of prices) {
    const key = `${p.vendor_id}|${p.site_id ?? ""}`;
    if (!groups.has(key))
      groups.set(key, {
        vendor_id: p.vendor_id,
        site_id: p.site_id ?? null,
        byItem: new Map(),
      });
    groups.get(key).byItem.set(p.rate_item_id, p);
  }
  const rows = [...groups.values()]
    .sort(
      (a, b) =>
        a.vendor_id - b.vendor_id || (a.site_id ?? 0) - (b.site_id ?? 0),
    )
    .map((g) => [
      g.vendor_id,
      vendorById.get(g.vendor_id)?.company ?? "",
      g.site_id ?? "",
      g.site_id ? (siteById.get(g.site_id)?.store ?? "") : "All sites",
      ...cols.map((i) => rate(g.byItem.get(i.id)) ?? ""),
    ]);
  return { headers: [...VENDOR_INFO, ...cols.map((i) => i.label)], rows };
}

/* ── Import ──────────────────────────────────────────────────────────── */

/**
 * Reads a filled-in sheet and works out what would change. Saves nothing.
 *   kind      "client" | "vendor"
 *   headers, rows   from the file
 *   items     the program's rate items
 *   siteIds   ids of the client's sites (rows for other sites are errors)
 *   vendorIds ids of vendors that exist (vendor sheet)
 *   existing  current RateItemSitePrices / RateItemVendorPrices for the program
 * Returns {
 *   changes: [{ action: "set" | "clear", rate_item_id, site_id, vendor_id?, rate? }],
 *   errors:  [{ row, message }],          row = the spreadsheet row number
 *   summary: { set, cleared, unchanged, rows }
 * }
 * Rows not in the sheet are left alone, so a sheet with 10 sites only touches
 * those 10.
 */
export function readSheet({
  kind,
  headers,
  rows,
  items,
  siteIds = [],
  vendorIds = [],
  existing = [],
}) {
  const errors = [];
  const changes = [];
  const summary = { set: 0, cleared: 0, unchanged: 0, rows: 0 };
  const vendorSheet = kind === "vendor";

  // Columns
  const h = headers.map(norm);
  const col = (name) => h.indexOf(norm(name));
  const siteCol = col("Site ID");
  const vendorCol = vendorSheet ? col("Vendor ID") : -1;
  if (siteCol < 0)
    errors.push({ row: 1, message: 'The sheet needs a "Site ID" column' });
  if (vendorSheet && vendorCol < 0)
    errors.push({ row: 1, message: 'The sheet needs a "Vendor ID" column' });

  const info = new Set((vendorSheet ? VENDOR_INFO : CLIENT_INFO).map(norm));
  const itemByLabel = new Map(items.map((i) => [norm(i.label), i]));
  const itemCols = [];
  headers.forEach((raw, idx) => {
    if (info.has(h[idx]) || !h[idx]) return;
    const item = itemByLabel.get(h[idx]);
    if (item) itemCols.push({ idx, item });
    else
      errors.push({
        row: 1,
        message: `"${raw}" isn't a rate item in this program`,
      });
  });
  if (!itemCols.length)
    errors.push({ row: 1, message: "The sheet has no rate item columns" });
  if (errors.length) return { changes: [], errors, summary };

  const sites = new Set(siteIds);
  const vendors = new Set(vendorIds);
  const current = new Map(
    existing.map((p) => [
      keyOf(p.rate_item_id, p.site_id ?? null, p.vendor_id ?? null),
      num(p.client_rate ?? p.vendor_rate),
    ]),
  );
  const seen = new Set();

  rows.forEach((r, i) => {
    const rowNo = i + 2; // header is row 1
    if (!r || r.every((c) => c === "" || c == null)) return;
    summary.rows += 1;
    const siteRaw = r[siteCol];
    const siteId = siteRaw === "" || siteRaw == null ? null : Number(siteRaw);
    const vendorId = vendorSheet ? Number(r[vendorCol]) : null;

    if (!vendorSheet && siteId == null)
      return errors.push({ row: rowNo, message: "Site ID is missing" });
    if (siteId != null && !(Number.isInteger(siteId) && sites.has(siteId))) {
      return errors.push({
        row: rowNo,
        message: `Site ${siteRaw} isn't one of this client's sites`,
      });
    }
    if (vendorSheet && !(Number.isInteger(vendorId) && vendors.has(vendorId))) {
      return errors.push({
        row: rowNo,
        message: `Vendor ${r[vendorCol] ?? ""} doesn't exist`,
      });
    }
    const rowKey = `${vendorId ?? ""}|${siteId ?? ""}`;
    if (seen.has(rowKey))
      return errors.push({
        row: rowNo,
        message: "This site is in the sheet twice",
      });
    seen.add(rowKey);

    for (const { idx, item } of itemCols) {
      const cell = r[idx];
      const blank = cell === "" || cell == null;
      const rate = blank ? null : Number(String(cell).replace(/[$,\s]/g, ""));
      if (!blank && !(Number.isFinite(rate) && rate >= 0 && rate < MAX_RATE)) {
        errors.push({
          row: rowNo,
          message: `${item.label}: "${cell}" isn't a rate`,
        });
        continue;
      }
      const key = keyOf(item.id, siteId, vendorId);
      const had = current.get(key) ?? null;
      const base = {
        rate_item_id: item.id,
        site_id: siteId,
        ...(vendorSheet && { vendor_id: vendorId }),
      };
      if (rate == null && had == null) summary.unchanged += 1;
      else if (rate == null) {
        changes.push({ action: "clear", ...base });
        summary.cleared += 1;
      } else if (had != null && Math.abs(had - rate) < 0.00005)
        summary.unchanged += 1;
      else {
        changes.push({
          action: "set",
          ...base,
          rate: Math.round(rate * 10000) / 10000,
        });
        summary.set += 1;
      }
    }
  });

  return errors.length
    ? { changes: [], errors, summary }
    : { changes, errors, summary };
}

const keyOf = (itemId, siteId, vendorId) =>
  `${itemId}|${siteId ?? ""}|${vendorId ?? ""}`;

/* ── Coverage (for the program page) ─────────────────────────────────── */

/**
 * How complete a program's pricing is, without listing every site.
 *   sites         ids of the sites the program's work orders go to
 *   sitePrices    RateItemSitePrices
 * Returns per item: { rate_item_id, priced_sites, missing_sites: [ids] }
 * An item with a default rate covers every site.
 */
export function coverage({ items, sites, sitePrices }) {
  return items.map((i) => {
    if (num(i.client_rate) != null)
      return {
        rate_item_id: i.id,
        priced_sites: sites.length,
        missing_sites: [],
      };
    const priced = new Set(
      sitePrices.filter((p) => p.rate_item_id === i.id).map((p) => p.site_id),
    );
    return {
      rate_item_id: i.id,
      priced_sites: sites.filter((s) => priced.has(s)).length,
      missing_sites: sites.filter((s) => !priced.has(s)),
    };
  });
}
