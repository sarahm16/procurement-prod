// services/programs/programWorkOrders.js
//
// Program work orders (PM, hourly…): attaching a work order to its program,
// loading everything the work order page shows, and locking the lines into
// the work order when it moves to finance.
//
// Rates
//   Client rates come from the program (the site's rate, else the line's
//   default). Vendor rates belong to the work order: ops enters what its
//   vendor agreed to (WorkOrderVendorRates), and the next round starts blank.
//   While the work order is in ops, every total uses the CURRENT rates for its
//   site and vendor, so a vendor change or a rate fix shows up straight away.
//   At Move to Finance the lines are written to WorkOrderServices (quantity,
//   unit, rate, totals) and the rates are copied onto each hour entry and
//   completed unit. From then on the work order shows those, whatever happens
//   to the rates. Sending it back to ops unlocks it again.
import { buildLines, itemForUnit, makeRates, toServiceRows } from "./rates.js";
import { definitionOf, unitSummary } from "./unitForms.js";

export const WORK_ORDER_ENTITY_TYPE_ID = 4;
const num = (v) => (v == null || v === "" ? null : Number(v));

/** { form, required, done, missing } for a unit, from its form. */
function formProgress(r) {
  const def = definitionOf(r.Form);
  const s = unitSummary(def, r);
  return { form: r.Form?.name ?? null, required: s.required, done: s.done, missing: r.status === "removed" ? [] : s.missing };
}

/* ── Photos ───────────────────────────────────────────────────────────── */

const formCache = new Map(); // form id → parsed definition (a form version never changes)

/** A form's photo slots, in form order: [{ key, label, required, section }]. */
export function photoSlotsOf(form) {
  if (!form) return [];
  let def = formCache.get(form.id);
  if (!def) {
    try {
      def = typeof form.definition === "string" ? JSON.parse(form.definition) : form.definition;
    } catch {
      def = { sections: [] };
    }
    if (form.id != null) formCache.set(form.id, def);
  }
  return (def?.sections ?? []).flatMap((s) =>
    (s.fields ?? [])
      .filter((f) => f.type === "photo")
      .map((f) => ({ key: f.key, label: f.label, required: f.required !== false, section: s.title ?? null })),
  );
}

/** Required photo slots with no photo yet, as labels. photos: [{ slot }]. */
export function missingPhotos(form, photos = []) {
  const have = new Set(photos.map((p) => p.slot));
  return photoSlotsOf(form)
    .filter((s) => s.required && !have.has(s.key))
    .map((s) => s.label);
}

export class ProgramWorkOrderError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

/* ── Attaching a work order to a program ─────────────────────────────── */

/**
 * Checks a work order can join a program at a site. Throws
 * ProgramWorkOrderError(400/409). Returns the program.
 *   roundId  set when the work order is part of a round
 */
export async function checkProgramFor(tx, { programId, siteId, roundId = null }) {
  const program = await tx.workOrderPrograms.findUnique({ where: { id: programId } });
  if (!program) throw new ProgramWorkOrderError(400, "That program doesn't exist");
  if (!program.active) throw new ProgramWorkOrderError(400, `${program.name} isn't active`);
  const site = await tx.sites.findUnique({ where: { id: siteId }, select: { client_id: true, store: true } });
  if (!site || site.client_id !== program.client_id) {
    throw new ProgramWorkOrderError(400, `${program.name} is for a different client than this site`);
  }
  if (roundId != null) {
    const dup = await tx.programWorkOrders.findFirst({ where: { program_id: programId, round_id: roundId, site_id: siteId } });
    if (dup) throw new ProgramWorkOrderError(409, `${site.store || "This site"} already has a ${program.name} work order in this round`);
  }
  // An assessment registers the units once.
  if (program.equipment_mode === "assessment") {
    const done = await tx.programWorkOrders.findFirst({ where: { program_id: programId, site_id: siteId } });
    if (done) throw new ProgramWorkOrderError(409, `${site.store || "This site"} already has its ${program.name} work order`);
  }
  return program;
}

/**
 * Links a new work order to its program. For an equipment program, lists
 * every active unit of that type at the site on the work order, ready for the
 * vendor. Call inside the work order's create transaction.
 */
export async function attachProgram(tx, { workOrder, program, roundId = null }) {
  const pwo = await tx.programWorkOrders.create({
    data: { work_order_id: workOrder.id, program_id: program.id, round_id: roundId, site_id: workOrder.site_id },
  });
  let units = 0;
  if (program.uses_equipment && program.equipment_type_id && program.form_id) {
    const equipment = await tx.equipment.findMany({
      where: { site_id: workOrder.site_id, equipment_type_id: program.equipment_type_id, status: "active" },
      select: { id: true },
    });
    if (equipment.length) {
      await tx.equipmentRecords.createMany({
        data: equipment.map((e) => ({ program_work_order_id: pwo.id, equipment_id: e.id, form_id: program.form_id })),
      });
    }
    units = equipment.length;
  }
  return { programWorkOrder: pwo, units };
}

/* ── Loading ─────────────────────────────────────────────────────────── */

const EQUIPMENT_SELECT = {
  id: true,
  barcode: true,
  make: true,
  model: true,
  serial_number: true,
  tonnage: true,
  manufacture_year: true,
  location: true,
  status: true,
  attributes: true, // answers about the unit that aren't columns (forms.js)
};

/** Everything about one program work order, or null if it isn't one. */
export async function loadProgramWorkOrder(prisma, workOrderId) {
  const pwo = await prisma.programWorkOrders.findUnique({
    where: { work_order_id: workOrderId },
    include: {
      Program: {
        include: {
          RateItems: { orderBy: [{ sort_order: "asc" }, { id: "asc" }], include: { Trade: { select: { name: true } } } },
          EquipmentType: { select: { name: true, has_tonnage: true } },
        },
      },
      Round: { select: { id: true, name: true, due_on: true } },
      WorkOrder: {
        select: {
          id: true,
          work_order_number: true,
          phase: true,
          site_id: true,
          vendor_id: true,
          Vendor: { select: { company: true } },
          Status: { select: { name: true } },
        },
      },
    },
  });
  if (!pwo) return null;

  const program = pwo.Program;
  const wo = pwo.WorkOrder;
  const items = program.RateItems;
  const itemIds = items.map((i) => i.id);
  const locked = wo.phase === "finance";

  const [entries, records, sitePrices, vendorPrices, lockedLines] = await Promise.all([
    prisma.workEntries.findMany({
      where: { program_work_order_id: pwo.id },
      include: { EnteredBy: { select: { name: true } } },
      orderBy: [{ work_date: "desc" }, { id: "desc" }],
    }),
    prisma.equipmentRecords.findMany({
      where: { program_work_order_id: pwo.id },
      include: {
        Equipment: { select: EQUIPMENT_SELECT },
        Photos: { select: { slot: true } },
        Form: { select: { id: true, name: true, definition: true } },
      },
      orderBy: { id: "asc" },
    }),
    itemIds.length ? prisma.rateItemSitePrices.findMany({ where: { site_id: wo.site_id, rate_item_id: { in: itemIds } } }) : [],
    // This work order's agreed rates, with the vendor it has now. Shaped like
    // "the vendor's rate at this site" for makeRates.
    wo.vendor_id
      ? prisma.workOrderVendorRates
          .findMany({ where: { program_work_order_id: pwo.id, vendor_id: wo.vendor_id } })
          .then((rows) => rows.map((r) => ({ ...r, site_id: wo.site_id })))
      : [],
    locked ? prisma.workOrderServices.findMany({ where: { work_order_id: workOrderId, rate_item_id: { not: null } } }) : [],
  ]);

  // Who last changed each unit: someone here or the vendor's portal login.
  const ids = (key) => [...new Set(records.map((r) => r[key]).filter(Boolean))];
  const [editors, vendorEditors] = await Promise.all([
    ids("updated_by").length ? prisma.employees.findMany({ where: { id: { in: ids("updated_by") } }, select: { id: true, name: true } }) : [],
    ids("updated_by_vendor_user_id").length
      ? prisma.vendorUsers.findMany({ where: { id: { in: ids("updated_by_vendor_user_id") } }, select: { id: true, name: true } })
      : [],
  ]);
  const lastBy = (r) =>
    r.updated_by_vendor_user_id
      ? { name: vendorEditors.find((u) => u.id === r.updated_by_vendor_user_id)?.name ?? "The vendor", by_vendor: true }
      : r.updated_by
        ? { name: editors.find((e) => e.id === r.updated_by)?.name ?? null, by_vendor: false }
        : null;

  // Rates: live while in ops, the copies made at Move to Finance after.
  const rateFor = makeRates({ siteId: wo.site_id, vendorId: wo.vendor_id, sitePrices, vendorPrices });
  const byId = new Map(items.map((i) => [i.id, i]));
  const problems = new Set();
  const live = (item) => {
    const r = rateFor(item);
    r.problems.forEach((p) => problems.add(p));
    return r;
  };

  const pricedEntries = entries.map((e) => {
    const item = byId.get(e.rate_item_id);
    const r = locked ? { client_rate: num(e.client_rate), vendor_rate: num(e.vendor_rate) } : live(item);
    return { ...e, client_rate: r.client_rate, vendor_rate: r.vendor_rate };
  });

  const pricedRecords = records.map((r) => {
    if (locked) return { ...r, client_rate: num(r.client_rate), vendor_rate: num(r.vendor_rate) };
    const { item, problem } = itemForUnit(r.Equipment, items.filter((i) => i.active));
    if (!item) {
      if (r.status === "complete") problems.add(`${r.Equipment.barcode}: ${problem}`);
      return { ...r, rate_item_id: null, client_rate: null, vendor_rate: null };
    }
    const rate = r.status === "complete" ? live(item) : rateFor(item);
    return { ...r, rate_item_id: item.id, client_rate: rate.client_rate, vendor_rate: rate.vendor_rate };
  });

  const billing = buildLines({
    items: items.map((i) => ({ ...i, client_rate: num(i.client_rate) })),
    records: pricedRecords,
    entries: pricedEntries,
  });
  if (!wo.vendor_id && (entries.length || records.some((r) => r.status === "complete"))) problems.add("No vendor on the work order");

  return {
    id: pwo.id,
    work_order_id: wo.id,
    work_order_number: wo.work_order_number,
    phase: wo.phase ?? "ops",
    status: wo.Status?.name ?? null,
    vendor_id: wo.vendor_id,
    vendor: wo.Vendor?.company ?? null,
    locked,
    program: {
      id: program.id,
      name: program.name,
      category: program.category,
      uses_equipment: program.uses_equipment,
      equipment_type: program.EquipmentType?.name ?? null,
      has_tonnage: Boolean(program.EquipmentType?.has_tonnage),
      equipment_mode: program.equipment_mode,
      vendors_can_add: program.vendors_can_add,
      uses_rounds: program.uses_rounds,
      multiple_visits: program.multiple_visits,
    },
    round: pwo.Round ? { id: pwo.Round.id, name: pwo.Round.name, due_on: pwo.Round.due_on } : null,
    rate_items: items.map((i) => {
      // Where each rate comes from, for the Rates section and the MSA.
      const site = sitePrices.find((p) => p.rate_item_id === i.id && p.site_id === wo.site_id);
      const vendor = vendorPrices.find((p) => p.rate_item_id === i.id);
      return {
        id: i.id,
        label: i.label,
        unit: i.unit,
        quantity_source: i.quantity_source,
        active: i.active,
        min_tons: num(i.min_tons),
        max_tons: num(i.max_tons),
        client_rate: num(site?.client_rate ?? i.client_rate),
        client_from: site ? "site" : i.client_rate != null ? "default" : null,
        vendor_rate: num(vendor?.vendor_rate),
      };
    }),
    msa_template_id: program.msa_template_id ?? null,
    entries: pricedEntries.map((e) => ({
      id: e.id,
      rate_item_id: e.rate_item_id,
      item: byId.get(e.rate_item_id)?.label ?? null,
      unit: byId.get(e.rate_item_id)?.unit ?? null,
      work_date: e.work_date ? e.work_date.toISOString().slice(0, 10) : null,
      people: e.people,
      amount: num(e.amount),
      quantity: Math.round(e.people * num(e.amount) * 100) / 100,
      notes: e.notes,
      client_rate: e.client_rate,
      vendor_rate: e.vendor_rate,
      entered_by: e.EnteredBy?.name ?? null,
      created_at: e.created_at,
    })),
    units: pricedRecords.map((r) => ({
      id: r.id,
      equipment_id: r.equipment_id,
      barcode: r.Equipment.barcode,
      make: r.Equipment.make,
      model: r.Equipment.model,
      serial_number: r.Equipment.serial_number,
      tonnage: num(r.Equipment.tonnage),
      manufacture_year: r.Equipment.manufacture_year ?? null,
      location: r.Equipment.location,
      status: r.status,
      removed_reason: r.removed_reason,
      completed_at: r.completed_at,
      photos: r.Photos.length,
      // Required photo slots for this unit's form, and the ones still empty.
      photo_slots: photoSlotsOf(r.Form).filter((s) => s.required).length,
      missing_photos: r.status === "removed" ? [] : missingPhotos(r.Form, r.Photos),
      // The whole form: required answers and photos, how many are in, and
      // what's still needed (the same count the vendor sees in the portal).
      ...formProgress(r),
      last_updated: r.updated_at ?? null,
      last_updated_by: lastBy(r),
      rate_item_id: r.rate_item_id,
      line: byId.get(r.rate_item_id)?.label ?? null,
      client_rate: r.client_rate,
    })),
    billing: locked ? lockedBilling(lockedLines) : billing,
    problems: locked ? [] : [...problems],
  };
}

/** The lines as they were written at Move to Finance. */
function lockedBilling(rows) {
  const lines = rows.map((r) => ({
    rate_item_id: r.rate_item_id,
    label: r.description,
    unit: r.unit,
    trade_id: r.trade_id,
    quantity: num(r.quantity),
    client_rate: num(r.client_rate),
    vendor_rate: num(r.vendor_rate),
    client_total: num(r.client_price),
    vendor_total: num(r.vendor_price),
  }));
  const client_total = Math.round(lines.reduce((s, l) => s + (l.client_total ?? 0), 0) * 100) / 100;
  const vendor_total = Math.round(lines.reduce((s, l) => s + (l.vendor_total ?? 0), 0) * 100) / 100;
  return {
    lines,
    client_total,
    vendor_total,
    margin_pct: client_total > 0 ? Math.round(((client_total - vendor_total) / client_total) * 1000) / 10 : null,
    unpriced: 0,
    ready_to_close: true,
  };
}

/* ── Move to finance / back to ops ───────────────────────────────────── */

/**
 * Writes a program work order's lines into WorkOrderServices and copies the
 * rates onto its entries and completed units. Throws ProgramWorkOrderError(409)
 * when it isn't ready: units still open, lines without a rate, or nothing to
 * bill. Does nothing for a standard work order. Call inside the Move to
 * Finance transaction, BEFORE the phase changes.
 */
export async function lockProgramLines(tx, workOrderId) {
  const view = await loadProgramWorkOrder(tx, workOrderId);
  if (!view) return null;
  if (view.locked) return view.billing;
  const b = view.billing;
  const open = b.units.open;
  if (open) {
    throw new ProgramWorkOrderError(409, `${open} unit${open === 1 ? " is" : "s are"} still open. Every unit has to be complete or removed first.`);
  }
  if (view.problems.length) throw new ProgramWorkOrderError(409, `Fix the pricing first: ${view.problems.join("; ")}`);
  if (!b.lines.length) throw new ProgramWorkOrderError(409, "Nothing to bill yet: log hours or complete units first");

  // Replace any earlier program lines (from a previous trip to finance).
  await tx.workOrderServices.deleteMany({ where: { work_order_id: workOrderId, rate_item_id: { not: null } } });
  await tx.workOrderServices.createMany({ data: toServiceRows(workOrderId, b.lines) });

  for (const e of view.entries) {
    await tx.workEntries.update({ where: { id: e.id }, data: { client_rate: e.client_rate, vendor_rate: e.vendor_rate } });
  }
  const loaded = await tx.equipmentRecords.findMany({
    where: { program_work_order_id: view.id, status: "complete" },
    include: { Equipment: { select: { tonnage: true } } },
  });
  const unitById = new Map(view.units.map((u) => [u.id, u]));
  for (const r of loaded) {
    const u = unitById.get(r.id);
    const item = view.rate_items.find((i) => i.id === u?.rate_item_id);
    const line = b.lines.find((l) => l.rate_item_id === item?.id);
    await tx.equipmentRecords.update({
      where: { id: r.id },
      data: { rate_item_id: item?.id ?? null, client_rate: line?.client_rate ?? null, vendor_rate: line?.vendor_rate ?? null },
    });
  }
  return b;
}

/**
 * Sending a program work order back to ops: its program lines come off the
 * work order so the totals follow the current rates again. Call inside the
 * Send Back to Ops transaction.
 */
export async function unlockProgramLines(tx, workOrderId) {
  const pwo = await tx.programWorkOrders.findUnique({ where: { work_order_id: workOrderId }, select: { id: true } });
  if (!pwo) return;
  await tx.workOrderServices.deleteMany({ where: { work_order_id: workOrderId, rate_item_id: { not: null } } });
}

/* ── Work order MSA ──────────────────────────────────────────────────── */

/**
 * What a program work order's MSA sends the vendor: one pricing-table line
 * per active line on the program, at the vendor's rate for this site. The
 * vendor agrees to every rate before going out, so a line without one blocks
 * the send.
 * Returns null for a standard work order, otherwise
 *   { lines: [{ rate_item_id, label, unit, vendor_rate }], missing: [labels], template_id }
 */
export async function programMsaTerms(prisma, workOrderId) {
  const view = await loadProgramWorkOrder(prisma, workOrderId);
  if (!view) return null;
  const lines = view.rate_items
    .filter((i) => i.active)
    .map((i) => ({ rate_item_id: i.id, label: i.label, unit: i.unit, vendor_rate: i.vendor_rate }));
  return {
    program: view.program.name,
    vendor: view.vendor,
    lines,
    missing: view.vendor_id ? lines.filter((l) => l.vendor_rate == null).map((l) => l.label) : [],
    no_vendor: !view.vendor_id,
    template_id: view.msa_template_id ?? process.env.PANDADOC_PROGRAM_MSA_ID ?? null,
  };
}

/** PandaDoc pricing table rows for those terms (quantity 0: the count comes later). */
export function programPricingTable(terms, sectionTitle) {
  return [
    {
      name: "Pricing Table 1",
      data_merge: true,
      sections: [
        {
          title: sectionTitle,
          default: false,
          rows: terms.lines.map((l) => ({
            options: { qty_editable: false },
            data: {
              Name: l.label,
              Description: "",
              Price: Number(l.vendor_rate),
              QTY: 0,
              Subtotal: 0,
              Volume: 1,
              Unit: l.unit,
              AddlInfo: `Price per ${l.unit}`,
            },
          })),
        },
      ],
    },
  ];
}
