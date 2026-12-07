// node server/tests/programWorkOrders.test.mjs
import assert from "assert/strict";
import express from "express";
import router from "../routes/programWorkOrders.js";
import { moveToFinance, moveBackToOps } from "../services/workOrderPhase.js";
import { attachProgram } from "../services/programs/programWorkOrders.js";
import { makeFake } from "./fakePrisma.js";

const prisma = makeFake({
  clients: [{ id: 3, client: "IVX Health" }, { id: 4, client: "Other" }],
  sites: [
    { id: 10, client_id: 3, store: "Store 10", sandbox: false }, { id: 11, client_id: 3, store: "Store 11", sandbox: false },
    { id: 12, client_id: 3, store: "Store 12", sandbox: false }, { id: 20, client_id: 4, store: "Elsewhere", sandbox: false },
  ],
  vendors: [{ id: 8, company: "North Shore HVAC" }, { id: 9, company: "Bay Air" }, { id: 10, company: "Summit Builders" }],
  employees: [{ id: 1, name: "Sarah Carter", email: "sarah@x.com" }],
  workOrderStatuses: [{ id: 1, name: "New", phase: "ops" }, { id: 4, name: "Completed", phase: "ops" }, { id: 5, name: "Reopened", phase: "ops" }, { id: 7, name: "Fin Open", phase: "finance" }],
  trades: [{ id: 7, name: "HVAC" }, { id: 3, name: "General Labor" }],
  equipmentTypes: [{ id: 1, name: "HVAC Unit", has_tonnage: true }],
  workOrderForms: [{ id: 5, name: "IVX HVAC Assessment and PM", version: 1, equipment_type_id: 1 }],
  workOrderPrograms: [
    { id: 1, client_id: 3, name: "IVX HVAC PM", scope_of_work: "Service every HVAC unit", uses_equipment: true, equipment_type_id: 1, form_id: 5, equipment_mode: "assessment_pm", uses_rounds: true, active: true },
    { id: 2, client_id: 3, name: "Austin expansion", uses_equipment: false, active: true },
    { id: 3, client_id: 3, name: "Old", uses_equipment: false, active: false },
  ],
  rateItems: [
    { id: 1, program_id: 1, label: "HVAC PM 0–4 tons", unit: "unit", quantity_source: "units", min_tons: null, max_tons: 4, trade_id: 7, client_rate: null, sort_order: 1, active: true },
    { id: 2, program_id: 1, label: "HVAC PM 4–10 tons", unit: "unit", quantity_source: "units", min_tons: 4, max_tons: 10, trade_id: 7, client_rate: null, sort_order: 2, active: true },
    { id: 3, program_id: 1, label: "HVAC PM 10+ tons", unit: "unit", quantity_source: "units", min_tons: 10, max_tons: null, trade_id: 7, client_rate: 450, sort_order: 3, active: true },
    { id: 4, program_id: 2, label: "Supervisor", unit: "hour", quantity_source: "entries", trade_id: 3, client_rate: 145, sort_order: 1, active: true },
    { id: 5, program_id: 2, label: "Standard employee", unit: "hour", quantity_source: "entries", trade_id: 3, client_rate: 125, sort_order: 2, active: true },
  ],
  rateItemSitePrices: [
    { id: 1, rate_item_id: 1, site_id: 10, client_rate: 200 }, { id: 2, rate_item_id: 2, site_id: 10, client_rate: 300 },
    { id: 3, rate_item_id: 1, site_id: 11, client_rate: 210 }, { id: 4, rate_item_id: 2, site_id: 11, client_rate: 310 },
  ],
  rateItemVendorPrices: [
    { id: 1, rate_item_id: 1, vendor_id: 8, site_id: null, vendor_rate: 110 }, { id: 2, rate_item_id: 2, vendor_id: 8, site_id: null, vendor_rate: 160 },
    { id: 3, rate_item_id: 3, vendor_id: 8, site_id: null, vendor_rate: 240 }, { id: 4, rate_item_id: 1, vendor_id: 9, site_id: 12, vendor_rate: 100 },
    { id: 5, rate_item_id: 4, vendor_id: 10, site_id: null, vendor_rate: 95 }, { id: 6, rate_item_id: 5, vendor_id: 10, site_id: null, vendor_rate: 80 },
  ],
  equipment: [
    { id: 1, site_id: 10, equipment_type_id: 1, barcode: "A1", tonnage: 3, status: "active" },
    { id: 2, site_id: 10, equipment_type_id: 1, barcode: "A2", tonnage: 7.5, status: "active" },
    { id: 3, site_id: 10, equipment_type_id: 1, barcode: "A3", tonnage: 12, status: "active" },
    { id: 4, site_id: 10, equipment_type_id: 1, barcode: "OLD", tonnage: 5, status: "removed" },
    { id: 5, site_id: 11, equipment_type_id: 1, barcode: "B1", tonnage: null, status: "active" },
  ],
});

const app = express();
app.use(express.json());
app.use("/api/program-work-orders", router(prisma));
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}/api/program-work-orders`;
const call = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const U = { user_id: 1 };
try {
  let r = await call("GET", "/programs?site_id=10");
  assert.deepEqual(r.body.map((p) => p.name), ["Austin expansion", "IVX HVAC PM"]);

  // ── Round ──
  r = await call("POST", "/rounds/preview", { client_id: 3, program_ids: [1] });
  assert.deepEqual(r.body.rows.map((x) => [x.site, x.vendor, x.units]), [["Store 10", "North Shore HVAC", 3], ["Store 11", "North Shore HVAC", 1], ["Store 12", "Bay Air", 0]]);
  assert.equal(r.body.summary.no_units, 1);
  r = await call("POST", "/rounds", { client_id: 3, program_ids: [1], site_ids: [20], name: "x", type: "PM", due_on: "2027-04-30", ...U });
  assert.equal(r.body.error, "A site isn't one of this client's sites");
  r = await call("POST", "/rounds", { client_id: 3, program_ids: [1], name: "Spring 2027", type: "Preventative Maintenance", starts_on: "2027-03-01", due_on: "2027-04-30", ...U });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.created.map((c) => c.units), [3, 1, 0]);
  const wo10 = r.body.created[0].work_order_id;
  const wos = prisma._db.workOrders;
  assert.equal(wos.length, 3);
  assert.equal(wos[0].vendor_id, 8);
  assert.equal(wos[0].scope_of_work, "Service every HVAC unit");
  assert.ok(/^NFC-\d{6}$/.test(wos[0].work_order_number));
  r = await call("POST", "/rounds", { client_id: 3, program_ids: [1], name: "Spring 2027", type: "PM", due_on: "2027-04-30", ...U });
  assert.equal(r.status, 409);
  r = await call("GET", "/rounds?client_id=3");
  assert.deepEqual(r.body.map((x) => [x.name, x.work_orders]), [["Spring 2027", 3]]);

  // ── Units on the Store 10 work order ──
  r = await call("GET", `/${wo10}`);
  assert.equal(r.body.round.name, "Spring 2027");
  assert.deepEqual(r.body.units.map((u) => [u.barcode, u.line, u.status]), [["A1", "HVAC PM 0–4 tons", "open"], ["A2", "HVAC PM 4–10 tons", "open"], ["A3", "HVAC PM 10+ tons", "open"]]);
  assert.deepEqual(r.body.billing.lines, []);
  const [u1, u2, u3] = r.body.units;
  await call("PATCH", `/${wo10}/units/${u1.id}`, { status: "complete", ...U });
  await call("PATCH", `/${wo10}/units/${u2.id}`, { status: "complete", ...U });
  r = await call("PATCH", `/${wo10}/units/${u3.id}`, { status: "removed", ...U });
  assert.equal(r.body.error, "Say why the unit is being removed");
  r = await call("PATCH", `/${wo10}/units/${u3.id}`, { status: "removed", removed_reason: "Replaced by the landlord", ...U });
  assert.equal(prisma._db.equipment.find((e) => e.barcode === "A3").status, "removed");
  r = await call("POST", `/${wo10}/units`, { barcode: "A2", ...U });
  assert.equal(r.body.error, "Unit A2 is already on this work order");
  r = await call("POST", `/${wo10}/units`, { barcode: "OLD", tonnage: 5, ...U }); // was removed earlier: comes back
  assert.equal(r.status, 201, JSON.stringify(r.body));
  r = await call("POST", `/${wo10}/units`, { barcode: "N9", make: "Trane", tonnage: "2.5", ...U });
  const n9 = r.body.units.find((u) => u.barcode === "N9");
  assert.equal(n9.line, "HVAC PM 0–4 tons");
  await call("PATCH", `/${wo10}/units/${n9.id}`, { status: "complete", ...U });
  r = await call("GET", `/${wo10}`);
  assert.equal(r.body.billing.units.open, 1); // OLD
  assert.deepEqual(r.body.billing.lines.map((l) => [l.label, l.quantity, l.client_rate, l.vendor_rate]), [["HVAC PM 0–4 tons", 2, 200, 110], ["HVAC PM 4–10 tons", 1, 300, 160]]);
  assert.equal(r.body.billing.client_total, 700);

  // ── Move to finance: blocked while a unit is open ──
  prisma._db.workOrders.find((w) => w.id === wo10).status_id = 4;
  await assert.rejects(moveToFinance(prisma, { id: wo10, userId: 1 }), /1 unit is still open/);
  const old = r.body.units.find((u) => u.barcode === "OLD");
  await call("PATCH", `/${wo10}/units/${old.id}`, { status: "complete", ...U });
  await moveToFinance(prisma, { id: wo10, userId: 1 });
  const lines = prisma._db.workOrderServices.filter((s) => s.work_order_id === wo10);
  assert.deepEqual(lines.map((l) => [l.description, l.quantity, l.client_price, l.vendor_price]), [["HVAC PM 0–4 tons", 2, 400, 220], ["HVAC PM 4–10 tons", 2, 600, 320]]);
  // Locked: a rate change doesn't touch it, edits are refused
  prisma._db.rateItemSitePrices.find((p) => p.id === 1).client_rate = 999;
  r = await call("GET", `/${wo10}`);
  assert.equal(r.body.locked, true);
  assert.equal(r.body.billing.client_total, 1000);
  r = await call("PATCH", `/${wo10}/units/${old.id}`, { status: "open", ...U });
  assert.equal(r.status, 409);
  // Back to ops: unlocked, live rates again
  await moveBackToOps(prisma, { id: wo10, userId: 1, reason: "Client disputed a unit" });
  assert.equal(prisma._db.workOrderServices.filter((s) => s.work_order_id === wo10).length, 0);
  r = await call("GET", `/${wo10}`);
  assert.equal(r.body.billing.client_total, 999 * 2 + 600);

  // ── Store 11: a unit with no tonnage can't be priced ──
  const wo11 = prisma._db.programWorkOrders.find((p) => p.site_id === 11).work_order_id;
  r = await call("GET", `/${wo11}`);
  await call("PATCH", `/${wo11}/units/${r.body.units[0].id}`, { status: "complete", ...U });
  r = await call("GET", `/${wo11}`);
  assert.deepEqual(r.body.problems, ["B1: Tonnage is needed to price this unit"]);
  prisma._db.workOrders.find((w) => w.id === wo11).status_id = 4;
  await assert.rejects(moveToFinance(prisma, { id: wo11, userId: 1 }), /Fix the pricing first: B1: Tonnage is needed/);

  // ── Hourly work order (what POST /api/workorders with program_id does) ──
  const hwo = await prisma.workOrders.create({ data: { site_id: 10, status_id: 1, work_order_number: "NFC-111111", type: "Project", vendor_id: 10, phase: "ops" } });
  await attachProgram(prisma, { workOrder: hwo, program: prisma._db.workOrderPrograms[1] });
  r = await call("POST", `/${hwo.id}/entries`, { rate_item_id: 1, amount: 2, ...U });
  assert.equal(r.body.error, "Pick a line from this work order's program");
  r = await call("POST", `/${hwo.id}/entries`, { rate_item_id: 4, amount: 30, ...U });
  assert.equal(r.body.error, "That's more than 24 hours each in a day");
  r = await call("POST", `/${hwo.id}/entries`, { rate_item_id: 4, work_date: "2026-12-02", people: 1, amount: 6, ...U });
  r = await call("POST", `/${hwo.id}/entries`, { rate_item_id: 5, work_date: "2026-12-02", people: 3, amount: 8, notes: "Framing crew", ...U });
  assert.equal(r.body.billing.client_total, 3870);
  assert.equal(r.body.billing.vendor_total, 95 * 6 + 80 * 24);
  const e2 = r.body.entries.find((e) => e.rate_item_id === 5);
  r = await call("PATCH", `/${hwo.id}/entries/${e2.id}`, { people: 4, ...U });
  assert.equal(r.body.billing.client_total, 870 + 4 * 8 * 125);
  r = await call("DELETE", `/${hwo.id}/entries/${e2.id}`, U);
  assert.equal(r.body.billing.client_total, 870);
  assert.equal(r.body.entries.length, 1);
  // Vendor change: picked up live
  prisma._db.workOrders.find((w) => w.id === hwo.id).vendor_id = 8;
  r = await call("GET", `/${hwo.id}`);
  assert.deepEqual(r.body.problems, ["No vendor rate for Supervisor"]);

  console.log("all pass");
} finally {
  server.close();
}
