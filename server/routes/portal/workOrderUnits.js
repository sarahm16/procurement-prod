// routes/portal/workOrderUnits.js — mounted at /api/portal/work-orders/:id/units
//
// The Equipment tab on a program work order in the vendor portal.
//
//   GET    /                          { program, form, units, can_edit, can_add, locked_reason }
//   POST   /                          { barcode }  add a unit found on site (if the program allows it)
//   GET    /:recordId                 the unit's form, filled in so far
//   PATCH  /:recordId                 { answers: { key: value } }  save any of the form's fields
//   POST   /:recordId/photos          multipart: files[], slot
//   DELETE /:recordId/photos/:photoId one of this vendor's photos
//
// A unit completes itself when every required field and photo is in, and
// reopens if one is taken away. Editing needs the vendor checked in, and
// stops once they've checked out (unless we reopen the work order).
import { Router } from "express";
import multer from "multer";
import requireVendor from "../../middleware/requireVendor.js";
import { uploadToBlob } from "../../services/blob/uploadToBlob.js";
import { logActivities, logActivity } from "../../utils/logActivity.js";
import {
  RECORD_INCLUDE,
  UnitFormError,
  definitionOf,
  saveAnswers,
  syncStatus,
  unitForm,
  unitSummary,
} from "../../services/programs/unitForms.js";

const WORK_ORDER = 4;
const SITE = 2;
const CONTAINER = "workorder-attachments";
const PHOTO_MAX_MB = 25;
const PHOTOS_PER_UPLOAD = 10;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PHOTO_MAX_MB * 1024 * 1024, files: PHOTOS_PER_UPLOAD },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
});

export default function portalWorkOrderUnitsRouter(prisma) {
  const router = Router({ mergeParams: true });
  router.use(requireVendor(prisma));

  const fail = (res, e, what) => {
    if (e instanceof UnitFormError) return res.status(e.status).json({ error: e.message, ...e.extra });
    console.error(`Portal ${what} failed:`, e);
    return res.status(500).json({ error: `Couldn't ${what}. Try again.` });
  };
  const actor = (req) => ({ updated_by: null, updated_by_vendor_user_id: req.vendorUser.id });

  /**
   * This vendor's released program work order, its program and form, and
   * whether they can change it right now.
   */
  const load = async (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new UnitFormError(404, "Work order not found.");
    const wo = await prisma.workOrders.findFirst({
      where: { id, vendor_id: req.vendorId, portal_released_at: { not: null } },
      select: {
        id: true,
        work_order_number: true,
        site_id: true,
        phase: true,
        Status: { select: { name: true } },
        Program: {
          select: {
            id: true,
            Program: {
              select: {
                name: true,
                uses_equipment: true,
                equipment_type_id: true,
                form_id: true,
                vendors_can_add: true,
                equipment_mode: true,
                EquipmentType: { select: { name: true, has_tonnage: true } },
                Form: { select: { id: true, name: true, definition: true } },
              },
            },
          },
        },
      },
    });
    if (!wo) throw new UnitFormError(404, "Work order not found.");
    if (!wo.Program?.Program?.uses_equipment) throw new UnitFormError(404, "This work order has no equipment.");
    const visit = await prisma.workOrderVendorUpdates.findUnique({
      where: { work_order_id_vendor_id: { work_order_id: wo.id, vendor_id: req.vendorId } },
    });
    const reopened = wo.phase !== "finance" && wo.Status?.name === "Reopened";
    const lockedReason =
      wo.phase === "finance" || wo.Status?.name === "Cancelled"
        ? "This work order can't be changed anymore."
        : visit?.check_out && !reopened
          ? "You've checked out, so the units can't be changed."
          : !visit?.check_in
            ? "Check in first, then fill in each unit."
            : null;
    return { wo, pwo: wo.Program, program: wo.Program.Program, lockedReason };
  };

  const requireEditable = (ctx) => {
    if (ctx.lockedReason) throw new UnitFormError(409, ctx.lockedReason);
  };

  const loadRecord = async (ctx, recordId) => {
    const rec = await prisma.equipmentRecords.findFirst({
      where: { id: Number(recordId), program_work_order_id: ctx.pwo.id },
      include: RECORD_INCLUDE,
    });
    if (!rec) throw new UnitFormError(404, "Unit not found on this work order.");
    return rec;
  };

  const photoView = (vendorId, names) => (p) => ({
    id: p.id,
    url: p.blob_url,
    file_name: p.file_name,
    created_at: p.created_at,
    uploaded_by: p.uploaded_by_vendor_user_id ? names.get(p.uploaded_by_vendor_user_id)?.name ?? "Your team" : "NFC",
    mine: Boolean(p.uploaded_by_vendor_user_id && names.get(p.uploaded_by_vendor_user_id)?.vendor_id === vendorId),
  });

  const formView = async (req, ctx, recordId) => {
    const rec = await loadRecord(ctx, recordId);
    const ids = [...new Set(rec.Photos.map((p) => p.uploaded_by_vendor_user_id).filter(Boolean))];
    const users = ids.length
      ? await prisma.vendorUsers.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, vendor_id: true } })
      : [];
    const names = new Map(users.map((u) => [u.id, u]));
    const def = definitionOf(rec.Form ?? ctx.program.Form);
    return {
      ...unitForm(def, rec, photoView(req.vendorId, names)),
      can_edit: !ctx.lockedReason && rec.status !== "removed",
      locked_reason: rec.status === "removed" ? "Our team removed this unit from the work order." : ctx.lockedReason,
    };
  };

  /* ── The list ─────────────────────────────────────────────────────── */

  router.get("/", async (req, res) => {
    try {
      const ctx = await load(req);
      const records = await prisma.equipmentRecords.findMany({
        where: { program_work_order_id: ctx.pwo.id, status: { not: "removed" } },
        include: RECORD_INCLUDE,
        orderBy: { id: "asc" },
      });
      const units = records.map((r) => unitSummary(definitionOf(r.Form ?? ctx.program.Form), r));
      res.json({
        program: {
          name: ctx.program.name,
          equipment_type: ctx.program.EquipmentType?.name ?? null,
          has_tonnage: Boolean(ctx.program.EquipmentType?.has_tonnage),
          mode: ctx.program.equipment_mode,
        },
        form: ctx.program.Form?.name ?? null,
        units,
        can_edit: !ctx.lockedReason,
        can_add: !ctx.lockedReason && Boolean(ctx.program.vendors_can_add),
        vendors_can_add: Boolean(ctx.program.vendors_can_add),
        locked_reason: ctx.lockedReason,
      });
    } catch (e) {
      fail(res, e, "load the units");
    }
  });

  /* ── Adding a unit found on site ──────────────────────────────────── */

  router.post("/", async (req, res) => {
    try {
      const ctx = await load(req);
      requireEditable(ctx);
      if (!ctx.program.vendors_can_add) {
        throw new UnitFormError(403, "Units can't be added on this work order. Message our team if you find one that isn't listed.");
      }
      const barcode = typeof req.body?.barcode === "string" ? req.body.barcode.trim() : "";
      if (!barcode) throw new UnitFormError(400, "Scan or type the unit's barcode.");
      if (barcode.length > 50) throw new UnitFormError(400, "That barcode is too long (50 characters at most).");

      const existing = await prisma.equipment.findUnique({
        where: { site_id_barcode: { site_id: ctx.wo.site_id, barcode } },
      });
      if (existing && existing.equipment_type_id !== ctx.program.equipment_type_id) {
        throw new UnitFormError(409, `Barcode ${barcode} is already on a different kind of equipment at this site.`);
      }
      if (existing) {
        const onWo = await prisma.equipmentRecords.findFirst({
          where: { program_work_order_id: ctx.pwo.id, equipment_id: existing.id },
          select: { id: true, status: true },
        });
        if (onWo && onWo.status !== "removed") {
          // Already here: open it rather than complain.
          return res.status(200).json({ record_id: onWo.id, existing: true });
        }
        if (onWo) throw new UnitFormError(409, `Our team removed unit ${barcode} from this work order. Message them if it's still on site.`);
      }

      const recordId = await prisma.$transaction(async (tx) => {
        const unit = existing
          ? await tx.equipment.update({ where: { id: existing.id }, data: { status: "active", removed_at: null, removed_reason: null } })
          : await tx.equipment.create({
              data: {
                site_id: ctx.wo.site_id,
                equipment_type_id: ctx.program.equipment_type_id,
                barcode,
                found_on_program_work_order_id: ctx.pwo.id,
                created_by_vendor_user_id: req.vendorUser.id,
              },
            });
        const rec = await tx.equipmentRecords.create({
          data: { program_work_order_id: ctx.pwo.id, equipment_id: unit.id, form_id: ctx.program.form_id, ...actor(req) },
        });
        await logActivities(tx, [
          { entityTypeId: WORK_ORDER, entityId: ctx.wo.id, vendorUserId: req.vendorUser.id, action: `Added ${existing ? "" : "new "}unit ${barcode}` },
          !existing && {
            entityTypeId: SITE,
            entityId: ctx.wo.site_id,
            vendorUserId: req.vendorUser.id,
            action: `Found ${ctx.program.EquipmentType?.name ?? "equipment"} unit ${barcode} on ${ctx.wo.work_order_number}`,
          },
        ]);
        return rec.id;
      });
      res.status(201).json({ record_id: recordId, existing: false });
    } catch (e) {
      fail(res, e, "add the unit");
    }
  });

  /* ── One unit's form ──────────────────────────────────────────────── */

  router.get("/:recordId", async (req, res) => {
    try {
      const ctx = await load(req);
      res.json(await formView(req, ctx, req.params.recordId));
    } catch (e) {
      fail(res, e, "load the unit");
    }
  });

  router.patch("/:recordId", async (req, res) => {
    try {
      const ctx = await load(req);
      requireEditable(ctx);
      const rec = await loadRecord(ctx, req.params.recordId);
      if (rec.status === "removed") throw new UnitFormError(409, "Our team removed this unit from the work order.");
      const def = definitionOf(rec.Form ?? ctx.program.Form);
      const barcode = rec.Equipment?.barcode;

      await prisma.$transaction(async (tx) => {
        await saveAnswers(tx, def, rec, req.body?.answers, actor(req));
        const changed = await syncStatus(tx, def, rec.id, actor(req), rec);
        if (changed) {
          await logActivity(tx, {
            entityTypeId: WORK_ORDER,
            entityId: ctx.wo.id,
            vendorUserId: req.vendorUser.id,
            action: changed === "complete" ? `Completed unit ${barcode}` : `Unit ${barcode} is open again: a required answer was cleared`,
          });
        }
      });
      res.json(await formView(req, ctx, rec.id));
    } catch (e) {
      fail(res, e, "save the unit");
    }
  });

  /* ── Photos ───────────────────────────────────────────────────────── */

  router.post(
    "/:recordId/photos",
    (req, res, next) =>
      upload.array("files", PHOTOS_PER_UPLOAD)(req, res, (err) => {
        if (!err) return next();
        return res.status(400).json({
          error:
            err.code === "LIMIT_FILE_SIZE"
              ? `Each photo has to be under ${PHOTO_MAX_MB} MB.`
              : err.code === "LIMIT_FILE_COUNT"
                ? `Up to ${PHOTOS_PER_UPLOAD} photos at a time.`
                : "Couldn't read the upload.",
        });
      }),
    async (req, res) => {
      try {
        const ctx = await load(req);
        requireEditable(ctx);
        const rec = await loadRecord(ctx, req.params.recordId);
        if (rec.status === "removed") throw new UnitFormError(409, "Our team removed this unit from the work order.");
        const def = definitionOf(rec.Form ?? ctx.program.Form);
        const slot = def.sections.flatMap((s) => s.fields).find((f) => f.type === "photo" && f.key === req.body?.slot);
        if (!slot) throw new UnitFormError(400, "Pick which photo this is.");
        const files = req.files ?? [];
        if (!files.length) throw new UnitFormError(400, "Choose a photo.");

        const saved = [];
        for (const file of files) {
          const safe = file.originalname.replace(/[^\w.-]/g, "_");
          const path = `workorders/${ctx.wo.id}/units/${rec.id}/${slot.key}/${Date.now()}-${safe}`;
          const url = await uploadToBlob(CONTAINER, file.buffer, path, file.mimetype);
          saved.push({
            record_id: rec.id,
            slot: slot.key,
            blob_url: url,
            file_name: file.originalname.slice(0, 255),
            content_type: file.mimetype,
            uploaded_by_vendor_user_id: req.vendorUser.id,
          });
        }
        await prisma.$transaction(async (tx) => {
          await tx.equipmentRecordPhotos.createMany({ data: saved });
          const changed = await syncStatus(tx, def, rec.id, actor(req), rec);
          await logActivity(tx, {
            entityTypeId: WORK_ORDER,
            entityId: ctx.wo.id,
            vendorUserId: req.vendorUser.id,
            action: `Uploaded ${saved.length === 1 ? "a photo" : `${saved.length} photos`} for unit ${rec.Equipment?.barcode}: ${slot.label}${
              changed === "complete" ? ". The unit is complete" : ""
            }`,
          });
        });
        res.status(201).json(await formView(req, ctx, rec.id));
      } catch (e) {
        fail(res, e, "upload the photos");
      }
    },
  );

  router.delete("/:recordId/photos/:photoId", async (req, res) => {
    try {
      const ctx = await load(req);
      requireEditable(ctx);
      const rec = await loadRecord(ctx, req.params.recordId);
      const photo = rec.Photos.find((p) => p.id === Number(req.params.photoId));
      if (!photo) throw new UnitFormError(404, "Photo not found.");
      const mine = photo.uploaded_by_vendor_user_id
        ? (await prisma.vendorUsers.findUnique({ where: { id: photo.uploaded_by_vendor_user_id }, select: { vendor_id: true } }))?.vendor_id ===
          req.vendorId
        : false;
      if (!mine) throw new UnitFormError(403, "Only photos your team took can be deleted.");
      const def = definitionOf(rec.Form ?? ctx.program.Form);
      const label = def.sections.flatMap((s) => s.fields).find((f) => f.key === photo.slot)?.label ?? photo.slot;
      await prisma.$transaction(async (tx) => {
        await tx.equipmentRecordPhotos.delete({ where: { id: photo.id } });
        const changed = await syncStatus(tx, def, rec.id, actor(req), rec);
        await logActivity(tx, {
          entityTypeId: WORK_ORDER,
          entityId: ctx.wo.id,
          vendorUserId: req.vendorUser.id,
          action: `Deleted a photo from unit ${rec.Equipment?.barcode}: ${label}${changed === "open" ? ". The unit is open again" : ""}`,
        });
      });
      res.json(await formView(req, ctx, rec.id));
    } catch (e) {
      fail(res, e, "delete the photo");
    }
  });

  return router;
}
