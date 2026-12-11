// services/vendorVisitNotifications.js
//
// Emails our team when a vendor checks out of a work order in the portal,
// like the old app's "Vendor Checked Out" email to the project manager.
//
// Who: everyone on the work order's Team card; if nobody is assigned,
// OPS_NOTIFICATIONS_EMAIL (the same as for vendor messages).
//
// Call it after the check-out is saved, without awaiting it, so a mail
// problem never fails the check-out:
//
//   notifyCheckOut(prisma, { workOrderId, vendorUserName }).catch((e) =>
//     console.error("Check-out email failed:", e));
import { sendMail } from "./mail.js";

const WORK_ORDER = 4;
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function teamEmails(prisma, workOrderId) {
  const team = await prisma.roleAssignments.findMany({
    where: { entity_type_id: WORK_ORDER, entity_id: workOrderId },
    select: { Employee: { select: { email: true, terminated: true } } },
  });
  const emails = [
    ...new Set(
      team
        .map((t) => t.Employee)
        .filter((e) => e && !e.terminated && e.email)
        .map((e) => e.email.trim().toLowerCase()),
    ),
  ];
  if (!emails.length && process.env.OPS_NOTIFICATIONS_EMAIL) emails.push(process.env.OPS_NOTIFICATIONS_EMAIL.trim().toLowerCase());
  return emails;
}

export async function notifyCheckOut(prisma, { workOrderId, vendorUserName }) {
  const wo = await prisma.workOrders.findUnique({
    where: { id: workOrderId },
    select: {
      id: true,
      work_order_number: true,
      Vendor: { select: { company: true } },
      Site: { select: { store: true, mailing_city: true, mailing_state: true, Client: { select: { client: true } } } },
      VendorUpdates: { select: { vendor_id: true, check_out: true, check_out_notes: true } },
    },
  });
  if (!wo) return { sent: 0 };
  const emails = await teamEmails(prisma, wo.id);
  if (!emails.length) return { sent: 0, skipped: "no recipients" };

  const visit = wo.VendorUpdates.find((v) => v.check_out) ?? {};
  const site = [wo.Site?.Client?.client, wo.Site?.store, [wo.Site?.mailing_city, wo.Site?.mailing_state].filter(Boolean).join(", ")]
    .filter(Boolean)
    .join(" · ");
  const base = String(process.env.OPS_APP_URL ?? "").replace(/\/+$/, "");
  const link = base ? `${base}/workorders/${wo.id}` : null;
  const when = visit.check_out ? new Date(visit.check_out).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : null;
  const row = (k, v) => (v ? `<tr><td style="padding:4px 16px 4px 0;color:#6b7280;">${k}</td><td style="padding:4px 0;">${esc(v)}</td></tr>` : "");

  const subject = `${wo.Vendor?.company ?? "The vendor"} checked out of ${wo.work_order_number}`;
  const html = `
  <div style="font-family: Arial, sans-serif; max-width: 560px; color: #1f2937;">
    <p style="margin:0 0 16px;font-size:16px;"><strong>${esc(wo.Vendor?.company ?? "The vendor")}</strong> checked out and marked
      <strong>${esc(wo.work_order_number)}</strong> complete.</p>
    <table style="border-collapse:collapse;font-size:14px;margin-bottom:16px;">
      ${row("Site", site)}
      ${row("Checked out", when)}
      ${row("By", vendorUserName)}
    </table>
    ${
      visit.check_out_notes
        ? `<div style="border-left:4px solid #E07B39;background:#f9fafb;padding:12px 16px;white-space:pre-wrap;font-size:14px;line-height:1.5;">${esc(visit.check_out_notes)}</div>`
        : ""
    }
    <p style="color:#b91c1c;font-weight:bold;margin-top:20px;">Review the work order and the vendor's photos before moving it to finance.</p>
    ${
      link
        ? `<p style="margin:24px 0;"><a href="${esc(link)}" style="background:#1B3A5C;color:#fff;text-decoration:none;padding:12px 20px;border-radius:4px;font-weight:bold;display:inline-block;">Review work order</a></p>`
        : ""
    }
  </div>`;

  const results = await Promise.allSettled(emails.map((to) => sendMail({ to, subject, html })));
  results
    .filter((r) => r.status === "rejected")
    .forEach((r) => console.error("Check-out email failed:", r.reason?.message ?? r.reason));
  return { sent: results.filter((r) => r.status === "fulfilled").length };
}
