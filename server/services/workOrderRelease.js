// services/workOrderRelease.js
//
// Releasing a work order to its vendor: it appears in their portal and their
// portal logins get an email. Pulling it back hides it again.
//
//   releaseChecklist(prisma, id)   what's done and what's missing
//   releaseWorkOrder(prisma, { id, userId })
//   pullBackWorkOrder(prisma, { id, userId, reason })
//   releaseClearedFor(wo)          fields to add to a vendor change, so the
//                                  new vendor never inherits a release
//
// A work order can be released once the vendor is fully onboarded for it,
// the same five things the Vendor Onboarding card shows:
//   vendor assigned · vendor price (or program rates) set · work order MSA
//   signed by this vendor · COI verified and unexpired · W9 completed
import { logActivities } from "../utils/logActivity.js";
import { DOC_TYPES, hasCompletedDoc } from "../utils/complianceDocs.js";
import { loadProgramWorkOrder } from "./programs/programWorkOrders.js";
import { sendMail } from "./mail.js";

const WORK_ORDER = 4;
const VENDOR = 1;

export class ReleaseError extends Error {
  constructor(message, status = 400, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const SELECT = {
  id: true,
  work_order_number: true,
  vendor_id: true,
  site_id: true,
  phase: true,
  scope_of_work: true,
  start_date: true,
  due_date: true,
  type: true,
  portal_released_at: true,
  Services: { select: { vendor_price: true } },
  Children: { select: { id: true } },
  Site: {
    select: {
      store: true,
      mailing_address: true,
      mailing_city: true,
      mailing_state: true,
      mailing_zipcode: true,
      Client: { select: { client: true } },
    },
  },
  Vendor: {
    select: {
      id: true,
      company: true,
      ComplianceDocuments: true,
      COIs: true,
    },
  },
  Program: { select: { program_id: true } },
};

async function load(prisma, id) {
  const wo = await prisma.workOrders.findUnique({ where: { id: Number(id) }, select: SELECT });
  if (!wo) throw new ReleaseError("Work order not found", 404);
  return wo;
}

/** The onboarding checklist for the vendor on this work order. */
export async function releaseChecklist(prisma, id, wo = null) {
  wo = wo ?? (await load(prisma, id));
  const vendor = wo.Vendor;

  let priced = false;
  let pricedDetail = null;
  if (wo.Program) {
    const view = await loadProgramWorkOrder(prisma, wo.id);
    const items = (view?.rate_items ?? []).filter((i) => i.active);
    const set = items.filter((i) => i.vendor_rate != null).length;
    priced = Boolean(vendor) && items.length > 0 && set === items.length;
    if (!priced && items.length) pricedDetail = `${set} of ${items.length} lines`;
  } else {
    priced = wo.Services.length > 0 && wo.Services.every((s) => s.vendor_price != null);
  }

  // The MSA has to be this vendor's: a replaced vendor's signed MSA doesn't count.
  const msa = vendor
    ? await prisma.workOrderMSAs.findFirst({
        where: { work_order_id: wo.id, vendor_id: vendor.id },
        orderBy: { id: "desc" },
        select: { status: true },
      })
    : null;

  const now = new Date();
  const coi = (vendor?.COIs ?? []).some(
    (c) => c.additionally_insured_verified && c.expiration_date && new Date(c.expiration_date) > now,
  );
  const w9 = hasCompletedDoc(vendor?.ComplianceDocuments ?? [], DOC_TYPES.W9);

  const items = [
    { key: "assigned", label: "Vendor Assigned", complete: Boolean(vendor) },
    { key: "priced", label: wo.Program ? "Vendor Rates Set" : "Vendor Price Set", complete: priced, detail: pricedDetail },
    { key: "msa", label: "Work Order MSA Signed", complete: msa?.status === "completed" },
    { key: "coi", label: "COI Verified", complete: coi },
    { key: "w9", label: "W9 Verified", complete: w9 },
  ];
  return { items, missing: items.filter((i) => !i.complete).map((i) => i.label), ready: items.every((i) => i.complete) };
}

/* ── Email ───────────────────────────────────────────────────────────── */

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const day = (d) =>
  d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : null;

export function releaseEmail(wo, link) {
  const s = wo.Site ?? {};
  const where = [s.store, s.mailing_city, s.mailing_state].filter(Boolean).join(", ");
  const address = [s.mailing_address, [s.mailing_city, s.mailing_state].filter(Boolean).join(", "), s.mailing_zipcode]
    .filter(Boolean)
    .join(" ");
  const row = (label, value) =>
    value
      ? `<tr><td style="padding: 4px 16px 4px 0; color: #6b7280; vertical-align: top; white-space: nowrap;">${label}</td><td style="padding: 4px 0;">${esc(value)}</td></tr>`
      : "";
  const subject = `New work order ${wo.work_order_number}${where ? ` · ${where}` : ""}`;
  const html = `
  <div style="font-family: Arial, sans-serif; max-width: 560px; color: #1f2937;">
    <p style="margin: 0 0 16px; font-size: 16px;">
      Work order <strong>${esc(wo.work_order_number)}</strong> has been released to ${esc(wo.Vendor.company)}.
    </p>
    <table style="border-collapse: collapse; font-size: 14px; margin-bottom: 16px;">
      ${row("Client", s.Client?.client)}
      ${row("Site", s.store)}
      ${row("Address", address)}
      ${row("Type", wo.type)}
      ${row("Start", day(wo.start_date))}
      ${row("Due", day(wo.due_date))}
    </table>
    ${
      wo.scope_of_work
        ? `<div style="border-left: 4px solid #E07B39; background: #f9fafb; padding: 12px 16px; white-space: pre-wrap; font-size: 14px; line-height: 1.5;">${esc(wo.scope_of_work)}</div>`
        : ""
    }
    ${
      link
        ? `<p style="margin: 24px 0;">
      <a href="${esc(link)}" style="background: #1B3A5C; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 4px; font-weight: bold; display: inline-block;">Open in the vendor portal</a>
    </p>`
        : ""
    }
    <p style="font-size: 12px; color: #9ca3af; margin-top: 24px;">
      Check in and out, upload photos and message us from the portal.
    </p>
  </div>`;
  return { subject, html };
}

async function emailVendor(prisma, wo) {
  const users = await prisma.vendorUsers.findMany({
    where: { vendor_id: wo.vendor_id, is_active: true },
    select: { email: true },
  });
  const emails = [...new Set(users.map((u) => u.email?.trim().toLowerCase()).filter(Boolean))];
  if (!emails.length) return { emailed: [], failed: [] };

  const base = String(process.env.VENDOR_PORTAL_URL ?? "").replace(/\/+$/, "");
  const { subject, html } = releaseEmail(wo, base ? `${base}/work-orders/${wo.id}` : null);
  // One email each, so nobody sees anyone else's address.
  const results = await Promise.allSettled(emails.map((to) => sendMail({ to, subject, html })));
  const failed = emails.filter((_, i) => results[i].status === "rejected");
  results
    .filter((r) => r.status === "rejected")
    .forEach((r) => console.error("Release email failed:", r.reason?.message ?? r.reason));
  return { emailed: emails.filter((e) => !failed.includes(e)), failed };
}

/* ── Release / pull back ─────────────────────────────────────────────── */

/**
 * Release to the vendor and email their portal logins. Resolves to
 * { portal_released_at, emailed: [addresses], failed: [addresses], no_logins }.
 * A mail problem never undoes the release.
 */
export async function releaseWorkOrder(prisma, { id, userId }) {
  const wo = await load(prisma, id);
  if (!wo.Vendor) throw new ReleaseError("Assign a vendor first");
  if (wo.portal_released_at) throw new ReleaseError(`Already released to ${wo.Vendor.company}`, 409);
  if (wo.phase === "finance") throw new ReleaseError("This work order is in finance. Send it back to ops first.", 409);
  if (wo.Children.length) {
    throw new ReleaseError("This job's work is on its child work orders. Release those instead.");
  }
  const check = await releaseChecklist(prisma, wo.id, wo);
  if (!check.ready) {
    throw new ReleaseError(`Finish onboarding first: ${check.missing.join(", ")}`, 400, { missing: check.missing });
  }

  const at = new Date();
  await prisma.$transaction(async (tx) => {
    // Guarded on "not released yet" so two clicks can't both send emails.
    const { count } = await tx.workOrders.updateMany({
      where: { id: wo.id, vendor_id: wo.vendor_id, portal_released_at: null },
      data: { portal_released_at: at, portal_released_by: Number(userId) || null },
    });
    if (!count) throw new ReleaseError("This work order changed. Refresh and try again.", 409);
    await logActivities(tx, [
      { entityTypeId: WORK_ORDER, entityId: wo.id, userId, action: `Released to ${wo.Vendor.company}` },
      { entityTypeId: VENDOR, entityId: wo.vendor_id, userId, action: `Released work order ${wo.work_order_number}` },
    ]);
  });

  let mail = { emailed: [], failed: [] };
  try {
    mail = await emailVendor(prisma, wo);
  } catch (e) {
    console.error("Release email failed:", e);
    mail = { emailed: [], failed: ["(all)"] };
  }
  return {
    portal_released_at: at,
    ...mail,
    no_logins: mail.emailed.length === 0 && mail.failed.length === 0,
  };
}

/** Take it back out of the vendor's portal. A reason is required and logged. */
export async function pullBackWorkOrder(prisma, { id, userId, reason }) {
  const why = String(reason ?? "").trim();
  if (!why) throw new ReleaseError("Say why it's being pulled back");
  if (why.length > 300) throw new ReleaseError("Keep the reason under 300 characters");
  const wo = await load(prisma, id);
  if (!wo.portal_released_at) throw new ReleaseError("It isn't released", 409);

  await prisma.$transaction(async (tx) => {
    await tx.workOrders.update({
      where: { id: wo.id },
      data: { portal_released_at: null, portal_released_by: null },
    });
    await logActivities(tx, [
      { entityTypeId: WORK_ORDER, entityId: wo.id, userId, action: `Pulled back from ${wo.Vendor?.company ?? "the vendor"}: ${why}` },
      wo.vendor_id && {
        entityTypeId: VENDOR,
        entityId: wo.vendor_id,
        userId,
        action: `Work order ${wo.work_order_number} pulled back: ${why}`,
      },
    ]);
  });
  return { portal_released_at: null };
}

/**
 * For PUT /api/workorders/:id. When the vendor changes on a released work
 * order, the caller has to say it's OK to take it out of the old vendor's
 * portal (confirm_pull_back); this returns the extra fields to save and logs
 * it. Throws a 409 the frontend turns into the "are you sure" dialog.
 */
export async function pullBackForVendorChange(tx, { id, newVendorId, confirmed, userId }) {
  const wo = await tx.workOrders.findUnique({
    where: { id: Number(id) },
    select: { id: true, vendor_id: true, work_order_number: true, portal_released_at: true, Vendor: { select: { company: true } } },
  });
  if (!wo?.portal_released_at || (newVendorId ?? null) === wo.vendor_id) return {};
  if (!confirmed) {
    throw new ReleaseError(`This work order is released to ${wo.Vendor?.company ?? "the vendor"}.`, 409, {
      needs_pull_back: true,
      vendor: wo.Vendor?.company ?? null,
    });
  }
  await logActivities(tx, [
    {
      entityTypeId: WORK_ORDER,
      entityId: wo.id,
      userId,
      action: `Pulled back from ${wo.Vendor?.company ?? "the vendor"}: ${newVendorId ? "vendor replaced" : "vendor removed"}`,
    },
    wo.vendor_id && {
      entityTypeId: VENDOR,
      entityId: wo.vendor_id,
      userId,
      action: `Work order ${wo.work_order_number} pulled back: ${newVendorId ? "vendor replaced" : "vendor removed"}`,
    },
  ]);
  return { portal_released_at: null, portal_released_by: null };
}

