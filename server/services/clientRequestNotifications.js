// services/clientRequestNotifications.js — tells ops what a client did in the
// client portal.
//   notifyClientSubmission  new work order → OPS_NOTIFICATIONS_EMAIL (the shared
//                           inbox); ops assigns the Team from there
//   notifyClientReopened    a completed job reopened → the work order's Team,
//                           else the shared inbox
//
// Call without awaiting, so a mail problem never fails the submission:
//   notifyClientSubmission(prisma, id).catch((e) => console.error(...))
import { sendMail } from "./mail.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const base = (key) => String(process.env[key] ?? "").replace(/\/+$/, "");
const button = (href, text) =>
  `<p style="margin:24px 0;"><a href="${esc(href)}" style="background:#1B3A5C;color:#fff;text-decoration:none;padding:12px 20px;border-radius:4px;font-weight:bold;display:inline-block;">${esc(text)}</a></p>`;
const row = (k, v) => (v ? `<tr><td style="padding:4px 16px 4px 0;color:#6b7280;vertical-align:top;">${k}</td><td style="padding:4px 0;">${v}</td></tr>` : "");
const quote = (t) => `<div style="border-left:4px solid #E07B39;background:#f9fafb;padding:12px 16px;white-space:pre-wrap;">${esc(t)}</div>`;
const wrap = (body) => `<div style="font-family: Arial, sans-serif; max-width: 560px; color: #1f2937; font-size: 15px; line-height: 1.5;">${body}</div>`;
const dateText = (d) => (d ? new Date(d).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : null);

export async function notifyClientSubmission(prisma, workOrderId) {
  const to = String(process.env.OPS_NOTIFICATIONS_EMAIL ?? "").trim();
  if (!to) return { sent: 0, skipped: "OPS_NOTIFICATIONS_EMAIL is not set" };
  const wo = await prisma.workOrders.findUnique({
    where: { id: workOrderId },
    select: {
      id: true,
      work_order_number: true,
      priority: true,
      scope_of_work: true,
      due_date: true,
      external_id: true,
      submitted_by_client_user_id: true,
      Site: {
        select: {
          store: true,
          mailing_address: true,
          mailing_city: true,
          mailing_state: true,
          Client: { select: { client: true } },
        },
      },
      Services: { select: { Service: { select: { name: true } } } },
      Attachments: { select: { id: true } },
    },
  });
  if (!wo) return { sent: 0 };
  const who = wo.submitted_by_client_user_id
    ? await prisma.clientUsers.findUnique({ where: { id: wo.submitted_by_client_user_id }, select: { name: true, email: true, phone: true } })
    : null;

  const client = wo.Site?.Client?.client ?? "A client";
  const site = wo.Site?.store ?? "";
  const address = [wo.Site?.mailing_address, [wo.Site?.mailing_city, wo.Site?.mailing_state].filter(Boolean).join(", ")].filter(Boolean).join(", ");
  const urgent = wo.priority === "Emergency" || wo.priority === "High";
  const link = base("OPS_APP_URL") ? `${base("OPS_APP_URL")}/workorders/${wo.id}` : null;
  const service = wo.Services?.map((s) => s.Service?.name).filter(Boolean).join(", ");
  const files = wo.Attachments?.length ?? 0;

  const subject = `${wo.priority === "Emergency" ? "[EMERGENCY] " : wo.priority === "High" ? "[High] " : ""}New client request ${wo.work_order_number} · ${client}${site ? ` · ${site}` : ""}`;
  const html = wrap(`
    ${wo.priority === "Emergency" ? `<p style="background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;padding:10px 14px;border-radius:4px;font-weight:bold;">Emergency: the client needs someone on this right away.</p>` : ""}
    <p><strong>${esc(who?.name ?? "Someone")}</strong> at <strong>${esc(client)}</strong> submitted a work order in the client portal.</p>
    <table style="border-collapse:collapse;font-size:14px;margin-bottom:16px;">
      ${row("Work order", esc(wo.work_order_number))}
      ${row("Site", esc([site, address].filter(Boolean).join(" · ")))}
      ${row("Priority", urgent ? `<strong style="color:#b91c1c;">${esc(wo.priority)}</strong>` : esc(wo.priority))}
      ${row("Kind of work", esc(service || "Not sure"))}
      ${row("Needed by", esc(dateText(wo.due_date)))}
      ${row("Their reference", esc(wo.external_id))}
      ${row("Submitted by", esc([who?.name, who?.email, who?.phone].filter(Boolean).join(" · ")))}
      ${row("Attachments", files ? `${files} on the work order` : "")}
    </table>
    ${quote(wo.scope_of_work)}
    <p style="margin-top:20px;">It's in ops as <strong>New</strong> with no Team yet.</p>
    ${link ? button(link, "Open the work order") : ""}`);
  await sendMail({ to, subject, html, ...(who?.email && { replyTo: who.email }) });
  return { sent: 1 };
}

/** Our team on the work order, else the shared inbox. */
async function teamEmails(prisma, workOrderId) {
  const team = await prisma.roleAssignments.findMany({
    where: { entity_type_id: 4, entity_id: workOrderId },
    select: { Employee: { select: { email: true, terminated: true } } },
  });
  const emails = [...new Set(team.map((t) => t.Employee).filter((e) => e && !e.terminated && e.email).map((e) => e.email.trim().toLowerCase()))];
  const inbox = String(process.env.OPS_NOTIFICATIONS_EMAIL ?? "").trim();
  if (!emails.length && inbox) emails.push(inbox);
  return emails;
}

/**
 * A client reopened a completed work order from the portal. Goes to the work
 * order's Team (or the shared inbox), with their reason.
 */
export async function notifyClientReopened(prisma, workOrderId, { reason, by }) {
  const to = await teamEmails(prisma, workOrderId);
  if (!to.length) return { sent: 0, skipped: "no recipients" };
  const wo = await prisma.workOrders.findUnique({
    where: { id: workOrderId },
    select: { id: true, work_order_number: true, Site: { select: { store: true, Client: { select: { client: true } } } } },
  });
  if (!wo) return { sent: 0 };
  const client = wo.Site?.Client?.client ?? "The client";
  const link = base("OPS_APP_URL") ? `${base("OPS_APP_URL")}/workorders/${wo.id}` : null;
  const subject = `Client reopened ${wo.work_order_number} · ${client}${wo.Site?.store ? ` · ${wo.Site.store}` : ""}`;
  const html = wrap(`
    <p><strong>${esc(by?.name ?? "Someone")}</strong> at <strong>${esc(client)}</strong> reopened <strong>${esc(wo.work_order_number)}</strong> in the client portal. It's back to <strong>Reopened</strong>.</p>
    ${quote(reason)}
    <p style="margin-top:20px;">Their reason is also in the work order's client Messages, so you can reply there.</p>
    ${link ? button(link, "Open the work order") : ""}`);
  await Promise.all(to.map((addr) => sendMail({ to: addr, subject, html, ...(by?.email && { replyTo: by.email }) })));
  return { sent: to.length };
}
