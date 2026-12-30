// services/nteNotifications.js — emails about NTE increase requests.
//
//   notifyNteRequested       the vendor asked for more → the work order's Team
//                            (or OPS_NOTIFICATIONS_EMAIL if nobody's on it)
//   notifyNteDecided         we approved or denied it → the vendor user who asked
//   notifyNteSentToClient    we asked the client → their portal logins for the
//                            site (CLIENT_PORTAL_URL link to approve it)
//   notifyNteClientAnswered  the client answered in the portal → the Team
//
// Call without awaiting, so a mail problem never fails the request:
//   notifyNteRequested(prisma, id).catch((e) => console.error(...))
import { sendMail } from "./mail.js";
import { WORK_ORDER, money, num } from "./nteRequests.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const base = (key) => String(process.env[key] ?? "").replace(/\/+$/, "");
const button = (href, text) =>
  `<p style="margin:24px 0;"><a href="${esc(href)}" style="background:#1B3A5C;color:#fff;text-decoration:none;padding:12px 20px;border-radius:4px;font-weight:bold;display:inline-block;">${esc(text)}</a></p>`;
const row = (k, v) => (v ? `<tr><td style="padding:4px 16px 4px 0;color:#6b7280;vertical-align:top;">${k}</td><td style="padding:4px 0;">${v}</td></tr>` : "");
const quote = (t) => `<div style="border-left:4px solid #E07B39;background:#f9fafb;padding:12px 16px;white-space:pre-wrap;">${esc(t)}</div>`;
const wrap = (body) => `<div style="font-family: Arial, sans-serif; max-width: 560px; color: #1f2937; font-size: 15px; line-height: 1.5;">${body}</div>`;

async function teamEmails(prisma, workOrderId) {
  const team = await prisma.roleAssignments.findMany({
    where: { entity_type_id: WORK_ORDER, entity_id: workOrderId },
    select: { Employee: { select: { email: true, terminated: true } } },
  });
  const emails = [...new Set(team.map((t) => t.Employee).filter((e) => e && !e.terminated && e.email).map((e) => e.email.trim().toLowerCase()))];
  if (!emails.length && process.env.OPS_NOTIFICATIONS_EMAIL) emails.push(process.env.OPS_NOTIFICATIONS_EMAIL.trim());
  return emails;
}

async function load(prisma, id) {
  const r = await prisma.workOrderNteRequests.findUnique({ where: { id } });
  if (!r) return null;
  const [wo, vu] = await Promise.all([
    prisma.workOrders.findUnique({
      where: { id: r.work_order_id },
      select: { id: true, work_order_number: true, Vendor: { select: { company: true } }, Site: { select: { store: true, Client: { select: { client: true } } } } },
    }),
    r.requested_by_vendor_user_id
      ? prisma.vendorUsers.findUnique({ where: { id: r.requested_by_vendor_user_id }, select: { name: true, email: true } })
      : null,
  ]);
  return { r, wo, vu };
}

export async function notifyNteRequested(prisma, id) {
  const x = await load(prisma, id);
  if (!x?.wo) return { sent: 0 };
  const { r, wo, vu } = x;
  const to = await teamEmails(prisma, wo.id);
  if (!to.length) return { sent: 0, skipped: "no recipients" };
  const company = wo.Vendor?.company ?? "The vendor";
  const link = base("OPS_APP_URL") ? `${base("OPS_APP_URL")}/workorders/${wo.id}` : null;
  const site = [wo.Site?.Client?.client, wo.Site?.store].filter(Boolean).join(" · ");
  const subject = `NTE increase request on ${wo.work_order_number}: ${money(num(r.vendor_amount))} more`;
  const html = wrap(`
    <p><strong>${esc(company)}</strong> is asking for <strong>${esc(money(num(r.vendor_amount)))} more</strong> on ${esc(wo.work_order_number)}.</p>
    <table style="border-collapse:collapse;font-size:14px;margin-bottom:16px;">
      ${row("Site", esc(site))}
      ${row("Asked by", esc(vu?.name))}
    </table>
    ${quote(r.reason)}
    <p style="color:#b91c1c;font-weight:bold;margin-top:20px;">Approve it, deny it, or send it to the client from the work order's NTE requests.</p>
    ${link ? button(link, "Review the request") : ""}`);
  await Promise.all(to.map((addr) => sendMail({ to: addr, subject, html })));
  return { sent: to.length };
}

export async function notifyNteDecided(prisma, id) {
  const x = await load(prisma, id);
  if (!x?.vu?.email || !x.wo) return { sent: 0 };
  const { r, wo, vu } = x;
  const approved = r.status === "approved";
  const first = String(vu.name ?? "").split(/\s+/)[0] || "there";
  const asked = num(r.vendor_amount);
  const got = num(r.approved_vendor_amount);
  const link = base("VENDOR_PORTAL_URL") ? `${base("VENDOR_PORTAL_URL")}/work-orders/${wo.id}` : null;
  await sendMail({
    to: vu.email,
    subject: `Your NTE increase on ${wo.work_order_number} was ${approved ? "approved" : "denied"}`,
    html: wrap(
      approved
        ? `<p>Hi ${esc(first)},</p>
           <p>Your request for more on <strong>${esc(wo.work_order_number)}</strong> was <strong style="color:#15803d;">approved</strong>${
             got != null && got !== asked ? `: <strong>${esc(money(got))}</strong> more (you asked for ${esc(money(asked))})` : `: <strong>${esc(money(got ?? asked))}</strong> more`
           }. It's added to what you're paid for this work order.</p>
           ${link ? button(link, "View the work order") : ""}`
        : `<p>Hi ${esc(first)},</p>
           <p>Your request for ${esc(money(asked))} more on <strong>${esc(wo.work_order_number)}</strong> was <strong style="color:#b91c1c;">denied</strong>.</p>
           ${r.deny_reason ? quote(r.deny_reason) : ""}
           <p>Questions? Reply on the work order's Messages.</p>
           ${link ? button(link, "View the work order") : ""}`,
    ),
  });
  return { sent: 1 };
}

/** Active client logins who can see this work order's site. */
async function clientLoginEmails(prisma, wo) {
  const clientId = wo.Site?.client_id;
  if (!clientId) return [];
  const users = await prisma.clientUsers.findMany({
    where: { client_id: clientId, is_active: true },
    select: { email: true, Sites: { select: { site_id: true } } },
  });
  return [
    ...new Set(
      users
        .filter((u) => !u.Sites?.length || u.Sites.some((s) => s.site_id === wo.site_id))
        .map((u) => u.email?.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

/**
 * We sent an NTE increase to the client → every client login who can see the
 * site, with a link to approve or decline it in the client portal. Clients
 * without portal logins get nothing; ops sends it and records their answer.
 */
export async function notifyNteSentToClient(prisma, id) {
  const r = await prisma.workOrderNteRequests.findUnique({ where: { id } });
  if (!r || r.status !== "with_client") return { sent: 0 };
  const wo = await prisma.workOrders.findUnique({
    where: { id: r.work_order_id },
    select: { id: true, site_id: true, work_order_number: true, external_id: true, Site: { select: { client_id: true, store: true } } },
  });
  if (!wo) return { sent: 0 };
  const to = await clientLoginEmails(prisma, wo);
  if (!to.length) return { sent: 0, skipped: "no client portal logins for this site" };
  const link = base("CLIENT_PORTAL_URL") ? `${base("CLIENT_PORTAL_URL")}/work-orders/${wo.id}` : null;
  const amount = money(num(r.client_amount));
  const subject = `Approval needed: ${amount} more on ${wo.work_order_number}${wo.Site?.store ? ` · ${wo.Site.store}` : ""}`;
  const html = wrap(`
    <p>We're asking to increase the not-to-exceed on <strong>${esc(wo.work_order_number)}</strong>${wo.Site?.store ? ` at ${esc(wo.Site.store)}` : ""}${wo.external_id ? ` (your reference ${esc(wo.external_id)})` : ""} by <strong>${esc(amount)}</strong>.</p>
    ${r.client_reason ? quote(r.client_reason) : ""}
    <p style="margin-top:20px;">Please approve or decline it in the client portal. Work beyond the current NTE waits for your answer.</p>
    ${link ? button(link, "Review the request") : ""}`);
  await Promise.all(to.map((addr) => sendMail({ to: addr, subject, html })));
  return { sent: to.length };
}

/** The client answered in the portal → the work order's Team (or the shared inbox). */
export async function notifyNteClientAnswered(prisma, id) {
  const r = await prisma.workOrderNteRequests.findUnique({ where: { id } });
  if (!r?.client_response) return { sent: 0 };
  const [wo, who] = await Promise.all([
    prisma.workOrders.findUnique({
      where: { id: r.work_order_id },
      select: { id: true, work_order_number: true, Site: { select: { store: true, Client: { select: { client: true } } } } },
    }),
    r.client_responded_by_client_user_id
      ? prisma.clientUsers.findUnique({ where: { id: r.client_responded_by_client_user_id }, select: { name: true, email: true } })
      : null,
  ]);
  if (!wo) return { sent: 0 };
  const to = await teamEmails(prisma, wo.id);
  if (!to.length) return { sent: 0, skipped: "no recipients" };
  const approved = r.client_response === "approved";
  const client = wo.Site?.Client?.client ?? "The client";
  const link = base("OPS_APP_URL") ? `${base("OPS_APP_URL")}/workorders/${wo.id}` : null;
  const amount = money(num(r.client_amount));
  const next = approved
    ? r.source === "vendor"
      ? "It's added to the work order's pricing, and the vendor was emailed that it's approved."
      : "It's added to the work order's pricing."
    : r.source === "vendor"
      ? "The vendor's request is back with you: approve it anyway or deny it."
      : "The request is closed.";
  await Promise.all(
    to.map((addr) =>
      sendMail({
        to: addr,
        subject: `${client} ${approved ? "approved" : "declined"} the NTE increase on ${wo.work_order_number}`,
        ...(who?.email && { replyTo: who.email }),
        html: wrap(`
          <p><strong>${esc(who?.name ?? "The client")}</strong> at <strong>${esc(client)}</strong> <strong style="color:${approved ? "#15803d" : "#b91c1c"};">${approved ? "approved" : "declined"}</strong> the ${esc(amount)} NTE increase on ${esc(wo.work_order_number)} in the client portal.</p>
          ${!approved && r.client_deny_reason ? quote(r.client_deny_reason) : ""}
          <p style="margin-top:16px;">${next}</p>
          ${link ? button(link, "Open the work order") : ""}`),
      }),
    ),
  );
  return { sent: to.length };
}
