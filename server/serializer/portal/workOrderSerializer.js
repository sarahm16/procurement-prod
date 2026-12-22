// serializer/portal/workOrderSerializer.js
//
// What a vendor sees of a work order. Written from scratch rather than
// trimmed from the ops serializer: a field only reaches vendors when it's
// added here on purpose, so a new ops field can never leak by accident.
//
// Never here: client prices, margin, upsell flags, the client's ticket id
// (external_id) or software, who created it, internal notes, other vendors.

/** The select to pair with this serializer, so queries only load safe fields. */
export const PORTAL_WORK_ORDER_SELECT = {
  id: true,
  work_order_number: true,
  type: true,
  priority: true,
  start_date: true,
  due_date: true,
  scope_of_work: true,
  portal_released_at: true,
  phase: true,
  Status: { select: { name: true, color: true } },
  // Program work orders (PM, assessments…): the program's name and how many
  // units are on the work order, and how many are done.
  Program: {
    select: {
      id: true,
      program_id: true,
      Program: { select: { name: true, EquipmentType: { select: { name: true } } } },
      EquipmentRecords: { select: { status: true } },
    },
  },
  Site: {
    select: {
      store: true,
      mailing_address: true,
      mailing_address2: true,
      mailing_city: true,
      mailing_state: true,
      mailing_zipcode: true,
      lat: true,
      lng: true,
      Client: { select: { client: true } },
    },
  },
  Services: {
    select: {
      id: true,
      vendor_price: true,
      description: true,
      Service: { select: { name: true } },
    },
  },
};

const num = (d) => (d == null ? null : Number(d));

/**
 * The status a vendor sees. Our statuses are for our team; vendors get four,
 * like the old portal:
 *   Upcoming     released, not started (New, Scheduled, Reopened…)
 *   In Progress  they've checked in
 *   Completed    they've checked out, and everything after (finance)
 *   Cancelled
 */
export const PORTAL_STATUSES = ["Upcoming", "In Progress", "Completed", "Cancelled"];
export function portalStatus(wo) {
  if (wo.phase === "finance") return "Completed";
  const name = wo.Status?.name;
  if (name === "Cancelled") return "Cancelled";
  if (name === "Completed") return "Completed";
  if (name === "In Progress") return "In Progress";
  return "Upcoming";
}
const trim = (s) => (typeof s === "string" ? s.trim() || null : s ?? null);

export function serializePortalWorkOrder(wo) {
  const site = wo.Site ?? {};
  const services = (wo.Services ?? []).map((s) => {
    // An approved NTE increase is its own line ("NTE increase #12").
    const increase = /^NTE increase\b/.test(s.description ?? "");
    return {
      id: s.id,
      name: increase ? "Approved increase" : s.Service?.name ?? null,
      price: num(s.vendor_price), // what WE pay THEM
      increase,
    };
  });
  const priced = services.filter((s) => s.price != null);

  return {
    id: wo.id,
    work_order_number: wo.work_order_number,
    type: wo.type,
    priority: wo.priority,
    status: portalStatus(wo),
    // Shown as a banner: we sent it back after they finished.
    reopened: wo.phase !== "finance" && wo.Status?.name === "Reopened",
    start_date: wo.start_date,
    due_date: wo.due_date,
    scope_of_work: wo.scope_of_work,
    released_at: wo.portal_released_at,
    site: {
      name: trim(site.store),
      client: trim(site.Client?.client),
      address: trim(site.mailing_address),
      address2: trim(site.mailing_address2),
      city: trim(site.mailing_city),
      state: trim(site.mailing_state),
      zipcode: trim(site.mailing_zipcode),
      lat: num(site.lat),
      lng: num(site.lng),
    },
    services,
    // "HVAC PM" for a program work order, otherwise the services' names.
    service:
      wo.Program?.Program?.name ??
      ([...new Set(services.filter((s) => !s.increase).map((s) => s.name).filter(Boolean))].join(", ") || null),
    program: wo.Program
      ? {
          name: wo.Program.Program?.name ?? null,
          equipment_type: wo.Program.Program?.EquipmentType?.name ?? null,
          units: (wo.Program.EquipmentRecords ?? []).filter((r) => r.status !== "removed").length,
          units_done: (wo.Program.EquipmentRecords ?? []).filter((r) => r.status === "complete").length,
        }
      : null,
    // Null until every service has a price, so a partial total never shows.
    total: priced.length && priced.length === services.length
      ? priced.reduce((t, s) => t + s.price, 0)
      : null,
  };
}
