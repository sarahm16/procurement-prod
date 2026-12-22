import { Router } from "express";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library";
import {
  changesFor,
  dateText,
  describeUpdate,
  loadActivity,
  logActivities,
  logActivity,
} from "../utils/logActivity.js";
import serializeActivityLogEntry from "../serializer/activityLogSerializer.js";
import serializeNote from "../serializer/noteSerializer.js";
import { sendWorkOrderMsa } from "../services/pandadoc/send/sendWorkOrderMsa.js";
import multer from "multer";
import { uploadToBlob } from "../services/blob/uploadToBlob.js";
import {
  registerMobilizationFeeRoutes,
  serializeMobilizationFee,
} from "./mobilizationFeeRoutes.js";
import { DOC_TYPES, hasCompletedDoc } from "../utils/complianceDocs.js";
import {
  CHANNELS,
  CLIENT_PORTAL_SOFTWARE,
  MESSAGE_INCLUDE,
  checkContent,
  createMessage,
  serializeMessage,
} from "../services/workOrderMessages.js";
import { notifyAboutMessage } from "../services/messageNotifications.js";
import {
  PHASES,
  PhaseError,
  checkStatusChange,
  moveBackToOps,
  moveToFinance,
} from "../services/workOrderPhase.js";
import {
  attachProgram,
  checkProgramFor,
  programMsaTerms,
  ProgramWorkOrderError,
} from "../services/programs/programWorkOrders.js";
// ── Release to vendor ──
import { registerReleaseRoutes } from "./workOrderReleaseRoutes.js";
import {
  ReleaseError,
  pullBackForVendorChange,
} from "../services/workOrderRelease.js";
import { registerAccountingRoutes } from "./workOrderAccountingRoutes.js";
import { registerDuplicateRoutes } from "./workOrderDuplicateRoutes.js";
import { registerNteRoutes } from "./workOrderNteRoutes.js";
import { registerPrepaymentRoutes } from "./workOrderPrepaymentRoutes.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const segmentOf = (wo) => wo?.Site?.Client?.Segment?.name ?? null;

const entity_type_id = 4;
const VENDOR_ENTITY_TYPE_ID = 1;

const WORKORDER_ATTACHMENTS_CONTAINER = "workorder-attachments";
const VALID_CATEGORIES = [
  "pre_work",
  "vendor_before",
  "vendor_after",
  "attachment",
];

// Primary contact rule — aligned with the ACH/MSA convention (contact_role_id === 1)
const getPrimaryContact = (contacts = []) =>
  contacts.find((c) => c.contact_role_id === 1) ?? contacts[0] ?? null;

const COMPLIANCE_TYPES = [DOC_TYPES.ACH, DOC_TYPES.W9]; // standard MSA not required for work orders

const sumField = (rows = [], field) =>
  rows.reduce((t, r) => t + (Number(r[field]) || 0), 0) || null;

const serializeFamilyMember = (wo) => ({
  id: wo.id,
  work_order_number: wo.work_order_number,
  type: wo.type,
  scope_of_work: wo.scope_of_work,
  status: wo.Status?.name ?? null,
  status_color: wo.Status?.color ?? null,
  vendor: wo.Vendor?.company ?? null,
  vendor_id: wo.Vendor?.id ?? null,
  vendor_quickbooks_id: wo.Vendor?.quickbooks_id ?? null,
  vendor_total: sumField(wo.Services, "vendor_price"),
});

const serializeVendor = (vendor) => {
  if (!vendor) return null;
  const primary = getPrimaryContact(vendor.Contacts);
  const docs = vendor.ComplianceDocuments ?? [];
  const cois = vendor.COIs ?? [];

  // PandaDoc-sent docs are valid when completed
  const hasValidDoc = (type) => hasCompletedDoc(docs, type);

  // COI is valid when a record exists that is verified AND not expired
  const now = new Date();
  const hasValidCOI = cois.some(
    (coi) =>
      coi.additionally_insured_verified &&
      coi.expiration_date &&
      new Date(coi.expiration_date) > now,
  );

  const compliance = {
    ...Object.fromEntries(
      COMPLIANCE_TYPES.map((type) => [type, hasValidDoc(type)]),
    ),
    COI: hasValidCOI,
  };

  return {
    id: vendor.id,
    company: vendor.company,
    quickbooks_id: vendor.quickbooks_id ?? null,
    primary_contact_name: primary?.name ?? null,
    email: primary?.email ?? null,
    phone: primary?.phone ?? null,
    compliance, // { ACH: bool, W9: bool, COI: bool }
  };
};

function generateRandomSixDigit() {
  const min = 100000;
  const max = 999999;
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

const serializeService = (service) => ({
  ...service,
  name: service.Service?.name,
});

const serializeVendorUpdate = (u) => ({
  id: u.id,
  vendor_id: u.vendor_id,
  check_in: u.check_in,
  check_in_notes: u.check_in_notes,
  check_out: u.check_out,
  check_out_notes: u.check_out_notes,
  created_at: u.created_at,
  vendor_company: u?.Vendor?.company ?? null,
});

const serializeWorkorderById = (workorder, notes, activityLog) => {
  return {
    client: workorder?.Site?.Client?.client,
    client_id: workorder?.Site?.Client?.id ?? null,
    client_quickbooks_id: workorder?.Site?.Client?.quickbooks_id ?? null,
    segment: segmentOf(workorder),
    priority: workorder?.priority,
    external_id: workorder?.external_id,
    work_order_number: workorder?.work_order_number,
    parent_work_order_id: workorder?.parent_work_order_id,
    site: workorder?.Site,
    status: workorder?.Status?.name,
    services: (workorder?.Services ?? []).map(serializeService),
    notes: notes.map(serializeNote),
    activity_log: activityLog.map(serializeActivityLogEntry),
    software: workorder?.Software,
    software_id: workorder?.software_id,
    type: workorder?.type,
    created_at: workorder?.created_at,
    due_date: workorder?.due_date,
    start_date: workorder?.start_date,
    scope_of_work: workorder?.scope_of_work,
    vendor: serializeVendor(workorder?.Vendor),
    msa: (workorder?.MSAs ?? [])[0] ?? null, // most recent MSA if present
    phase: workorder?.phase ?? "ops",
    attachments: workorder?.Attachments,
    vendor_updates: (workorder?.VendorUpdates ?? []).map(serializeVendorUpdate),
    // Both outside conversations; each thread on the page filters by channel.
    communications: (workorder?.Communications ?? [])
      .slice()
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at)) // chronological
      .map((m) => serializeMessage(m)),
    // Whether the client can see the client conversation (uses our portal).
    client_uses_portal:
      workorder?.Site?.Client?.Software?.name === CLIENT_PORTAL_SOFTWARE,
    // The client's work order portal (for the Accounting tab).
    client_software: workorder?.Site?.Client?.Software?.name ?? null,
    parent: workorder?.Parent
      ? {
          id: workorder.Parent.id,
          work_order_number: workorder.Parent.work_order_number,
          type: workorder.Parent.type,
          status: workorder.Parent.Status?.name ?? null,
          status_color: workorder.Parent.Status?.color ?? null,
          client_total: sumField(workorder.Parent.Services, "client_price"),
        }
      : null,
    // A child sees the whole sibling set (itself included — the card marks it);
    // a parent sees its own children.
    family: (workorder?.Parent?.Children ?? workorder?.Children ?? []).map(
      serializeFamilyMember,
    ),
    client_total: sumField(workorder?.Services, "client_price"),
    mobilization_fees: (workorder?.MobilizationFees ?? []).map(
      serializeMobilizationFee,
    ),
    program_id: workorder.Program?.program_id ?? null,
    // ── Release to vendor ──
    portal_released_at: workorder?.portal_released_at ?? null,
    portal_released_by: workorder?.PortalReleasedBy?.name ?? null,
  };
};

export default function workordersRouter(prisma) {
  const router = Router();
  registerMobilizationFeeRoutes(router, prisma);
  registerReleaseRoutes(router, prisma); // ── Release to vendor ──
  registerDuplicateRoutes(router, prisma);
  registerPrepaymentRoutes(router, prisma);

  registerAccountingRoutes(router, prisma);
  registerNteRoutes(router, prisma);

  // GET /api/workorders
  router.get("/", async (req, res) => {
    try {
      const workorders = await prisma.workOrders.findMany({
        include: {
          Services: true,
          Vendor: { select: { id: true, company: true } },
          Status: true,
          Site: {
            select: {
              store: true,
              mailing_city: true,
              mailing_state: true,
              Client: {
                select: {
                  client: true,
                  Segment: { select: { name: true } },
                  // The client's invoicing portal, for the Finance view.
                  Software: { select: { name: true } },
                },
              },
            },
          },
        },
      });
      // Project managers for the list's PM column — one query for all rows.
      const pms = await prisma.roleAssignments.findMany({
        where: {
          entity_type_id: 4, // work order
          entity_id: { in: workorders.map((w) => w.id) },
          Role: { name: "Project Manager" },
        },
        select: { entity_id: true, Employee: { select: { name: true } } },
        orderBy: { created_at: "asc" },
      });
      const pmsByWo = new Map();
      for (const { entity_id, Employee } of pms) {
        if (!Employee?.name) continue;
        const names = pmsByWo.get(entity_id) ?? [];
        if (!names.includes(Employee.name)) names.push(Employee.name);
        pmsByWo.set(entity_id, names);
      }

      res.json(
        workorders.map((wo) => ({
          ...wo,
          segment: segmentOf(wo),
          project_managers: pmsByWo.get(wo.id) ?? [],
        })),
      );
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError) {
        console.error("Prisma error fetching workorders:", error);
        res.status(400).json({
          error: "Database Error",
          code: error.code,
          message: error.message,
        });
      } else {
        console.error("Error fetching workorders:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  });

  // POST /api/workorders
  router.post("/", async (req, res) => {
    const {
      site_id,
      parent_work_order_id,
      due_date,
      start_date,
      services = [],
      user_id,
      created_by_email,
      type,
      role_assignments,
      priority,
      external_id,
      software_id,
      scope_of_work,
      program_id,
    } = req.body;

    if (!site_id || !type) {
      return res.status(400).json({ error: "site_id and type are required" });
    }

    // ── Parent validation ──────────────────────────────────────────────
    // Done up front, outside the transaction, so a bad parent comes back as a
    // real status code rather than a 500 thrown from inside the retry loop.
    let parent = null;
    if (parent_work_order_id) {
      parent = await prisma.workOrders.findUnique({
        where: { id: Number(parent_work_order_id) },
        select: {
          id: true,
          site_id: true,
          parent_work_order_id: true,
          vendor_id: true,
          work_order_number: true,
          phase: true,
        },
      });

      if (!parent) {
        return res.status(404).json({ error: "Parent work order not found" });
      }
      if (parent.phase === "finance") {
        return res.status(409).json({
          error:
            "That job is in finance. Send it back to ops before adding work to it.",
        });
      }
      if (parent.parent_work_order_id) {
        return res
          .status(400)
          .json({ error: "A child work order can't itself be a parent" });
      }
      if (parent.site_id !== Number(site_id)) {
        return res
          .status(400)
          .json({ error: "A child work order must be at the parent's site" });
      }
    }

    let program = null;
    if (program_id) {
      if (parent)
        return res
          .status(400)
          .json({ error: "A program work order can't be a child work order" });
      try {
        program = await checkProgramFor(prisma, {
          programId: Number(program_id),
          siteId: Number(site_id),
        });
      } catch (e) {
        if (e instanceof ProgramWorkOrderError)
          return res.status(e.status).json({ error: e.message });
        throw e;
      }
    }

    // A program work order is priced by its program; no hand-typed services.
    const lineItems = program ? [] : services;

    const createWorkOrder = async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const work_order_number = `NFC-${generateRandomSixDigit()}`;
        try {
          return await prisma.$transaction(async (tx) => {
            // A parent is a client-facing container; the vendor work lives on
            // its children. Giving it a first child retires its own vendor.
            if (parent?.vendor_id) {
              await tx.workOrders.update({
                where: { id: parent.id },
                // ── Release to vendor: the parent leaves the vendor's portal too
                data: {
                  vendor_id: null,
                  portal_released_at: null,
                  portal_released_by: null,
                },
              });

              await logActivity(tx, {
                entityTypeId: entity_type_id,
                entityId: parent.id,
                userId: user_id,
                action:
                  "Removed the vendor: the work now runs on child work orders",
              });
            }

            const workorder = await tx.workOrders.create({
              data: {
                site_id: Number(site_id),
                parent_work_order_id: parent?.id ?? null,
                status_id: 1,
                work_order_number,
                created_by_email,
                type,
                priority,
                external_id,
                software_id: software_id ?? null,
                start_date: start_date ? new Date(start_date) : null,
                due_date: due_date ? new Date(due_date) : null,
                scope_of_work,
              },
            });
            if (program)
              await attachProgram(tx, { workOrder: workorder, program });

            if (lineItems.length > 0) {
              await tx.workOrderServices.createMany({
                data: lineItems.map((s) => ({
                  work_order_id: workorder.id,
                  trade_id: s.service_id,
                  client_price: s.client_price ?? null,
                  vendor_price: s.vendor_price ?? null,
                })),
              });
            }

            if (role_assignments?.length > 0) {
              await tx.roleAssignments.createMany({
                data: role_assignments.map((ra) => ({
                  internal_role_id: ra.internal_role_id,
                  employee_id: ra.employee_id,
                  entity_type_id: entity_type_id,
                  entity_id: workorder.id,
                })),
              });
            }

            await logActivities(tx, [
              {
                entityTypeId: entity_type_id,
                entityId: workorder.id,
                userId: user_id,
                action: parent
                  ? `Created work order ${workorder.work_order_number} under ${parent.work_order_number}`
                  : `Created work order ${workorder.work_order_number}`,
              },
              parent && {
                entityTypeId: entity_type_id,
                entityId: parent.id,
                userId: user_id,
                action: `Added child work order ${workorder.work_order_number}`,
              },
            ]);

            return workorder;
          });
        } catch (err) {
          // Only retry a genuine work_order_number collision. Any other unique
          // violation would loop five times and still fail, hiding the cause.
          const isNumberCollision =
            err.code === "P2002" &&
            String(err.meta?.target ?? "").includes("work_order_number");
          if (isNumberCollision && attempt < 4) continue;
          throw err;
        }
      }
      throw new Error("Could not generate a unique work order number");
    };

    try {
      const workorder = await createWorkOrder();

      // Same shape as GET /api/workorders, so the client can drop this
      // straight into the grid without a refetch if it wants to.
      const full = await prisma.workOrders.findUnique({
        where: { id: workorder.id },
        include: {
          Services: true,
          Status: true,
          Vendor: { select: { id: true, company: true } },
          Site: {
            select: {
              store: true,
              mailing_city: true,
              mailing_state: true,
              Client: {
                select: { client: true, Segment: { select: { name: true } } },
              },
            },
          },
        },
      });

      res.status(201).json({ ...full, segment: segmentOf(full) });
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError) {
        if (error.code === "P2002") {
          return res
            .status(409)
            .json({ error: "Work order number collision after retries" });
        }
        if (error.code === "P2003") {
          return res
            .status(400)
            .json({ error: "Invalid site, software, or service reference" });
        }
        console.error("Prisma error creating workorder:", error);
        res.status(400).json({ error: "Database Error", code: error.code });
      } else {
        console.error("Error creating workorder:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  });

  // PUT /api/workorders/:id/unlink
  router.put("/:id/unlink", async (req, res) => {
    const { id } = req.params;
    const { user_id } = req.body;
    try {
      const wo = await prisma.workOrders.findUnique({
        where: { id: Number(id) },
        select: {
          id: true,
          work_order_number: true,
          parent_work_order_id: true,
          phase: true,
        },
      });
      if (!wo) return res.status(404).json({ error: "Work order not found" });
      if (!wo.parent_work_order_id) {
        return res
          .status(400)
          .json({ error: "That work order isn't part of a job" });
      }
      if (wo.phase === "finance") {
        return res.status(409).json({
          error:
            "This job is in finance. Send it back to ops before splitting it up.",
        });
      }

      await prisma.$transaction(async (tx) => {
        await tx.workOrders.update({
          where: { id: wo.id },
          data: { parent_work_order_id: null },
        });
        await logActivities(tx, [
          {
            entityTypeId: entity_type_id,
            entityId: wo.id,
            userId: user_id,
            action: "Split off from its parent job",
          },
          {
            entityTypeId: entity_type_id,
            entityId: wo.parent_work_order_id,
            userId: user_id,
            action: `Removed child work order ${wo.work_order_number}`,
          },
        ]);
      });

      res.json({ id: wo.id, parent_work_order_id: null });
    } catch (error) {
      console.error("Error unlinking work order:", error);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  // POST /api/workorders/:id/services
  router.post("/:id/services", async (req, res) => {
    const { id } = req.params;
    const { user_id, ...body } = req.body;

    const service = {
      work_order_id: Number(id),
      trade_id: Number(body.service_id),
      client_price: body?.client_price ?? null,
      vendor_price: body?.vendor_price ?? null,
    };

    try {
      const createdService = await prisma.$transaction(async (tx) => {
        const created = await tx.workOrderServices.create({
          data: service,
          include: { Service: true },
        });
        return created;
      });
      // return in the same shape the frontend expects (name flattened)
      res.json({ ...createdService, name: createdService.Service?.name });
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError) {
        console.error("Prisma error adding service:", error);
        res.status(400).json({
          error: "Database Error",
          code: error.code,
          message: error.message,
        });
      } else {
        console.error("Error adding service:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  });

  // DELETE /api/workorders/:id/services/:sid
  router.delete("/:id/services/:sid", async (req, res) => {
    const { id, sid } = req.params;

    try {
      const deletedService = await prisma.$transaction(async (tx) => {
        // deleteMany accepts a compound (non-unique) filter, so we can scope by
        // BOTH the work order and the service id for safety.
        await tx.workOrderServices.deleteMany({
          where: { id: Number(sid), work_order_id: Number(id) },
        });
        return { id: Number(sid) };
      });
      res.json(deletedService);
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError) {
        console.error("Prisma error deleting service:", error);
        res.status(400).json({
          error: "Database Error",
          code: error.code,
          message: error.message,
        });
      } else {
        console.error("Error deleting service:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  });

  // GET /api/workorders/statuses            every status, ops first
  // GET /api/workorders/statuses?phase=ops   just one phase's
  router.get("/statuses", async (req, res) => {
    const { phase } = req.query;
    if (phase && !PHASES.includes(phase)) {
      return res.status(400).json({ error: "Invalid phase" });
    }
    try {
      const statuses = await prisma.workOrderStatuses.findMany({
        where: phase ? { phase } : undefined,
        // Workflow order: ops statuses, then finance, each in id order.
        orderBy: [{ phase: "desc" }, { id: "asc" }],
      });
      res.json(statuses);
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError) {
        console.error("Prisma error fetching statuses:", error);
        res.status(400).json({
          error: "Database Error",
          code: error.code,
          message: error.message,
        });
      } else {
        console.error("Error fetching workorder statuses:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  });

  // GET /api/workorders/:id
  router.get("/:id", async (req, res) => {
    const { id } = req.params;

    const familySelect = {
      id: true,
      work_order_number: true,
      type: true,
      scope_of_work: true,
      Status: { select: { name: true, color: true } },
      Vendor: { select: { id: true, company: true, quickbooks_id: true } },
      Services: { select: { vendor_price: true } },
    };

    try {
      const [workorder, notes, activityLog] = await Promise.all([
        prisma.workOrders.findUnique({
          where: { id: Number(id) },
          include: {
            Status: true,
            Services: { include: { Service: true } },
            Software: true,
            Site: {
              select: {
                id: true,
                store: true,
                mailing_address: true,
                mailing_address2: true,
                mailing_city: true,
                mailing_state: true,
                mailing_zipcode: true,
                quickbooks_id: true,
                Client: {
                  select: {
                    client: true,
                    id: true,
                    Segment: { select: { name: true } },
                    Software: { select: { name: true } },
                    quickbooks_id: true,
                  },
                },
                Contacts: true,
              },
            },
            Vendor: {
              include: {
                ComplianceDocuments: true,
                Contacts: true,
                COIs: true,
              },
            },
            // Newest first, so the page's "msa" is the latest one sent.
            MSAs: { orderBy: { id: "desc" } },
            Attachments: true,
            VendorUpdates: {
              include: {
                Vendor: true,
              },
            },
            Communications: { include: MESSAGE_INCLUDE },
            Parent: {
              select: {
                id: true,
                work_order_number: true,
                type: true,
                Status: { select: { name: true, color: true } },
                Services: { select: { client_price: true } },
                Children: { select: familySelect }, // ← the siblings
              },
            },
            Children: { select: familySelect },
            MobilizationFees: {
              orderBy: { created_at: "desc" },
              include: {
                Vendor: { select: { id: true, company: true } },
                CreatedBy: { select: { id: true, name: true } },
                SentBy: { select: { id: true, name: true } },
                PaidBy: { select: { id: true, name: true } },
              },
            },
            Program: { select: { program_id: true } },
            PortalReleasedBy: { select: { name: true } }, // ── Release to vendor ──
          },
        }),
        prisma.notes.findMany({
          where: {
            entity_type_id: entity_type_id,
            entity_id: Number(id),
            parent_note_id: null,
          },
          include: {
            Author: true,
            Replies: { include: { Author: true } },
            NoteTaggedUsers: { include: { TaggedUser: true } },
          },
        }),
        loadActivity(prisma, entity_type_id, id),
      ]);

      res.json(serializeWorkorderById(workorder, notes, activityLog));
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError) {
        console.error("Prisma error fetching workorder:", error);
        res.status(400).json({
          error: "Database Error",
          code: error.code,
          message: error.message,
        });
      } else {
        console.error("Error fetching workorder:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  });

  // PUT /api/workorders/:id
  router.put("/:id", async (req, res) => {
    const { id } = req.params;
    // confirm_pull_back: OK to take a released work order out of the old
    // vendor's portal when the vendor changes.
    const { user_id, changes = {}, confirm_pull_back = false } = req.body;

    const allowed = [
      "external_id",
      "type",
      "priority",
      "software_id",
      "status_id",
      "start_date",
      "due_date",
      "scope_of_work",
      "vendor_id",
    ];

    // Phase only changes through POST /:id/phase, which checks the job is
    // actually finished and moves the children with it.
    if ("phase" in changes) {
      return res.status(400).json({
        error: "Use Move to Finance / Send back to Ops to change the phase",
      });
    }

    const data = {};
    for (const key of allowed) {
      if (key in changes) {
        if ((key === "start_date" || key === "due_date") && changes[key]) {
          data[key] = new Date(changes[key]);
        } else if (
          key === "software_id" ||
          key === "status_id" ||
          key === "vendor_id"
        ) {
          data[key] =
            changes[key] === "" || changes[key] == null
              ? null
              : Number(changes[key]);
        } else {
          data[key] = changes[key];
        }
      }
    }

    if (Object.keys(data).length === 0) {
      return res.status(400).json({ error: "No valid fields to update" });
    }

    if (data.status_id != null) {
      try {
        await checkStatusChange(prisma, Number(id), data.status_id);
      } catch (e) {
        if (e instanceof PhaseError) {
          return res.status(e.status).json({ error: e.message });
        }
        throw e;
      }
    }

    try {
      const updated = await prisma.$transaction(async (tx) => {
        // ── Release to vendor: a new (or no) vendor never inherits a release
        const release =
          "vendor_id" in data
            ? await pullBackForVendorChange(tx, {
                id: Number(id),
                newVendorId: data.vendor_id,
                confirmed: Boolean(confirm_pull_back),
                userId: user_id,
              })
            : {};
        const workorder = await tx.workOrders.update({
          where: { id: Number(id) },
          data: { ...data, ...release },
          include: {
            Status: true,
            Software: true,
            Vendor: { include: { Contacts: true } },
          },
        });

        const action = describeUpdate(
          changesFor(Object.entries(data), {
            external_id: "external ID",
            status_id: { label: "status", show: () => workorder.Status?.name },
            vendor_id: {
              label: "vendor",
              show: () => workorder.Vendor?.company,
            },
            software_id: {
              label: "platform",
              show: () => workorder.Software?.name,
            },
            start_date: { label: "start date", show: dateText },
            due_date: { label: "due date", show: dateText },
            scope_of_work: { label: "scope of work", long: true },
          }),
        );
        if (action) {
          await logActivity(tx, {
            entityTypeId: entity_type_id,
            entityId: Number(id),
            userId: user_id,
            action,
          });
        }
        // A vendor change shows on the vendor too.
        if (data.vendor_id) {
          await logActivity(tx, {
            entityTypeId: VENDOR_ENTITY_TYPE_ID,
            entityId: data.vendor_id,
            userId: user_id,
            action: `Assigned to work order ${workorder.work_order_number}`,
          });
        }

        return workorder;
      });

      // serialize the vendor so the response matches the detail shape
      res.json({ ...updated, vendor: serializeVendor(updated.Vendor) });
    } catch (error) {
      if (error instanceof ReleaseError) {
        return res
          .status(error.status)
          .json({ error: error.message, ...error.extra });
      }
      if (error instanceof PrismaClientKnownRequestError) {
        console.error("Prisma error updating workorder:", error);
        res.status(400).json({ error: "Database Error", code: error.code });
      } else {
        console.error("Error updating workorder:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  });

  // POST /api/workorders/:id/phase
  // body: { phase: "finance" }                       hand a completed job to finance
  //       { phase: "ops", reason: "…" }              send it back, with a reason
  //       plus user_id
  router.post("/:id/phase", async (req, res) => {
    const id = Number(req.params.id);
    const { phase, reason, user_id } = req.body ?? {};
    if (!PHASES.includes(phase)) {
      return res.status(400).json({ error: "phase must be ops or finance" });
    }
    try {
      const result =
        phase === "finance"
          ? await moveToFinance(prisma, { id, userId: user_id })
          : await moveBackToOps(prisma, { id, userId: user_id, reason });
      res.json(result);
    } catch (e) {
      if (e instanceof PhaseError) {
        return res.status(e.status).json({ error: e.message, ...e.extra });
      }
      console.error("Error changing work order phase:", e);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  // PUT /api/workorders/:id/services/:sid
  router.put("/:id/services/:sid", async (req, res) => {
    const { id, sid } = req.params;
    const { changes } = req.body;

    try {
      const updated = await prisma.$transaction(async (tx) => {
        // updateMany accepts the compound filter; scope by work order + id
        await tx.workOrderServices.updateMany({
          where: { id: Number(sid), work_order_id: Number(id) },
          data: changes,
        });
        // fetch the updated row with its Service relation to return
        const row = await tx.workOrderServices.findUnique({
          where: { id: Number(sid) },
          include: { Service: true },
        });
        return row;
      });
      res.json({ ...updated, name: updated?.Service?.name });
    } catch (error) {
      console.error("Error updating service:", error);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  // POST /api/workorders/:id/msa
  router.post("/:id/msa", async (req, res) => {
    const { id } = req.params;
    const { user_id } = req.body;

    try {
      const workorder = await prisma.workOrders.findUnique({
        where: { id: Number(id) },
        include: {
          Vendor: { include: { Contacts: true } },
          Site: { include: { Client: true } },
          Services: { include: { Service: true } },
        },
      });

      if (!workorder)
        return res.status(404).json({ error: "Work order not found" });
      if (!workorder.Vendor) {
        return res
          .status(400)
          .json({ error: "No vendor assigned to this work order" });
      }

      // flatten service names for the pricing table
      const services = workorder.Services.map((s) => ({
        ...s,
        name: s.Service?.name,
      }));

      // A program work order's MSA lists its lines at the vendor's rates.
      const program = await programMsaTerms(prisma, workorder.id); // null for a standard one
      if (program) {
        if (!program.template_id) {
          return res
            .status(400)
            .json({ error: "This program has no MSA template set" });
        }
        if (program.missing.length) {
          return res.status(400).json({
            error: `Enter the vendor's rate for ${program.missing.join(", ")} first`,
          });
        }
      }

      const record = await sendWorkOrderMsa(
        workorder.Vendor,
        workorder,
        services,
        { user_id, program },
      );

      res.status(201).json(record);
    } catch (error) {
      if (error.needsPandaDocAuth) {
        return res.status(409).json({ needsPandaDocAuth: true });
      }
      console.error("Error sending work order MSA:", error);
      res.status(500).json({ error: "Failed to send MSA" });
    }
  });

  // GET /api/workorders/:id/attachments  (optionally ?category=vendor_after)
  router.get("/:id/attachments", async (req, res) => {
    const { id } = req.params;
    const { category } = req.query;
    try {
      const attachments = await prisma.workOrderAttachments.findMany({
        where: {
          work_order_id: Number(id),
          ...(category ? { category } : {}),
        },
        orderBy: { created_at: "desc" },
      });
      res.json(attachments);
    } catch (error) {
      console.error("Error fetching attachments:", error);
      res.status(500).json({ error: "Failed to fetch attachments" });
    }
  });

  // POST /api/workorders/:id/attachments
  // multipart: files[] (one or many), category, user_id
  router.post("/:id/attachments", upload.array("files"), async (req, res) => {
    const { id } = req.params;
    const { category, user_id, uploaded_by_vendor } = req.body;

    if (!VALID_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: `Invalid category: ${category}` });
    }
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: "No files provided" });
    }

    try {
      const created = [];

      for (const file of req.files) {
        const safeName = file.originalname.replace(/[^\w.\-]/g, "_");
        const blobPath = `workorders/${id}/${category}/${Date.now()}-${safeName}`;

        const blobUrl = await uploadToBlob(
          WORKORDER_ATTACHMENTS_CONTAINER,
          file.buffer,
          blobPath,
          file.mimetype,
        );

        const record = await prisma.workOrderAttachments.create({
          data: {
            work_order_id: Number(id),
            category,
            blob_url: blobUrl,
            file_name: file.originalname,
            content_type: file.mimetype,
            uploaded_by: user_id ? Number(user_id) : null,
            uploaded_by_vendor: uploaded_by_vendor === "true",
          },
        });
        created.push(record);
      }

      // Once for the batch. Vendor uploads have no employee behind them.
      if (Number(user_id)) {
        await logActivity(prisma, {
          entityTypeId: entity_type_id,
          entityId: Number(id),
          userId: user_id,
          action:
            created.length === 1
              ? `Uploaded ${created[0].file_name} (${category})`
              : `Uploaded ${created.length} ${category} files`,
        });
      }

      res.status(201).json(created);
    } catch (error) {
      console.error("Error uploading attachments:", error);
      res.status(500).json({ error: "Failed to upload attachments" });
    }
  });

  // DELETE /api/workorders/:id/attachments/:attachmentId
  router.delete("/:id/attachments/:attachmentId", async (req, res) => {
    const { attachmentId } = req.params;
    try {
      // NOTE: this removes the DB record; deleting the blob itself is optional
      await prisma.workOrderAttachments.delete({
        where: { id: Number(attachmentId) },
      });
      res.status(204).end();
    } catch (error) {
      console.error("Error deleting attachment:", error);
      res.status(500).json({ error: "Failed to delete attachment" });
    }
  });

  // POST /api/workorders/:id/communications
  // body: { channel: "client" | "vendor", content, user_id }
  // Our team posting in the client or the vendor conversation.
  //   - client: only when the client uses our client portal (otherwise
  //     they'd never see it)
  //   - vendor: goes to the vendor currently on the work order
  router.post("/:id/communications", async (req, res) => {
    const id = Number(req.params.id);
    const { channel, user_id } = req.body;

    if (!CHANNELS.includes(channel)) {
      return res.status(400).json({ error: "Invalid channel" });
    }
    const { content, error } = checkContent(req.body.content);
    if (error) return res.status(400).json({ error });
    if (!Number(user_id)) {
      return res.status(400).json({ error: "user_id required" });
    }

    try {
      const wo = await prisma.workOrders.findUnique({
        where: { id },
        select: {
          id: true,
          vendor_id: true,
          Site: {
            select: {
              Client: {
                select: { client: true, Software: { select: { name: true } } },
              },
            },
          },
        },
      });
      if (!wo) return res.status(404).json({ error: "Work order not found" });

      if (channel === "vendor" && !wo.vendor_id) {
        return res
          .status(400)
          .json({ error: "Assign a vendor before messaging them" });
      }
      if (
        channel === "client" &&
        wo.Site?.Client?.Software?.name !== CLIENT_PORTAL_SOFTWARE
      ) {
        return res.status(400).json({
          error: `${wo.Site?.Client?.client ?? "This client"} doesn't use the client portal, so they can't receive messages here`,
        });
      }

      const message = await createMessage(prisma, {
        workOrderId: wo.id,
        channel,
        content,
        author: { employeeId: Number(user_id) },
        vendorId: wo.vendor_id,
      });
      // Email the other side; a mail problem never fails the post.
      notifyAboutMessage(prisma, message).catch((e) =>
        console.error("Message email failed:", e),
      );
      res.status(201).json(serializeMessage(message));
    } catch (error) {
      console.error("Error adding communication:", error);
      res.status(500).json({ error: "Failed to add communication" });
    }
  });

  // PUT /api/workorders/:id/vendor-update
  // body: { vendor_id, check_in?, check_in_notes?, check_out?, check_out_notes? }
  router.put("/:id/vendor-update", async (req, res) => {
    const { id } = req.params;
    const { vendor_id, check_in, check_in_notes, check_out, check_out_notes } =
      req.body;

    if (!vendor_id)
      return res.status(400).json({ error: "vendor_id required" });

    // only include fields actually sent (so check-in doesn't wipe check-out, etc.)
    const fields = {};
    if (check_in !== undefined)
      fields.check_in = check_in ? new Date(check_in) : null;
    if (check_in_notes !== undefined) fields.check_in_notes = check_in_notes;
    if (check_out !== undefined)
      fields.check_out = check_out ? new Date(check_out) : null;
    if (check_out_notes !== undefined) fields.check_out_notes = check_out_notes;

    try {
      const update = await prisma.workOrderVendorUpdates.upsert({
        where: {
          work_order_id_vendor_id: {
            // composite unique key
            work_order_id: Number(id),
            vendor_id: Number(vendor_id),
          },
        },
        update: fields,
        create: {
          work_order_id: Number(id),
          vendor_id: Number(vendor_id),
          ...fields,
        },
      });
      res.json(update);
    } catch (error) {
      console.error("Error updating vendor update:", error);
      res.status(500).json({ error: "Failed to update vendor update" });
    }
  });

  return router;
}
