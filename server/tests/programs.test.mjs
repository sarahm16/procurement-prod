// node server/tests/programs.test.mjs
import fs from "fs";
import assert from "assert/strict";
import { fileURLToPath } from "url";
const W = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const F = await import(`${W}/services/programs/forms.js`);
const R = await import(`${W}/services/programs/rates.js`);

// ── Forms ──
const dir = `${W}/prisma/seeds/programs/forms`;
const forms = {};
for (const f of fs.readdirSync(dir)) {
  const { definition, name } = JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8"));
  forms[f] = F.parseForm(definition);
}
assert.throws(() => F.parseForm({ sections: [{ title: "x", fields: [{ key: "Bad Key", type: "nope" }] }] }));
const ivx = forms["ivx-hvac-assessment-pm.json"];
const sub = F.cleanSubmission(ivx, { make: " Carrier ", tonnage: "7.5", refrigerant_type: "R-410A", condition: "Fair", filters_replaced: "yes", refrigerant_added_lbs: "abc" });
assert.equal(sub.equipment.columns.tonnage, 7.5);
assert.equal(sub.equipment.attributes.refrigerant_type, "R-410A");
assert.equal(sub.answers.filters_replaced, "Yes");
assert.ok(sub.errors.refrigerant_added_lbs);
const pm = forms["metronet-hvac-pm.json"];
const checks = Object.fromEntries(F.fieldsOf(pm).filter((f) => f.type === "check").map((f) => [f.key, true]));
assert.deepEqual(F.missingFields(pm, { answers: checks, photos: { before: 1 } }).map((m) => m.key), ["after"]);
assert.ok(F.isComplete(pm, { answers: checks, photos: { before: 1, after: 1 } }));

// ── HVAC tiers (0–4, 4–10, 10+) ──
const hvac = [
  { id: 1, label: "HVAC PM 0–4 tons", unit: "unit", quantity_source: "units", min_tons: null, max_tons: "4", trade_id: 7, client_rate: "200", sort_order: 1 },
  { id: 2, label: "HVAC PM 4–10 tons", unit: "unit", quantity_source: "units", min_tons: "4", max_tons: "10", trade_id: 7, client_rate: "300", sort_order: 2 },
  { id: 3, label: "HVAC PM 10+ tons", unit: "unit", quantity_source: "units", min_tons: "10", max_tons: null, trade_id: 7, client_rate: "450", sort_order: 3 },
];
assert.equal(R.itemForUnit({ tonnage: 4 }, hvac).item.id, 1);
assert.equal(R.itemForUnit({ tonnage: 4.01 }, hvac).item.id, 2);
assert.equal(R.itemForUnit({ tonnage: 25 }, hvac).item.id, 3);
assert.equal(R.itemForUnit({}, hvac).problem, "Tonnage is needed to price this unit");
assert.deepEqual(R.rangeProblems(hvac), []);
assert.deepEqual(R.rangeProblems([hvac[0], { ...hvac[1], min_tons: 5 }]), ["Nothing covers 4–5 tons"]);
// Flat item prices any unit
assert.equal(R.itemForUnit({}, [{ id: 9, label: "Exhaust fan", quantity_source: "units" }]).item.id, 9);

// ── Rates: site overrides the default; vendor site rate beats everywhere rate ──
const rateFor = R.makeRates({
  siteId: 50, vendorId: 8,
  sitePrices: [{ rate_item_id: 2, site_id: 50, client_rate: "320" }],
  vendorPrices: [{ rate_item_id: 2, vendor_id: 8, site_id: null, vendor_rate: "150" }, { rate_item_id: 2, vendor_id: 8, site_id: 50, vendor_rate: "170" }, { rate_item_id: 1, vendor_id: 8, site_id: null, vendor_rate: "110" }],
});
assert.deepEqual(rateFor(hvac[1]), { client_rate: 320, vendor_rate: 170, problems: [] });
assert.deepEqual(rateFor(hvac[0]), { client_rate: 200, vendor_rate: 110, problems: [] });
assert.deepEqual(rateFor(hvac[2]).problems, ["No vendor rate for HVAC PM 10+ tons"]);

// ── PM work order: units only ──
const pmWo = R.buildLines({
  items: hvac,
  records: [
    { status: "complete", rate_item_id: 1, client_rate: 200, vendor_rate: 110 },
    { status: "complete", rate_item_id: 1, client_rate: 200, vendor_rate: 110 },
    { status: "complete", rate_item_id: 2, client_rate: 320, vendor_rate: 170 },
    { status: "removed" },
    { status: "open" },
  ],
});
assert.equal(pmWo.client_total, 720);
assert.equal(pmWo.ready_to_close, false); // a unit is still open
assert.deepEqual(pmWo.units, { complete: 3, removed: 1, open: 1 });

// ── Hourly work order: 1 supervisor × 6 h @ 145 + 3 people × 8 h @ 125 ──
const labor = [
  { id: 20, label: "Supervisor", unit: "hour", quantity_source: "entries", trade_id: 3, client_rate: "145" },
  { id: 21, label: "Standard employee", unit: "hour", quantity_source: "entries", trade_id: 3, client_rate: "125" },
];
const hourly = R.buildLines({
  items: labor,
  entries: [
    { rate_item_id: 20, people: 1, amount: "6", client_rate: 145, vendor_rate: 95 },
    { rate_item_id: 21, people: 3, amount: "8", client_rate: 125, vendor_rate: 80 },
  ],
});
assert.equal(hourly.client_total, 145 * 6 + 3 * 125 * 8); // 3,870
assert.deepEqual(hourly.lines.map((l) => [l.label, l.quantity, l.client_total]), [["Supervisor", 6, 870], ["Standard employee", 24, 3000]]);
assert.equal(hourly.ready_to_close, true);
const rows = R.toServiceRows(99, hourly.lines);
assert.equal(rows[1].description, "Standard employee");
assert.equal(rows[1].quantity, 24);
assert.equal(rows[1].client_price, 3000);
// An entry with no rate is flagged
assert.equal(R.buildLines({ items: labor, entries: [{ rate_item_id: 20, people: 1, amount: 2, client_rate: 145 }] }).unpriced, 1);

console.log(`all pass (${Object.keys(forms).length} forms; hourly total $${hourly.client_total})`);
