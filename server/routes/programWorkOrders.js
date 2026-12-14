/**
 * Program work orders: PM, hourly and other rate-card work.
 *
 *   GET    /api/program-work-orders/programs?site_id=12   active programs for that site's client
 *   GET    /api/program-work-orders/programs?client_id=3  (or by client, for rounds)
 *   GET    /api/program-work-orders/:workOrderId          the Program tab: lines, totals, hours, units
 *
 * Hours (and anything else ops counts) — only while the work order is in ops
 *   POST   /api/program-work-orders/:workOrderId/entries            { rate_item_id, work_date, people, amount, notes, user_id }
 *   PATCH  /api/program-work-orders/:workOrderId/entries/:entryId   same fields
 *   DELETE /api/program-work-orders/:workOrderId/entries/:entryId   { user_id }
 *
 * Units (equipment programs) — only while the work order is in ops
 *   POST   /api/program-work-orders/:workOrderId/units              { barcode, make, model, tonnage, location, user_id }
 *   PATCH  /api/program-work-orders/:workOrderId/units/:recordId    { status: complete|open|removed, removed_reason, user_id }
 *     Marking done with required answers or photos missing needs { confirm_incomplete: true }.
 *   GET    /api/program-work-orders/:workOrderId/units/:recordId/form  the unit's form: every answer and photo, what's missing
 *   PATCH  /api/program-work-orders/:workOrderId/units/:recordId/form  { answers: { key: value }, user_id }  fill in for the vendor
 *     Units complete themselves once everything required is in (portal and
 *     here), and reopen if something that was there is taken away.
 *
 * Vendor rates and the MSA
 *   PUT    /api/program-work-orders/:workOrderId/vendor-rates  { rates: [{ rate_item_id, vendor_rate|null }], user_id }
 *     What this work order's vendor agreed to, per line. Belongs to this work order only.
 *   GET    /api/program-work-orders/:workOrderId/msa-terms     the lines and rates the MSA will send, and what's missing
 *
 * Rounds
 *   GET    /api/program-work-orders/round-options             clients with programs, work order types
 *   GET    /api/program-work-orders/round-sites?client_id=3   that client's sites
 *   GET    /api/program-work-orders/rounds?client_id=3
 *   POST   /api/program-work-orders/rounds/preview  { client_id, program_ids, site_ids? }    what would be created
 *   POST   /api/program-work-orders/rounds          { client_id, name, starts_on, due_on, notes, program_ids,
 *                                                     site_ids?, type, user_id }
 *     site_ids left out = every site of the client.
 *
 * Mount: app.use("/api/program-work-orders", programWorkOrdersRouter(prisma));
 * Single work orders are created by POST /api/workorders with program_id (see CHANGES.md).
 */
import { Router } from "express";
import multer from "multer";
import { uploadToBlob } from "../services/blob/uploadToBlob.js";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library";
import { dateText, listText, logActivities, logActivity, moneyText } from "../utils/logActivity.js";
import {
  ProgramWorkOrderError,
  WORK_ORDER_ENTITY_TYPE_ID,
  attachProgram,
  checkProgramFor,
  loadProgramWorkOrder,
  missingPhotos,
  photoSlotsOf,
  programMsaTerms,
} from "../services/programs/programWorkOrders.js";
import {
  RECORD_INCLUDE,
  UnitFormError,
  definitionOf,
  recordMissing,
  saveAnswers,
  syncStatus,
  unitForm,
} from "../services/programs/unitForms.js";
import { fieldsOf } from "../services/programs/forms.js";

// Unit photos go in the same Azure container as work order attachments.
const PHOTOS_CONTAINER = "workorder-attachments";
const PHOTO_MAX_MB = 25;
const PHOTOS_PER_UPLOAD = 10;
const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PHOTO_MAX_MB * 1024 * 1024, files: PHOTOS_PER_UPLOAD },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
});

const SITE_ENTITY_TYPE_ID = 2;
const AMOUNT_MAX = 100000;
const PEOPLE_MAX = 1000;
const ROUND_MAX_SITES = 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const idParam = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const userIdOf = (req) => Number(req.body?.user_id ?? req.query?.user_id) || null;
const trim = (v) => (typeof v === "string" ? v.trim() : v);
/** Who changed a unit, for EquipmentRecords: someone here, not the vendor. */
const opsActor = (userId) => ({ updated_by: userId, updated_by_vendor_user_id: null });
/** ". The unit is complete" after a change that completed or reopened it. */
const statusNote = (changed) => (changed === "complete" ? ". The unit is complete" : changed === "open" ? ". The unit is open again" : "");

function fail(res, e, what) {
  if (e instanceof UnitFormError) return res.status(e.status).json({ error: e.message, ...e.extra });
  if (e instanceof ProgramWorkOrderError) return res.status(e.status).json({ error: e.message, ...(e.field && { field: e.field }) });
  if (e instanceof PrismaClientKnownRequestError && e.code === "P2002") {
    return res.status(409).json({ error: "That's already taken. Pick another." });
  }
  console.error(`Error ${what}:`, e);
  return res.status(500).json({ error: "Internal Server Error" });
}

function generateRandomSixDigit() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export default function programWorkOrdersRouter(prisma) {
  const router = Router();

  const requireUser = (req, res) => {
    const userId = userIdOf(req);
    if (!userId) res.status(400).json({ error: "user_id is required" });
    return userId;
  };

  /** The program work order, refusing changes once it's in finance. */
  const editable = async (workOrderId) => {
    const pwo = await prisma.programWorkOrders.findUnique({
      where: { work_order_id: workOrderId },
      include: {
        Program: { include: { RateItems: true, EquipmentType: { select: { name: true } } } },
        WorkOrder: { select: { id: true, phase: true, site_id: true, work_order_number: true } },
      },
    });
    if (!pwo) throw new ProgramWorkOrderError(404, "This isn't a program work order");
    if (pwo.WorkOrder.phase === "finance") {
      throw new ProgramWorkOrderError(409, "This work order is in finance, so its lines are locked. Send it back to ops to change them.");
    }
    return pwo;
  };

  const view = async (res, workOrderId) => res.json(await loadProgramWorkOrder(prisma, workOrderId));

  /* ── Programs to pick from ─────────────────────────────────────────── */

  router.get("/programs", async (req, res) => {
    try {
      let clientId = idParam(req.query.client_id);
      const siteId = idParam(req.query.site_id);
      if (!clientId && siteId) {
        clientId = (await prisma.sites.findUnique({ where: { id: siteId }, select: { client_id: true } }))?.client_id ?? null;
      }
      if (!clientId) return res.json([]);
      const programs = await prisma.workOrderPrograms.findMany({
        where: { client_id: clientId, active: true },
        orderBy: { name: "asc" },
        include: { EquipmentType: { select: { name: true } }, RateItems: { where: { active: true }, select: { id: true } } },
      });
      res.json(
        programs.map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category,
          scope_of_work: p.scope_of_work,
          uses_equipment: p.uses_equipment,
          equipment_type: p.EquipmentType?.name ?? null,
          equipment_mode: p.equipment_mode,
          uses_rounds: p.uses_rounds,
          line_count: p.RateItems.length,
        })),
      );
    } catch (e) {
      fail(res, e, "listing programs");
    }
  });

  /* ── Rounds (before /:workOrderId) ─────────────────────────────────── */

  /** For the Start a round dialog: clients with active programs, and the work order types in use. */
  router.get("/round-options", async (req, res) => {
    try {
      const [programs, types] = await Promise.all([
        prisma.workOrderPrograms.findMany({
          where: { active: true },
          orderBy: { name: "asc" },
          include: { Client: { select: { client: true } }, EquipmentType: { select: { name: true } } },
        }),
        prisma.workOrders.findMany({ distinct: ["type"], select: { type: true } }),
      ]);
      const clients = new Map();
      for (const p of programs) {
        const c = clients.get(p.client_id) ?? { id: p.client_id, client: p.Client?.client ?? `Client #${p.client_id}`, programs: [] };
        c.programs.push({ id: p.id, name: p.name, uses_rounds: p.uses_rounds, uses_equipment: p.uses_equipment, equipment_type: p.EquipmentType?.name ?? null });
        clients.set(p.client_id, c);
      }
      res.json({
        clients: [...clients.values()].sort((a, b) => a.client.localeCompare(b.client)),
        types: types.map((t) => t.type).filter(Boolean).sort(),
      });
    } catch (e) {
      fail(res, e, "loading round options");
    }
  });

  /** A client's sites, for picking which ones a round covers. */
  router.get("/round-sites", async (req, res) => {
    const clientId = idParam(req.query.client_id);
    if (!clientId) return res.status(400).json({ error: "client_id is required" });
    try {
      const sites = await prisma.sites.findMany({
        where: { client_id: clientId, sandbox: false },
        select: { id: true, store: true, mailing_city: true, mailing_state: true },
        orderBy: [{ store: "asc" }, { id: "asc" }],
      });
      res.json(sites.map((s) => ({ id: s.id, store: s.store || `Site #${s.id}`, place: [s.mailing_city, s.mailing_state].filter(Boolean).join(", ") })));
    } catch (e) {
      fail(res, e, "loading sites");
    }
  });

  router.get("/rounds", async (req, res) => {
    const clientId = idParam(req.query.client_id);
    if (!clientId) return res.status(400).json({ error: "client_id is required" });
    try {
      const rounds = await prisma.programRounds.findMany({
        where: { client_id: clientId },
        orderBy: { created_at: "desc" },
        include: {
          WorkOrders: { select: { WorkOrder: { select: { phase: true, Status: { select: { name: true } } } } } },
          CreatedBy: { select: { name: true } },
        },
      });
      res.json(
        rounds.map((r) => ({
          id: r.id,
          name: r.name,
          starts_on: r.starts_on,
          due_on: r.due_on,
          notes: r.notes,
          created_at: r.created_at,
          created_by: r.CreatedBy?.name ?? null,
          work_orders: r.WorkOrders.length,
          in_finance: r.WorkOrders.filter((w) => w.WorkOrder.phase === "finance").length,
        })),
      );
    } catch (e) {
      fail(res, e, "listing rounds");
    }
  });

  /** Works out a round's work orders: one per site per program. */
  const planRound = async ({ client_id, program_ids, site_ids }) => {
    const clientId = idParam(client_id);
    if (!clientId) throw new ProgramWorkOrderError(400, "Pick the client");
    const programIds = (Array.isArray(program_ids) ? program_ids : []).map(idParam).filter(Boolean);
    if (!programIds.length) throw new ProgramWorkOrderError(400, "Pick at least one program", { field: "program_ids" });

    const programs = await prisma.workOrderPrograms.findMany({
      where: { id: { in: programIds }, client_id: clientId, active: true },
      include: { RateItems: { where: { active: true }, select: { id: true } } },
    });
    if (programs.length !== programIds.length) throw new ProgramWorkOrderError(400, "A program isn't active or isn't for this client");

    const allSites = await prisma.sites.findMany({
      where: { client_id: clientId, sandbox: false },
      select: { id: true, store: true, mailing_city: true, mailing_state: true },
      orderBy: [{ store: "asc" }, { id: "asc" }],
    });
    let sites = allSites;
    if (Array.isArray(site_ids)) {
      const wanted = new Set(site_ids.map(idParam).filter(Boolean));
      sites = allSites.filter((s) => wanted.has(s.id));
      if (sites.length !== wanted.size) throw new ProgramWorkOrderError(400, "A site isn't one of this client's sites", { field: "site_ids" });
    }
    if (!sites.length) throw new ProgramWorkOrderError(400, "Pick at least one site", { field: "site_ids" });
    if (sites.length > ROUND_MAX_SITES) throw new ProgramWorkOrderError(400, `Keep a round under ${ROUND_MAX_SITES} sites`);

    const siteIds = sites.map((s) => s.id);
    const [unitCounts, assessed] = await Promise.all([
      prisma.equipment.groupBy({
        by: ["site_id", "equipment_type_id"],
        where: { site_id: { in: siteIds }, status: "active" },
        _count: { _all: true },
      }),
      prisma.programWorkOrders.findMany({
        where: { program_id: { in: programs.filter((p) => p.equipment_mode === "assessment").map((p) => p.id) }, site_id: { in: siteIds } },
        select: { program_id: true, site_id: true },
      }),
    ]);
    const units = new Map(unitCounts.map((u) => [`${u.site_id}|${u.equipment_type_id}`, u._count._all]));
    const assessedKey = new Set(assessed.map((a) => `${a.program_id}|${a.site_id}`));
    const rows = [];
    for (const p of programs) {
      for (const s of sites) {
        const skip = assessedKey.has(`${p.id}|${s.id}`) ? "Already assessed" : null;
        rows.push({
          program_id: p.id,
          program: p.name,
          site_id: s.id,
          site: s.store || `Site #${s.id}`,
          place: [s.mailing_city, s.mailing_state].filter(Boolean).join(", "),
          units: p.uses_equipment ? units.get(`${s.id}|${p.equipment_type_id}`) ?? 0 : null,
          skip,
        });
      }
    }
    const make = rows.filter((r) => !r.skip);
    return {
      clientId,
      programs,
      rows,
      summary: {
        work_orders: make.length,
        skipped: rows.length - make.length,
        no_units: make.filter((r) => r.units === 0).length,
        no_lines: programs.filter((p) => !p.RateItems.length).map((p) => p.name),
      },
    };
  };

  router.post("/rounds/preview", async (req, res) => {
    try {
      const plan = await planRound(req.body ?? {});
      res.json({ rows: plan.rows, summary: plan.summary });
    } catch (e) {
      fail(res, e, "previewing a round");
    }
  });

  router.post("/rounds", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const body = req.body ?? {};
    try {
      const name = trim(body.name);
      if (!name) throw new ProgramWorkOrderError(400, "Give the round a name", { field: "name" });
      if (name.length > 100) throw new ProgramWorkOrderError(400, "Keep the name under 100 characters", { field: "name" });
      const type = trim(body.type);
      if (!type) throw new ProgramWorkOrderError(400, "Pick the work order type", { field: "type" });
      for (const f of ["starts_on", "due_on"]) {
        if (body[f] && !DAY_RE.test(body[f])) throw new ProgramWorkOrderError(400, "Dates must be YYYY-MM-DD", { field: f });
      }
      if (!body.due_on) throw new ProgramWorkOrderError(400, "Pick the due date", { field: "due_on" });
      if (body.starts_on && body.starts_on > body.due_on) throw new ProgramWorkOrderError(400, "The start can't be after the due date", { field: "starts_on" });
      const notes = trim(body.notes) || null;
      if (notes && notes.length > 1000) throw new ProgramWorkOrderError(400, "Keep the notes under 1,000 characters", { field: "notes" });

      const plan = await planRound(body);
      const make = plan.rows.filter((r) => !r.skip);
      if (!make.length) throw new ProgramWorkOrderError(400, "Every site picked was skipped, so there's nothing to create");
      if (plan.summary.no_lines.length) {
        throw new ProgramWorkOrderError(400, `${listText(plan.summary.no_lines)} ${plan.summary.no_lines.length === 1 ? "has" : "have"} no lines yet`);
      }
      const employee = await prisma.employees.findUnique({ where: { id: userId }, select: { email: true } });
      const programById = new Map(plan.programs.map((p) => [p.id, p]));

      // Numbers are picked up front so one collision doesn't undo the round.
      const taken = new Set();
      const numbers = [];
      while (numbers.length < make.length) {
        const batch = Array.from({ length: make.length - numbers.length + 5 }, () => `NFC-${generateRandomSixDigit()}`).filter((n) => !taken.has(n));
        const used = new Set(
          (await prisma.workOrders.findMany({ where: { work_order_number: { in: batch } }, select: { work_order_number: true } })).map((w) => w.work_order_number),
        );
        for (const n of batch) {
          if (!used.has(n) && !taken.has(n) && numbers.length < make.length) {
            taken.add(n);
            numbers.push(n);
          }
        }
      }

      const result = await prisma.$transaction(
        async (tx) => {
          const round = await tx.programRounds.create({
            data: {
              client_id: plan.clientId,
              name,
              starts_on: body.starts_on ? new Date(`${body.starts_on}T00:00:00Z`) : null,
              due_on: new Date(`${body.due_on}T00:00:00Z`),
              notes,
              created_by: userId,
            },
          });
          const created = [];
          for (const [i, r] of make.entries()) {
            const program = programById.get(r.program_id);
            const wo = await tx.workOrders.create({
              data: {
                site_id: r.site_id,
                status_id: 1,
                work_order_number: numbers[i],
                created_by_email: employee?.email ?? "",
                type,
                // Rounds start blank: the vendor is picked per work order,
                // since it may not be the same one as last round.
                vendor_id: null,
                start_date: body.starts_on ? new Date(`${body.starts_on}T12:00:00Z`) : null,
                due_date: new Date(`${body.due_on}T12:00:00Z`),
                scope_of_work: program.scope_of_work,
              },
            });
            const { units } = await attachProgram(tx, { workOrder: wo, program, roundId: round.id });
            created.push({ work_order_id: wo.id, work_order_number: wo.work_order_number, site_id: r.site_id, program: program.name, units });
          }
          await logActivities(
            tx,
            created.flatMap((c) => [
              {
                entityTypeId: WORK_ORDER_ENTITY_TYPE_ID,
                entityId: c.work_order_id,
                userId,
                action: `Created work order ${c.work_order_number} for ${c.program}, round ${name}`,
              },
              {
                entityTypeId: SITE_ENTITY_TYPE_ID,
                entityId: c.site_id,
                userId,
                action: `Created ${c.program} work order ${c.work_order_number} (round ${name})`,
              },
            ]),
          );
          return { round, created };
        },
        { timeout: 120000 },
      );

      res.status(201).json({
        round: { id: result.round.id, name: result.round.name },
        created: result.created,
        skipped: plan.rows.filter((r) => r.skip),
      });
    } catch (e) {
      fail(res, e, "creating a round");
    }
  });

  /* ── The Program tab ───────────────────────────────────────────────── */

  router.get("/:workOrderId", async (req, res) => {
    const woId = idParam(req.params.workOrderId);
    if (!woId) return res.status(400).json({ error: "Invalid work order id" });
    try {
      const out = await loadProgramWorkOrder(prisma, woId);
      if (!out) return res.status(404).json({ error: "This isn't a program work order" });
      res.json(out);
    } catch (e) {
      fail(res, e, "loading a program work order");
    }
  });

  /* ── Hours and other counted entries ───────────────────────────────── */

  const entryData = (body, pwo, current = null) => {
    const pick = (k) => (k in body ? body[k] : current?.[k]);
    const itemId = idParam(pick("rate_item_id"));
    const item = pwo.Program.RateItems.find((i) => i.id === itemId);
    if (!item) throw new ProgramWorkOrderError(400, "Pick a line from this work order's program", { field: "rate_item_id" });
    if (item.quantity_source !== "entries") throw new ProgramWorkOrderError(400, `${item.label} is counted from units, not logged`, { field: "rate_item_id" });
    if (!item.active && (!current || current.rate_item_id !== item.id)) throw new ProgramWorkOrderError(400, `${item.label} is retired`, { field: "rate_item_id" });

    const rawDate = pick("work_date");
    const day = rawDate instanceof Date ? rawDate.toISOString().slice(0, 10) : rawDate || null;
    if (day && !DAY_RE.test(day)) throw new ProgramWorkOrderError(400, "The date must be YYYY-MM-DD", { field: "work_date" });

    const people = Number(pick("people") ?? 1);
    if (!Number.isInteger(people) || people < 1 || people > PEOPLE_MAX) throw new ProgramWorkOrderError(400, "People must be a whole number, 1 or more", { field: "people" });
    const amount = Number(String(pick("amount") ?? "").replace(/,/g, ""));
    if (!Number.isFinite(amount) || amount <= 0 || amount > AMOUNT_MAX) {
      throw new ProgramWorkOrderError(400, item.unit === "hour" ? "Hours must be more than 0" : "The amount must be more than 0", { field: "amount" });
    }
    if (item.unit === "hour" && amount > 24) throw new ProgramWorkOrderError(400, "That's more than 24 hours each in a day", { field: "amount" });
    const notes = trim(pick("notes")) || null;
    if (notes && notes.length > 500) throw new ProgramWorkOrderError(400, "Keep the note under 500 characters", { field: "notes" });

    return {
      item,
      data: {
        rate_item_id: item.id,
        work_date: day ? new Date(`${day}T00:00:00Z`) : null,
        people,
        amount: Math.round(amount * 100) / 100,
        notes,
      },
    };
  };

  const entryText = (item, d) => {
    const qty = item.unit === "hour" ? `${d.people === 1 ? "" : `${d.people} × `}${d.amount} ${d.amount === 1 ? "hour" : "hours"}` : `${d.people * d.amount} ${item.unit}`;
    const when = d.work_date ? ` on ${dateText(d.work_date)}` : "";
    return `${item.label}: ${qty}${when}`;
  };

  router.post("/:workOrderId/entries", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const woId = idParam(req.params.workOrderId);
    try {
      const pwo = await editable(woId);
      const { item, data } = entryData(req.body ?? {}, pwo);
      await prisma.$transaction(async (tx) => {
        await tx.workEntries.create({ data: { ...data, program_work_order_id: pwo.id, entered_by: userId } });
        await logActivity(tx, { entityTypeId: WORK_ORDER_ENTITY_TYPE_ID, entityId: woId, userId, action: `Logged ${entryText(item, data)}` });
      });
      await view(res.status(201), woId);
    } catch (e) {
      fail(res, e, "logging an entry");
    }
  });

  router.patch("/:workOrderId/entries/:entryId", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const woId = idParam(req.params.workOrderId);
    const entryId = idParam(req.params.entryId);
    try {
      const pwo = await editable(woId);
      const current = await prisma.workEntries.findFirst({ where: { id: entryId, program_work_order_id: pwo.id } });
      if (!current) throw new ProgramWorkOrderError(404, "Entry not found");
      const { item, data } = entryData(req.body ?? {}, pwo, { ...current, amount: Number(current.amount) });
      const before = pwo.Program.RateItems.find((i) => i.id === current.rate_item_id);
      await prisma.$transaction(async (tx) => {
        await tx.workEntries.update({ where: { id: entryId }, data });
        await logActivity(tx, {
          entityTypeId: WORK_ORDER_ENTITY_TYPE_ID,
          entityId: woId,
          userId,
          action: `Changed ${entryText(before, { ...current, amount: Number(current.amount) })} to ${entryText(item, data)}`,
        });
      });
      await view(res, woId);
    } catch (e) {
      fail(res, e, "changing an entry");
    }
  });

  router.delete("/:workOrderId/entries/:entryId", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const woId = idParam(req.params.workOrderId);
    const entryId = idParam(req.params.entryId);
    try {
      const pwo = await editable(woId);
      const current = await prisma.workEntries.findFirst({ where: { id: entryId, program_work_order_id: pwo.id } });
      if (!current) throw new ProgramWorkOrderError(404, "Entry not found");
      const item = pwo.Program.RateItems.find((i) => i.id === current.rate_item_id);
      await prisma.$transaction(async (tx) => {
        await tx.workEntries.delete({ where: { id: entryId } });
        await logActivity(tx, {
          entityTypeId: WORK_ORDER_ENTITY_TYPE_ID,
          entityId: woId,
          userId,
          action: `Deleted ${entryText(item, { ...current, amount: Number(current.amount) })}`,
        });
      });
      await view(res, woId);
    } catch (e) {
      fail(res, e, "deleting an entry");
    }
  });

  /* ── Units ─────────────────────────────────────────────────────────── */

  router.post("/:workOrderId/units", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const woId = idParam(req.params.workOrderId);
    const body = req.body ?? {};
    try {
      const pwo = await editable(woId);
      const p = pwo.Program;
      if (!p.uses_equipment || !p.equipment_type_id || !p.form_id) throw new ProgramWorkOrderError(400, "This program doesn't track equipment");
      const barcode = trim(body.barcode);
      if (!barcode) throw new ProgramWorkOrderError(400, "Enter the barcode", { field: "barcode" });
      if (barcode.length > 50) throw new ProgramWorkOrderError(400, "Keep the barcode under 50 characters", { field: "barcode" });
      const tonnage = body.tonnage == null || body.tonnage === "" ? null : Number(body.tonnage);
      if (tonnage != null && !(Number.isFinite(tonnage) && tonnage >= 0 && tonnage < 10000)) {
        throw new ProgramWorkOrderError(400, "Tonnage must be a number", { field: "tonnage" });
      }
      const text = (k, max) => {
        const v = trim(body[k]) || null;
        if (v && v.length > max) throw new ProgramWorkOrderError(400, `Keep the ${k.replace("_", " ")} under ${max} characters`, { field: k });
        return v;
      };
      const details = { make: text("make", 100), model: text("model", 100), serial_number: text("serial_number", 100), location: text("location", 200) };

      const siteId = pwo.WorkOrder.site_id;
      const existing = await prisma.equipment.findUnique({ where: { site_id_barcode: { site_id: siteId, barcode } } });
      if (existing && existing.equipment_type_id !== p.equipment_type_id) {
        throw new ProgramWorkOrderError(409, `Barcode ${barcode} is already on a different kind of equipment at this site`, { field: "barcode" });
      }
      if (existing) {
        const onWo = await prisma.equipmentRecords.findFirst({ where: { program_work_order_id: pwo.id, equipment_id: existing.id } });
        if (onWo) throw new ProgramWorkOrderError(409, `Unit ${barcode} is already on this work order`, { field: "barcode" });
      }

      await prisma.$transaction(async (tx) => {
        const unit = existing
          ? await tx.equipment.update({
              where: { id: existing.id },
              data: { status: "active", removed_at: null, removed_reason: null, ...(tonnage != null && { tonnage }) },
            })
          : await tx.equipment.create({
              data: {
                site_id: siteId,
                equipment_type_id: p.equipment_type_id,
                barcode,
                ...details,
                tonnage,
                found_on_program_work_order_id: pwo.id,
                created_by: userId,
              },
            });
        await tx.equipmentRecords.create({ data: { program_work_order_id: pwo.id, equipment_id: unit.id, form_id: p.form_id } });
        const what = `unit ${barcode}${tonnage != null ? ` (${tonnage} tons)` : ""}`;
        await logActivities(tx, [
          { entityTypeId: WORK_ORDER_ENTITY_TYPE_ID, entityId: woId, userId, action: existing ? `Added ${what} to the work order` : `Added new ${what}` },
          !existing && { entityTypeId: SITE_ENTITY_TYPE_ID, entityId: siteId, userId, action: `Added ${p.EquipmentType?.name ?? "equipment"} ${what} on ${pwo.WorkOrder.work_order_number}` },
        ]);
      });
      await view(res.status(201), woId);
    } catch (e) {
      fail(res, e, "adding a unit");
    }
  });

  router.patch("/:workOrderId/units/:recordId", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const woId = idParam(req.params.workOrderId);
    const recordId = idParam(req.params.recordId);
    const { status } = req.body ?? {};
    try {
      const pwo = await editable(woId);
      if (!["complete", "open", "removed"].includes(status)) throw new ProgramWorkOrderError(400, "status must be complete, open or removed");
      const rec = await prisma.equipmentRecords.findFirst({
        where: { id: recordId, program_work_order_id: pwo.id },
        include: { Equipment: { select: { id: true, barcode: true } } },
      });
      if (!rec) throw new ProgramWorkOrderError(404, "Unit not found on this work order");
      if (rec.status === status) return view(res, woId);

      // Marking a unit done with required answers or photos missing needs a
      // second click: { confirm_incomplete: true }. Ops can go ahead (the
      // vendor may have sent them another way), but not by accident.
      const confirmed = Boolean(req.body.confirm_incomplete || req.body.confirm_missing_photos);
      let missing = [];
      if (status === "complete") {
        const full = await prisma.equipmentRecords.findUnique({ where: { id: recordId }, include: RECORD_INCLUDE });
        missing = recordMissing(definitionOf(full.Form), full).map((m) => m.label);
        if (missing.length && !confirmed) {
          return res.status(409).json({
            error: `${rec.Equipment.barcode} still needs: ${listText(missing)}`,
            needs_confirm: true,
            missing,
            missing_photos: missingPhotos(full.Form, full.Photos),
          });
        }
      }
      const reason = trim(req.body.removed_reason) || null;
      if (status === "removed" && !reason) throw new ProgramWorkOrderError(400, "Say why the unit is being removed", { field: "removed_reason" });
      if (reason && reason.length > 300) throw new ProgramWorkOrderError(400, "Keep the reason under 300 characters", { field: "removed_reason" });

      const barcode = rec.Equipment.barcode;
      await prisma.$transaction(async (tx) => {
        await tx.equipmentRecords.update({
          where: { id: recordId },
          data: {
            status,
            removed_reason: status === "removed" ? reason : null,
            completed_at: status === "complete" ? new Date() : null,
            updated_by: userId,
          },
        });
        // A removed unit is gone from the site: it won't be listed next round.
        if (status === "removed" || rec.status === "removed") {
          await tx.equipment.update({
            where: { id: rec.Equipment.id },
            data:
              status === "removed"
                ? { status: "removed", removed_at: new Date(), removed_reason: reason }
                : { status: "active", removed_at: null, removed_reason: null },
          });
        }
        const action =
          status === "complete"
            ? missing.length
              ? `Marked unit ${barcode} complete with things still missing: ${listText(missing)}`
              : `Marked unit ${barcode} complete`
            : status === "removed"
              ? `Removed unit ${barcode}: ${reason}`
              : rec.status === "removed"
                ? `Put unit ${barcode} back on the work order`
                : `Reopened unit ${barcode}`;
        await logActivities(tx, [
          { entityTypeId: WORK_ORDER_ENTITY_TYPE_ID, entityId: woId, userId, action },
          (status === "removed" || rec.status === "removed") && {
            entityTypeId: SITE_ENTITY_TYPE_ID,
            entityId: pwo.WorkOrder.site_id,
            userId,
            action: status === "removed" ? `Removed unit ${barcode} from the site: ${reason}` : `Put unit ${barcode} back on the site`,
          },
        ]);
      });
      await view(res, woId);
    } catch (e) {
      fail(res, e, "updating a unit");
    }
  });

  /* ── Editing a unit's details ───────────────────────────────────────── */

  // body: any of { barcode, make, model, serial_number, tonnage, manufacture_year, location, user_id }.
  // These are the unit's own details (Equipment), so a fix carries to later
  // rounds. A tonnage change moves the unit to the right line straight away.
  router.patch("/:workOrderId/units/:recordId/details", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const woId = idParam(req.params.workOrderId);
    const recordId = idParam(req.params.recordId);
    const body = req.body ?? {};
    try {
      const pwo = await editable(woId);
      const rec = await prisma.equipmentRecords.findFirst({
        where: { id: recordId, program_work_order_id: pwo.id },
        include: RECORD_INCLUDE,
      });
      if (!rec) throw new ProgramWorkOrderError(404, "Unit not found on this work order");
      if (rec.status === "removed") throw new ProgramWorkOrderError(400, "This unit was removed. Put it back first.");
      const unit = rec.Equipment;

      const LABELS = { barcode: "barcode", make: "make", model: "model", serial_number: "serial number", tonnage: "tonnage", manufacture_year: "year", location: "location" };
      const MAX = { barcode: 50, make: 100, model: 100, serial_number: 100, location: 200 };
      const data = {};
      for (const k of Object.keys(LABELS)) {
        if (!(k in body)) continue;
        let v = trim(body[k]);
        if (v === "" || v == null) v = null;
        if (k === "barcode" && !v) throw new ProgramWorkOrderError(400, "The barcode can't be empty", { field: k });
        if (k === "tonnage" && v != null) {
          v = Number(v);
          if (!(Number.isFinite(v) && v >= 0 && v < 10000)) throw new ProgramWorkOrderError(400, "Tonnage must be a number", { field: k });
        }
        if (k === "manufacture_year" && v != null) {
          v = Number(v);
          const max = new Date().getFullYear() + 1;
          if (!(Number.isInteger(v) && v >= 1950 && v <= max)) throw new ProgramWorkOrderError(400, `Year must be between 1950 and ${max}`, { field: k });
        }
        if (MAX[k] && v && v.length > MAX[k]) throw new ProgramWorkOrderError(400, `Keep the ${LABELS[k]} under ${MAX[k]} characters`, { field: k });
        const before = k === "tonnage" ? (unit.tonnage == null ? null : Number(unit.tonnage)) : unit[k] ?? null;
        if (v !== before) data[k] = v;
      }
      if (!Object.keys(data).length) return view(res, woId);

      if (data.barcode) {
        const clash = await prisma.equipment.findUnique({
          where: { site_id_barcode: { site_id: unit.site_id, barcode: data.barcode } },
          select: { id: true },
        });
        if (clash && clash.id !== unit.id) throw new ProgramWorkOrderError(409, `Another unit at this site already has barcode ${data.barcode}`, { field: "barcode" });
      }

      const show = (k, v) => (v == null ? "blank" : k === "tonnage" ? `${v} tons` : String(v));
      const changes = Object.entries(data).map(([k, v]) => `${LABELS[k]} to ${show(k, v)}`);
      await prisma.$transaction(async (tx) => {
        await tx.equipment.update({ where: { id: unit.id }, data });
        await tx.equipmentRecords.update({ where: { id: rec.id }, data: opsActor(userId) });
        // Make, model, tonnage… can be questions on the form too.
        const changed = await syncStatus(tx, definitionOf(rec.Form), rec.id, opsActor(userId), rec);
        await logActivities(tx, [
          { entityTypeId: WORK_ORDER_ENTITY_TYPE_ID, entityId: woId, userId, action: `Updated unit ${unit.barcode}: ${changes.join(", ")}${statusNote(changed)}` },
          { entityTypeId: SITE_ENTITY_TYPE_ID, entityId: unit.site_id, userId, action: `Updated unit ${unit.barcode}: ${changes.join(", ")}` },
        ]);
      });
      await view(res, woId);
    } catch (e) {
      fail(res, e, "updating a unit");
    }
  });

  /* ── Unit photos ─────────────────────────────────────────────────────── */

  /** The unit's record with its form and photos, or a 404. */
  const unitFor = async (pwo, recordId) => {
    const rec = await prisma.equipmentRecords.findFirst({
      where: { id: recordId, program_work_order_id: pwo.id },
      include: {
        ...RECORD_INCLUDE,
      },
    });
    if (!rec) throw new ProgramWorkOrderError(404, "Unit not found on this work order");
    return rec;
  };

  const photoView = async (pwo, recordId, locked) => {
    const rec = await unitFor(pwo, recordId);
    const [employees, vendorUsers] = await Promise.all([
      prisma.employees.findMany({
        where: { id: { in: [...new Set(rec.Photos.map((p) => p.uploaded_by).filter(Boolean))] } },
        select: { id: true, name: true },
      }),
      prisma.vendorUsers.findMany({
        where: { id: { in: [...new Set(rec.Photos.map((p) => p.uploaded_by_vendor_user_id).filter(Boolean))] } },
        select: { id: true, name: true },
      }),
    ]);
    const who = (p) =>
      p.uploaded_by_vendor_user_id
        ? { name: vendorUsers.find((u) => u.id === p.uploaded_by_vendor_user_id)?.name ?? "The vendor", by_vendor: true }
        : { name: employees.find((e) => e.id === p.uploaded_by)?.name ?? null, by_vendor: false };
    const photo = (p) => ({
      id: p.id,
      slot: p.slot,
      url: p.blob_url,
      file_name: p.file_name,
      created_at: p.created_at,
      uploaded_by: who(p).name,
      by_vendor: who(p).by_vendor,
    });
    const slots = photoSlotsOf(rec.Form);
    const keys = new Set(slots.map((s) => s.key));
    return {
      unit: { id: rec.id, barcode: rec.Equipment.barcode, make: rec.Equipment.make, model: rec.Equipment.model, location: rec.Equipment.location, status: rec.status },
      form: rec.Form?.name ?? null,
      locked,
      slots: slots.map((s) => ({ ...s, photos: rec.Photos.filter((p) => p.slot === s.key).map(photo) })),
      // Photos in a slot the form no longer has (an older form version).
      other: rec.Photos.filter((p) => !keys.has(p.slot)).map(photo),
      missing: missingPhotos(rec.Form, rec.Photos),
    };
  };

  /** A program work order for reading (finance included). */
  const readable = async (workOrderId) => {
    const pwo = await prisma.programWorkOrders.findUnique({
      where: { work_order_id: workOrderId },
      include: { WorkOrder: { select: { id: true, phase: true } } },
    });
    if (!pwo) throw new ProgramWorkOrderError(404, "This isn't a program work order");
    return pwo;
  };

  router.get("/:workOrderId/units/:recordId/photos", async (req, res) => {
    try {
      const pwo = await readable(idParam(req.params.workOrderId));
      res.json(await photoView(pwo, idParam(req.params.recordId), pwo.WorkOrder.phase === "finance"));
    } catch (e) {
      fail(res, e, "loading unit photos");
    }
  });

  // multipart: files (1–10 images), slot, user_id
  router.post("/:workOrderId/units/:recordId/photos", (req, res, next) => {
    photoUpload.array("files", PHOTOS_PER_UPLOAD)(req, res, (err) => {
      if (!err) return next();
      const tooBig = err.code === "LIMIT_FILE_SIZE";
      res.status(400).json({
        error: tooBig ? `Each photo has to be under ${PHOTO_MAX_MB} MB` : err.code === "LIMIT_FILE_COUNT" ? `Up to ${PHOTOS_PER_UPLOAD} photos at a time` : "Couldn't read the upload",
      });
    });
  }, async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const woId = idParam(req.params.workOrderId);
    const recordId = idParam(req.params.recordId);
    try {
      const pwo = await editable(woId);
      const rec = await unitFor(pwo, recordId);
      if (rec.status === "removed") throw new ProgramWorkOrderError(400, "This unit was removed. Put it back first.");
      const slot = photoSlotsOf(rec.Form).find((s) => s.key === req.body?.slot);
      if (!slot) throw new ProgramWorkOrderError(400, "Pick which photo this is");
      const files = req.files ?? [];
      if (!files.length) throw new ProgramWorkOrderError(400, "Choose a photo (JPG, PNG or HEIC)");

      const saved = [];
      for (const file of files) {
        const safe = file.originalname.replace(/[^\w.\-]/g, "_");
        const path = `workorders/${woId}/units/${rec.id}/${slot.key}/${Date.now()}-${safe}`;
        const url = await uploadToBlob(PHOTOS_CONTAINER, file.buffer, path, file.mimetype);
        saved.push({ record_id: rec.id, slot: slot.key, blob_url: url, file_name: file.originalname.slice(0, 255), content_type: file.mimetype, uploaded_by: userId });
      }
      await prisma.$transaction(async (tx) => {
        await tx.equipmentRecordPhotos.createMany({ data: saved });
        const changed = await syncStatus(tx, definitionOf(rec.Form), rec.id, opsActor(userId), rec);
        await logActivity(tx, {
          entityTypeId: WORK_ORDER_ENTITY_TYPE_ID,
          entityId: woId,
          userId,
          action: `Uploaded ${saved.length === 1 ? "a photo" : `${saved.length} photos`} for unit ${rec.Equipment.barcode}: ${slot.label}${statusNote(changed)}`,
        });
      });
      res.status(201).json(await photoView(pwo, rec.id, false));
    } catch (e) {
      fail(res, e, "uploading unit photos");
    }
  });

  router.delete("/:workOrderId/units/:recordId/photos/:photoId", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const woId = idParam(req.params.workOrderId);
    try {
      const pwo = await editable(woId);
      const rec = await unitFor(pwo, idParam(req.params.recordId));
      const photo = rec.Photos.find((p) => p.id === idParam(req.params.photoId));
      if (!photo) throw new ProgramWorkOrderError(404, "Photo not found");
      const label = photoSlotsOf(rec.Form).find((s) => s.key === photo.slot)?.label ?? photo.slot;
      await prisma.$transaction(async (tx) => {
        // The file stays in storage; only the link to it goes.
        await tx.equipmentRecordPhotos.delete({ where: { id: photo.id } });
        const changed = await syncStatus(tx, definitionOf(rec.Form), rec.id, opsActor(userId), rec);
        await logActivity(tx, {
          entityTypeId: WORK_ORDER_ENTITY_TYPE_ID,
          entityId: woId,
          userId,
          action: `Deleted a photo from unit ${rec.Equipment.barcode}: ${label}${statusNote(changed)}`,
        });
      });
      res.json(await photoView(pwo, rec.id, false));
    } catch (e) {
      fail(res, e, "deleting a unit photo");
    }
  });

  /* ── A unit's form ───────────────────────────────────────────────────── */

  // What the vendor filled in, and ops filling in for them.
  const formView = async (pwo, recordId) => {
    const rec = await unitFor(pwo, recordId);
    const people = async (key, model) => {
      const idList = [...new Set([...rec.Photos.map((p) => p[key]), key === "uploaded_by" ? rec.updated_by : rec.updated_by_vendor_user_id].filter(Boolean))];
      return idList.length ? prisma[model].findMany({ where: { id: { in: idList } }, select: { id: true, name: true } }) : [];
    };
    const [employees, vendorUsers] = await Promise.all([people("uploaded_by", "employees"), people("uploaded_by_vendor_user_id", "vendorUsers")]);
    const nameOf = (empId, vuId) =>
      vuId
        ? { name: vendorUsers.find((u) => u.id === vuId)?.name ?? "The vendor", by_vendor: true }
        : empId
          ? { name: employees.find((e) => e.id === empId)?.name ?? null, by_vendor: false }
          : null;
    const photo = (p) => ({
      id: p.id,
      url: p.blob_url,
      file_name: p.file_name,
      created_at: p.created_at,
      ...nameOf(p.uploaded_by, p.uploaded_by_vendor_user_id),
    });
    const locked = pwo.WorkOrder.phase === "finance";
    return {
      ...unitForm(definitionOf(rec.Form), rec, photo),
      status: rec.status,
      completed_at: rec.completed_at,
      last_updated: rec.updated_at ?? null,
      last_updated_by: nameOf(rec.updated_by, rec.updated_by_vendor_user_id),
      locked,
      can_edit: !locked && rec.status !== "removed",
    };
  };

  router.get("/:workOrderId/units/:recordId/form", async (req, res) => {
    try {
      const pwo = await readable(idParam(req.params.workOrderId));
      res.json(await formView(pwo, idParam(req.params.recordId)));
    } catch (e) {
      fail(res, e, "loading a unit's form");
    }
  });

  router.patch("/:workOrderId/units/:recordId/form", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const woId = idParam(req.params.workOrderId);
    try {
      const pwo = await editable(woId);
      const rec = await unitFor(pwo, idParam(req.params.recordId));
      if (rec.status === "removed") throw new ProgramWorkOrderError(400, "This unit was removed. Put it back first.");
      const def = definitionOf(rec.Form);
      const input = req.body?.answers ?? {};
      const labels = fieldsOf(def)
        .filter((f) => f.type !== "photo" && f.key in input)
        .map((f) => f.label);
      if (!labels.length) return res.json(await formView(pwo, rec.id));
      await prisma.$transaction(async (tx) => {
        await saveAnswers(tx, def, rec, input, opsActor(userId));
        const changed = await syncStatus(tx, def, rec.id, opsActor(userId), rec);
        await logActivity(tx, {
          entityTypeId: WORK_ORDER_ENTITY_TYPE_ID,
          entityId: woId,
          userId,
          action: `Filled in unit ${rec.Equipment.barcode}'s form: ${listText(labels)}${statusNote(changed)}`,
        });
      });
      res.json(await formView(pwo, rec.id));
    } catch (e) {
      fail(res, e, "saving a unit's form");
    }
  });

  /* ── Vendor rates for this work order ──────────────────────────────── */

  router.put("/:workOrderId/vendor-rates", async (req, res) => {
    const userId = requireUser(req, res);
    if (!userId) return;
    const woId = idParam(req.params.workOrderId);
    const body = req.body ?? {};
    try {
      const pwo = await editable(woId);
      const wo = await prisma.workOrders.findUnique({ where: { id: woId }, select: { vendor_id: true, Vendor: { select: { company: true } } } });
      if (!wo.vendor_id) throw new ProgramWorkOrderError(400, "Assign a vendor to the work order first");
      if (!Array.isArray(body.rates) || !body.rates.length) throw new ProgramWorkOrderError(400, "Send at least one rate");

      const items = new Map(pwo.Program.RateItems.map((i) => [i.id, i]));
      const rates = body.rates.map((r) => {
        const item = items.get(idParam(r.rate_item_id));
        if (!item) throw new ProgramWorkOrderError(400, "A line isn't in this work order's program");
        const raw = r.vendor_rate;
        if (raw === null || raw === undefined || raw === "") return { item, rate: null };
        const n = Number(String(raw).replace(/[$,\s]/g, ""));
        if (!Number.isFinite(n) || n < 0 || n >= 1000000) throw new ProgramWorkOrderError(400, `${item.label}: that isn't a valid rate`);
        return { item, rate: Math.round(n * 10000) / 10000 };
      });

      const existing = await prisma.workOrderVendorRates.findMany({ where: { program_work_order_id: pwo.id, vendor_id: wo.vendor_id } });
      const had = new Map(existing.map((p) => [p.rate_item_id, p]));
      const changed = rates.filter((r) => (had.has(r.item.id) ? Number(had.get(r.item.id).vendor_rate) : null) !== r.rate);
      if (changed.length) {
        const text = changed.map((r) => `${r.item.label} ${r.rate == null ? "removed" : moneyText(r.rate)}`).join(", ");
        await prisma.$transaction(async (tx) => {
          for (const r of changed) {
            const row = had.get(r.item.id);
            if (r.rate == null) await tx.workOrderVendorRates.delete({ where: { id: row.id } });
            else if (row) await tx.workOrderVendorRates.update({ where: { id: row.id }, data: { vendor_rate: r.rate, updated_by: userId } });
            else {
              await tx.workOrderVendorRates.create({
                data: { program_work_order_id: pwo.id, rate_item_id: r.item.id, vendor_id: wo.vendor_id, vendor_rate: r.rate, updated_by: userId },
              });
            }
          }
          await logActivity(tx, { entityTypeId: WORK_ORDER_ENTITY_TYPE_ID, entityId: woId, userId, action: `Set ${wo.Vendor?.company}'s rates: ${text}` });
        });
      }
      await view(res, woId);
    } catch (e) {
      fail(res, e, "saving vendor rates");
    }
  });

  router.get("/:workOrderId/msa-terms", async (req, res) => {
    const woId = idParam(req.params.workOrderId);
    if (!woId) return res.status(400).json({ error: "Invalid work order id" });
    try {
      const terms = await programMsaTerms(prisma, woId);
      if (!terms) return res.status(404).json({ error: "This isn't a program work order" });
      const { template_id, ...rest } = terms;
      res.json({ ...rest, has_template: Boolean(template_id) });
    } catch (e) {
      fail(res, e, "loading the MSA terms");
    }
  });

  return router;
}

