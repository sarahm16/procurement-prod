// services/clientPortal/clientWorkOrderView.js — what a client sees of a
// work order. Everything the client portal returns about a work order goes
// through here, so what's hidden stays hidden in one place:
//
//   shown   number, client status, priority, dates, their reference, scope,
//           site, who at the client submitted it, THEIR prices, the vendor's
//           before/after photos, files the client attached
//   hidden  our internal status, the vendor (name, price, margin), our notes,
//           team, activity, vendor messages, our own attachments, and any
//           NTE increase we approved for the vendor without billing them
//
// A parent work order is the client-facing job; its child work orders are how
// we split it among vendors, so clients only see parents (and standalone
// work orders). Photos from the children show on the parent.
import { clientStatusOf } from "./clientStatus.js";

export const PHOTO_CATEGORIES = { vendor_before: "before", vendor_after: "after" };

const num = (v) => (v == null || v === "" ? null : Number(v));
const text = (v) => (typeof v === "string" ? v.trim() || null : v ?? null);
const isIncrease = (s) => /^NTE increase\b/.test(s.description ?? "");

/** Where a client may look: their (allowed) sites, parents and standalone only. */
export const clientWorkOrderWhere = (req) => ({
  parent_work_order_id: null,
  Site: { client_id: req.clientId, ...(req.siteIds && { id: { in: req.siteIds } }) },
});

const SITE = {
  select: {
    id: true,
    store: true,
    mailing_address: true,
    mailing_address2: true,
    mailing_city: true,
    mailing_state: true,
    mailing_zipcode: true,
  },
};
const SERVICES = { select: { id: true, client_price: true, description: true, Service: { select: { name: true } } } };

export const CLIENT_LIST_SELECT = {
  id: true,
  work_order_number: true,
  type: true,
  priority: true,
  phase: true,
  created_at: true,
  due_date: true,
  external_id: true,
  Status: { select: { name: true } },
  Site: SITE,
  Services: SERVICES,
  Program: { select: { Program: { select: { name: true } } } },
  SubmittedByClientUser: { select: { name: true } },
  // NTE increases waiting on the client's answer
  NteRequests: { where: { status: "with_client" }, select: { id: true } },
};

export const CLIENT_DETAIL_SELECT = {
  ...CLIENT_LIST_SELECT,
  start_date: true,
  scope_of_work: true,
  Site: {
    select: {
      ...SITE.select,
      Contacts: { select: { id: true, name: true, email: true, phone: true, contact_role_id: true }, orderBy: { id: "asc" } },
    },
  },
  Children: { select: { id: true } },
};

const PRIMARY_CONTACT_ROLE = 1;
/** The site's primary contact, else its first one. */
const siteContact = (site) => {
  const list = site?.Contacts ?? [];
  const c = list.find((x) => x.contact_role_id === PRIMARY_CONTACT_ROLE) ?? list[0];
  return c ? { name: text(c.name), email: text(c.email), phone: text(c.phone) } : null;
};

/**
 * Whether the client can reopen it from the portal: only a finished job
 * that's still with ops. Once it's in finance they message us instead.
 */
export function reopenState(wo) {
  const completed = wo.Status?.name === "Completed";
  if (wo.phase === "finance") {
    return { can_reopen: false, reopen_note: "This job is closed out with our accounting team. If something isn't right, send us a note and we'll take care of it." };
  }
  return { can_reopen: completed, reopen_note: null };
}

const siteView = (s = {}) => ({
  id: s.id ?? null,
  name: text(s.store),
  address: text(s.mailing_address),
  address2: text(s.mailing_address2),
  city: text(s.mailing_city),
  state: text(s.mailing_state),
  zipcode: text(s.mailing_zipcode),
});

/** "HVAC PM" for a program; otherwise the services' names, without increases. */
function serviceLabel(wo) {
  const program = wo.Program?.Program?.name;
  if (program) return program;
  const names = [...new Set((wo.Services ?? []).filter((s) => !isIncrease(s)).map((s) => s.Service?.name).filter(Boolean))];
  return names.join(", ") || null;
}

export function serializeClientListItem(wo) {
  return {
    id: wo.id,
    work_order_number: wo.work_order_number,
    status: clientStatusOf(wo),
    priority: text(wo.priority),
    type: text(wo.type),
    service: serviceLabel(wo),
    site: siteView(wo.Site),
    created_at: wo.created_at,
    due_date: wo.due_date,
    external_id: text(wo.external_id),
    submitted_by: wo.SubmittedByClientUser?.name ?? null,
    approvals_waiting: (wo.NteRequests ?? []).length,
  };
}

/**
 * The client's price lines. An increase we approved for the vendor only (no
 * client price) is ours to absorb, so it never shows. Any other line without
 * a price yet shows as pending, and the total waits until every line has one.
 */
export function clientPricing(wo) {
  const lines = (wo.Services ?? [])
    .filter((s) => !(isIncrease(s) && s.client_price == null))
    .map((s) => ({
      id: s.id,
      name: isIncrease(s) ? "Approved increase" : s.Service?.name ?? "Service",
      price: num(s.client_price),
      increase: isIncrease(s),
    }));
  const priced = lines.filter((l) => l.price != null);
  return {
    lines,
    total: lines.length && priced.length === lines.length ? Math.round(priced.reduce((t, l) => t + l.price, 0) * 100) / 100 : null,
  };
}

/**
 * The detail page. `files` = the work order's (and its children's)
 * attachments, with uploaded_by_client_user_id.
 */
export function serializeClientWorkOrder(wo, files = []) {
  const photo = (a) => ({ id: a.id, url: a.blob_url, file_name: a.file_name, created_at: a.created_at });
  const program = wo.Program?.Program?.name ?? null;
  return {
    ...serializeClientListItem(wo),
    site: { ...siteView(wo.Site), contact: siteContact(wo.Site) },
    created_by: wo.SubmittedByClientUser?.name ?? "NFC",
    ...reopenState(wo),
    start_date: wo.start_date,
    scope_of_work: text(wo.scope_of_work),
    program,
    pricing: clientPricing(wo),
    photos: {
      before: files.filter((a) => PHOTO_CATEGORIES[a.category] === "before").map(photo),
      after: files.filter((a) => PHOTO_CATEGORIES[a.category] === "after").map(photo),
    },
    // Files someone at the client attached, when submitting it or after.
    attachments: files
      .filter((a) => a.uploaded_by_client_user_id != null)
      .map((a) => ({ id: a.id, url: a.blob_url, file_name: a.file_name, content_type: a.content_type, created_at: a.created_at })),
  };
}
