// routes/workOrderDuplicateRoutes.js — Duplicate a work order.
//
//   GET  /api/workorders/:id/duplicate   what a copy would bring over (for the dialog)
//   POST /api/workorders/:id/duplicate   { start_date, due_date, keep_vendor, user_id, created_by_email }
//        → 201 { id, work_order_number, parent_dropped }
//
// The copy is a new work order in "New" at the same site, with:
//   - type, priority, software and scope of work
//   - the services with their client prices; vendor prices only when the
//     vendor is kept (a different vendor would price it differently)
//   - for a program work order, the same program (the site's units listed
//     fresh, no hours); the vendor's agreed rates when the vendor is kept
//   - the Team card
//   - our attachments (not the vendor's photos). Same stored files; nothing
//     is uploaded again.
//   - the same parent, if the original is a child and its parent is in ops
//   - the vendor, only with keep_vendor. Not released to the portal, and no
//     MSA: those happen again for the new job.
// Not copied: the client reference number, notes, messages, check-ins, MSAs,
// mobilization fees, accounting. Both work orders' activity logs say where
// the copy came from.
//
// Register in routes/workorders.js, with the other register… calls:
//   import { registerDuplicateRoutes } from "./workOrderDuplicateRoutes.js";
//   registerDuplicateRoutes(router, prisma);
import { attachProgram, checkProgramFor, ProgramWorkOrderError } from "../services/programs/programWorkOrders.js";
import { logActivities } from "../utils/logActivity.js";

const WORK_ORDER = 4;
const NEW_STATUS_ID = 1;
const DAY = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

class DuplicateError extends Error {
  constructor(status, message, field) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

/** Ours, not the vendor's check-in/out photos. */
const isOurAttachment = (a) => !a.uploaded_by_vendor && !String(a.category ?? "").startsWith("vendor_");
const sixDigits = () => String(Math.floor(100000 + Math.random() * 900000));

export function registerDuplicateRoutes(router, prisma) {
  const load = async (id) => {
    const wo = await prisma.workOrders.findUnique({
      where: { id: Number(id) },
      include: {
        Services: true,
        Attachments: true,
        Vendor: { select: { id: true, company: true } },
        Parent: { select: { id: true, work_order_number: true, phase: true } },
        Program: { select: { id: true, program_id: true, Program: { select: { name: true } } } },
      },
    });
    if (!wo) throw new DuplicateError(404, "Work order not found");
    return wo;
  };

  const fail = (res, e, what) => {
    if (e instanceof DuplicateError || e instanceof ProgramWorkOrderError) {
      return res.status(e.status).json({ error: e.message, ...(e.field && { field: e.field }) });
    }
    console.error(`Error ${what}:`, e);
    return res.status(500).json({ error: "Internal Server Error" });
  };

  router.get("/:id/duplicate", async (req, res) => {
    try {
      const wo = await load(req.params.id);
      const team = await prisma.roleAssignments.count({ where: { entity_type_id: WORK_ORDER, entity_id: wo.id } });
      res.json({
        id: wo.id,
        work_order_number: wo.work_order_number,
        start_date: wo.start_date,
        due_date: wo.due_date,
        vendor: wo.Vendor ? { id: wo.Vendor.id, company: wo.Vendor.company } : null,
        program: wo.Program ? { name: wo.Program.Program?.name ?? "Program" } : null,
        services: wo.Program ? 0 : wo.Services.length,
        attachments: wo.Attachments.filter(isOurAttachment).length,
        team,
        parent: wo.Parent ? { work_order_number: wo.Parent.work_order_number, kept: wo.Parent.phase !== "finance" } : null,
        has_children: (await prisma.workOrders.count({ where: { parent_work_order_id: wo.id } })) > 0,
      });
    } catch (e) {
      fail(res, e, "loading a duplicate preview");
    }
  });

  router.post("/:id/duplicate", async (req, res) => {
    try {
      const userId = Number(req.body?.user_id);
      if (!Number.isInteger(userId) || userId <= 0) throw new DuplicateError(400, "user_id is required");
      const { start_date, due_date, keep_vendor, created_by_email } = req.body ?? {};
      if (!due_date || !DAY.test(String(due_date))) throw new DuplicateError(400, "Pick a due date", "due_date");
      if (start_date && !DAY.test(String(start_date))) throw new DuplicateError(400, "That start date isn't valid", "start_date");
      const start = start_date ? new Date(start_date) : null;
      const due = new Date(due_date);
      if (start && start > due) throw new DuplicateError(400, "The start date is after the due date", "start_date");

      const wo = await load(req.params.id);
      const keepVendor = Boolean(keep_vendor) && Boolean(wo.vendor_id);
      const parent = wo.Parent && wo.Parent.phase !== "finance" ? wo.Parent : null;
      const program = wo.Program
        ? await checkProgramFor(prisma, { programId: wo.Program.program_id, siteId: wo.site_id })
        : null;
      const [team, vendorRates] = await Promise.all([
        prisma.roleAssignments.findMany({ where: { entity_type_id: WORK_ORDER, entity_id: wo.id } }),
        keepVendor && wo.Program
          ? prisma.workOrderVendorRates.findMany({ where: { program_work_order_id: wo.Program.id, vendor_id: wo.vendor_id } })
          : [],
      ]);
      const attachments = wo.Attachments.filter(isOurAttachment);

      let copy;
      for (let attempt = 0; attempt < 5 && !copy; attempt++) {
        try {
          copy = await prisma.$transaction(async (tx) => {
            const created = await tx.workOrders.create({
              data: {
                site_id: wo.site_id,
                parent_work_order_id: parent?.id ?? null,
                status_id: NEW_STATUS_ID,
                phase: "ops",
                work_order_number: `NFC-${sixDigits()}`,
                created_by_email: created_by_email || wo.created_by_email,
                type: wo.type,
                priority: wo.priority,
                software_id: wo.software_id ?? null,
                scope_of_work: wo.scope_of_work,
                start_date: start,
                due_date: due,
                vendor_id: keepVendor ? wo.vendor_id : null,
              },
            });

            if (program) {
              const { programWorkOrder } = await attachProgram(tx, { workOrder: created, program });
              if (vendorRates.length) {
                await tx.workOrderVendorRates.createMany({
                  data: vendorRates.map((r) => ({
                    program_work_order_id: programWorkOrder.id,
                    vendor_id: r.vendor_id,
                    rate_item_id: r.rate_item_id,
                    vendor_rate: r.vendor_rate,
                  })),
                });
              }
            } else if (wo.Services.length) {
              await tx.workOrderServices.createMany({
                data: wo.Services.map((s) => ({
                  work_order_id: created.id,
                  trade_id: s.trade_id,
                  client_price: s.client_price ?? null,
                  vendor_price: keepVendor ? (s.vendor_price ?? null) : null,
                  is_upsell: s.is_upsell ?? false,
                })),
              });
            }

            if (team.length) {
              await tx.roleAssignments.createMany({
                data: team.map((t) => ({
                  internal_role_id: t.internal_role_id,
                  employee_id: t.employee_id,
                  entity_type_id: WORK_ORDER,
                  entity_id: created.id,
                })),
              });
            }

            if (attachments.length) {
              await tx.workOrderAttachments.createMany({
                data: attachments.map((a) => ({
                  work_order_id: created.id,
                  category: a.category,
                  blob_url: a.blob_url,
                  file_name: a.file_name,
                  content_type: a.content_type ?? null,
                  uploaded_by: a.uploaded_by ?? null,
                  uploaded_by_vendor: false,
                })),
              });
            }

            const extras = [
              keepVendor && `kept ${wo.Vendor?.company ?? "the vendor"} as the vendor`,
              parent && `under ${parent.work_order_number}`,
            ].filter(Boolean);
            await logActivities(tx, [
              {
                entityTypeId: WORK_ORDER,
                entityId: created.id,
                userId,
                action: `Duplicated from ${wo.work_order_number}${extras.length ? `; ${extras.join(", ")}` : ""}`,
              },
              { entityTypeId: WORK_ORDER, entityId: wo.id, userId, action: `Duplicated as ${created.work_order_number}` },
              parent && { entityTypeId: WORK_ORDER, entityId: parent.id, userId, action: `Added child work order ${created.work_order_number}` },
            ]);
            return created;
          });
        } catch (e) {
          const collision = e.code === "P2002" && String(e.meta?.target ?? "").includes("work_order_number");
          if (!collision || attempt === 4) throw e;
        }
      }

      res.status(201).json({
        id: copy.id,
        work_order_number: copy.work_order_number,
        parent_dropped: Boolean(wo.Parent && !parent),
      });
    } catch (e) {
      fail(res, e, "duplicating a work order");
    }
  });
}
