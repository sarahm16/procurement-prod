// routes/portal/workOrders.js — mounted at /api/portal/work-orders
//
//   GET    /                     → [workOrder]  this vendor's released work orders
//   GET    /:id                  → workOrder + visit, photos, rates
//   POST   /:id/check-in         { notes? }            status → In Progress
//   POST   /:id/photos           multipart: files[], kind = before | after
//   DELETE /:id/photos/:photoId  one of this vendor's photos (until they check out)
//   POST   /:id/check-out        { notes? }            status → Completed, emails our team
//
// Every query filters on req.vendorId (set by requireVendor from the session)
// and portal_released_at. Nothing here reads a vendor id from the request.
//
// Check out needs:
//   standard work order   checked in, at least one before photo and one after photo
//   program work order    checked in and every unit done. The photos it needs
//                         are the ones the program's form asks for on each unit;
//                         general before/after photos are optional.
// A work order we reopen can be checked out again.
import { Router } from "express";
import multer from "multer";
import requireVendor from "../../middleware/requireVendor.js";
import {
  PORTAL_WORK_ORDER_SELECT,
  serializePortalWorkOrder,
} from "../../serializer/portal/workOrderSerializer.js";
import { uploadToBlob } from "../../services/blob/uploadToBlob.js";
import { logActivity } from "../../utils/logActivity.js";
import { notifyCheckOut } from "../../services/vendorVisitNotifications.js";

const WORK_ORDER = 4;
const CONTAINER = "workorder-attachments";
const CATEGORY = { before: "vendor_before", after: "vendor_after" };
const NOTES_MAX = 1000;
const PHOTO_MAX_MB = 25;
const PHOTOS_PER_UPLOAD = 20;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PHOTO_MAX_MB * 1024 * 1024, files: PHOTOS_PER_UPLOAD },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
});

/** The only work orders a vendor can ever see. */
const visibleTo = (vendorId) => ({
  vendor_id: vendorId,
  portal_released_at: { not: null },
});

const article = (kind) => (kind === "after" ? "an" : "a");

class VisitError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export default function portalWorkOrdersRouter(prisma) {
  const router = Router();
  router.use(requireVendor(prisma));

  const fail = (res, e, what) => {
    if (e instanceof VisitError) return res.status(e.status).json({ error: e.message });
    console.error(`Portal ${what} failed:`, e);
    return res.status(500).json({ error: `Couldn't ${what}. Try again.` });
  };

  /** This vendor's released work order, or a 404 (someone else's id looks made up). */
  const find = async (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new VisitError(404, "Work order not found.");
    const wo = await prisma.workOrders.findFirst({
      where: { id, ...visibleTo(req.vendorId) },
      select: PORTAL_WORK_ORDER_SELECT,
    });
    if (!wo) throw new VisitError(404, "Work order not found.");
    return wo;
  };

  const loadVisit = (wo, vendorId) =>
    prisma.workOrderVendorUpdates.findUnique({
      where: { work_order_id_vendor_id: { work_order_id: wo.id, vendor_id: vendorId } },
    });

  const loadPhotos = async (wo, vendorId) => {
    const rows = await prisma.workOrderAttachments.findMany({
      where: { work_order_id: wo.id, category: { in: Object.values(CATEGORY) } },
      orderBy: { id: "asc" },
      include: { UploadedByVendorUser: { select: { name: true, vendor_id: true } } },
    });
    const photo = (a) => ({
      id: a.id,
      url: a.blob_url,
      file_name: a.file_name,
      created_at: a.created_at,
      uploaded_by: a.uploaded_by_vendor ? a.UploadedByVendorUser?.name ?? "Your team" : "NFC",
      // Theirs to delete: uploaded by someone at this vendor.
      mine: Boolean(a.uploaded_by_vendor && a.UploadedByVendorUser?.vendor_id === vendorId),
    });
    return {
      before: rows.filter((a) => a.category === CATEGORY.before).map(photo),
      after: rows.filter((a) => a.category === CATEGORY.after).map(photo),
    };
  };

  /** The vendor's rate for each line, on a program work order. */
  const loadRates = async (wo, vendorId) => {
    if (!wo.Program?.id) return null;
    const [items, rates] = await Promise.all([
      prisma.rateItems.findMany({
        where: { program_id: wo.Program.program_id, active: true },
        select: { id: true, label: true, unit: true },
        orderBy: [{ sort_order: "asc" }, { id: "asc" }],
      }),
      prisma.workOrderVendorRates.findMany({
        where: { program_work_order_id: wo.Program.id, vendor_id: vendorId },
        select: { rate_item_id: true, vendor_rate: true },
      }),
    ]);
    return items.map((i) => {
      const r = rates.find((x) => x.rate_item_id === i.id);
      return { label: i.label, unit: i.unit, rate: r ? Number(r.vendor_rate) : null };
    });
  };

  /**
   * Where the visit stands and what's still needed to check out.
   * locked: cancelled or with our finance team, so nothing can change.
   */
  function visitView(wo, visit, photos) {
    const reopened = wo.phase !== "finance" && wo.Status?.name === "Reopened";
    const locked = wo.phase === "finance" || wo.Status?.name === "Cancelled";
    const checkedOut = Boolean(visit?.check_out) && !reopened;
    const openUnits = (wo.Program?.EquipmentRecords ?? []).filter((r) => r.status === "open").length;
    const program = Boolean(wo.Program);
    const missing = [];
    if (!visit?.check_in) missing.push("Check in");
    if (!program && !photos.before.length) missing.push("Upload before photos");
    if (!program && !photos.after.length) missing.push("Upload after photos");
    if (openUnits) missing.push(`Finish every unit (${openUnits} still open)`);
    return {
      checked_in_at: visit?.check_in ?? null,
      checked_out_at: visit?.check_out ?? null,
      check_in_notes: visit?.check_in_notes ?? null,
      check_out_notes: visit?.check_out_notes ?? null,
      checked_out: checkedOut,
      locked,
      can_check_in: !locked && !visit?.check_in,
      can_upload: !locked && Boolean(visit?.check_in) && !checkedOut,
      can_check_out: !locked && !checkedOut && missing.length === 0,
      // Program work orders: the general before/after photos aren't required.
      photos_required: !program,
      missing: locked || checkedOut ? [] : missing,
    };
  }

  const detail = async (req, wo) => {
    wo = wo ?? (await find(req));
    const [visit, photos, rates] = await Promise.all([
      loadVisit(wo, req.vendorId),
      loadPhotos(wo, req.vendorId),
      loadRates(wo, req.vendorId),
    ]);
    return { ...serializePortalWorkOrder(wo), visit: visitView(wo, visit, photos), photos, rates };
  };

  /** Our status by name (ops phase), e.g. "In Progress". */
  const statusId = async (tx, name) =>
    (await tx.workOrderStatuses.findFirst({ where: { name, phase: "ops" }, select: { id: true } }))?.id ?? null;

  const cleanNotes = (v) => {
    const t = typeof v === "string" ? v.trim() : "";
    if (t.length > NOTES_MAX) throw new VisitError(400, `Notes can be up to ${NOTES_MAX} characters.`);
    return t || null;
  };

  /* ── Reading ──────────────────────────────────────────────────────── */

  router.get("/", async (req, res) => {
    try {
      const rows = await prisma.workOrders.findMany({
        where: visibleTo(req.vendorId),
        select: PORTAL_WORK_ORDER_SELECT,
        orderBy: [{ due_date: "asc" }, { id: "asc" }],
      });
      return res.json(rows.map(serializePortalWorkOrder));
    } catch (e) {
      return fail(res, e, "load your work orders");
    }
  });

  router.get("/:id", async (req, res) => {
    try {
      return res.json(await detail(req));
    } catch (e) {
      return fail(res, e, "load this work order");
    }
  });

  /* ── Check in ─────────────────────────────────────────────────────── */

  router.post("/:id/check-in", async (req, res) => {
    try {
      const wo = await find(req);
      const visit = await loadVisit(wo, req.vendorId);
      const view = visitView(wo, visit, { before: [], after: [] });
      if (view.locked) throw new VisitError(409, "This work order can't be changed anymore.");
      if (visit?.check_in) throw new VisitError(409, "You've already checked in.");
      const notes = cleanNotes(req.body?.notes);
      const now = new Date();

      await prisma.$transaction(async (tx) => {
        if (visit) {
          await tx.workOrderVendorUpdates.update({ where: { id: visit.id }, data: { check_in: now, check_in_notes: notes } });
        } else {
          await tx.workOrderVendorUpdates.create({
            data: { work_order_id: wo.id, vendor_id: req.vendorId, check_in: now, check_in_notes: notes },
          });
        }
        // Started: In Progress, unless we already have it further along.
        let moved = false;
        if (!["In Progress", "Completed"].includes(wo.Status?.name)) {
          const id = await statusId(tx, "In Progress");
          if (id) {
            await tx.workOrders.update({ where: { id: wo.id }, data: { status_id: id } });
            moved = true;
          }
        }
        await logActivity(tx, {
          entityTypeId: WORK_ORDER,
          entityId: wo.id,
          vendorUserId: req.vendorUser.id,
          action: `Checked in on site${moved ? ". Status is now In Progress" : ""}${notes ? `: ${notes}` : ""}`,
        });
      });
      return res.json(await detail(req));
    } catch (e) {
      return fail(res, e, "check in");
    }
  });

  /* ── Photos ───────────────────────────────────────────────────────── */

  router.post(
    "/:id/photos",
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
        const kind = req.body?.kind;
        if (!CATEGORY[kind]) throw new VisitError(400, "Say whether these are before or after photos.");
        const wo = await find(req);
        const [visit, photos] = await Promise.all([loadVisit(wo, req.vendorId), loadPhotos(wo, req.vendorId)]);
        const view = visitView(wo, visit, photos);
        if (view.locked) throw new VisitError(409, "This work order can't be changed anymore.");
        if (!visit?.check_in) throw new VisitError(409, "Check in first.");
        if (view.checked_out) throw new VisitError(409, "You've already checked out.");
        const files = req.files ?? [];
        if (!files.length) throw new VisitError(400, "Choose a photo.");

        const saved = [];
        for (const file of files) {
          const safe = file.originalname.replace(/[^\w.-]/g, "_");
          const path = `workorders/${wo.id}/${CATEGORY[kind]}/${Date.now()}-${safe}`;
          const url = await uploadToBlob(CONTAINER, file.buffer, path, file.mimetype);
          saved.push({
            work_order_id: wo.id,
            category: CATEGORY[kind],
            blob_url: url,
            file_name: file.originalname.slice(0, 255),
            content_type: file.mimetype,
            uploaded_by_vendor: true,
            uploaded_by_vendor_user_id: req.vendorUser.id,
          });
        }
        await prisma.$transaction(async (tx) => {
          await tx.workOrderAttachments.createMany({ data: saved });
          await logActivity(tx, {
            entityTypeId: WORK_ORDER,
            entityId: wo.id,
            vendorUserId: req.vendorUser.id,
            action: `Uploaded ${saved.length === 1 ? `${article(kind)} ${kind} photo` : `${saved.length} ${kind} photos`}`,
          });
        });
        return res.status(201).json(await detail(req, wo));
      } catch (e) {
        return fail(res, e, "upload the photos");
      }
    },
  );

  router.delete("/:id/photos/:photoId", async (req, res) => {
    try {
      const wo = await find(req);
      const [visit, photos] = await Promise.all([loadVisit(wo, req.vendorId), loadPhotos(wo, req.vendorId)]);
      const view = visitView(wo, visit, photos);
      const all = [...photos.before.map((p) => ({ ...p, kind: "before" })), ...photos.after.map((p) => ({ ...p, kind: "after" }))];
      const photo = all.find((p) => p.id === Number(req.params.photoId));
      if (!photo) throw new VisitError(404, "Photo not found.");
      if (!photo.mine) throw new VisitError(403, "Only photos your team uploaded can be deleted.");
      if (view.locked || view.checked_out) throw new VisitError(409, "Photos can't be changed after you check out.");
      await prisma.$transaction(async (tx) => {
        await tx.workOrderAttachments.delete({ where: { id: photo.id } });
        await logActivity(tx, { entityTypeId: WORK_ORDER, entityId: wo.id, vendorUserId: req.vendorUser.id, action: `Deleted ${article(photo.kind)} ${photo.kind} photo` });
      });
      return res.json(await detail(req, wo));
    } catch (e) {
      return fail(res, e, "delete the photo");
    }
  });

  /* ── Check out ────────────────────────────────────────────────────── */

  router.post("/:id/check-out", async (req, res) => {
    try {
      const wo = await find(req);
      const [visit, photos] = await Promise.all([loadVisit(wo, req.vendorId), loadPhotos(wo, req.vendorId)]);
      const view = visitView(wo, visit, photos);
      if (view.locked) throw new VisitError(409, "This work order can't be changed anymore.");
      if (view.checked_out) throw new VisitError(409, "You've already checked out.");
      if (view.missing.length) throw new VisitError(400, `Before you check out: ${view.missing.join(", ").toLowerCase()}.`);
      const notes = cleanNotes(req.body?.notes);
      const again = Boolean(visit.check_out); // reopened and finished again

      await prisma.$transaction(async (tx) => {
        await tx.workOrderVendorUpdates.update({ where: { id: visit.id }, data: { check_out: new Date(), check_out_notes: notes } });
        const id = await statusId(tx, "Completed");
        if (id) await tx.workOrders.update({ where: { id: wo.id }, data: { status_id: id } });
        await logActivity(tx, {
          entityTypeId: WORK_ORDER,
          entityId: wo.id,
          vendorUserId: req.vendorUser.id,
          action: `Checked out${again ? " again" : ""} and marked the work complete${id ? ". Status is now Completed" : ""}${notes ? `: ${notes}` : ""}`,
        });
      });
      notifyCheckOut(prisma, { workOrderId: wo.id, vendorUserName: req.vendorUser.name }).catch((e) =>
        console.error("Check-out email failed:", e),
      );
      return res.json(await detail(req));
    } catch (e) {
      return fail(res, e, "check out");
    }
  });

  return router;
}
