// services/clientPortal/clientStatus.js — the status a CLIENT sees.
//
// Clients never see our internal statuses ("Sourcing", "Fin Open"…). Each
// ops status maps to one client status here, on the server, so every client
// portal page and email says the same thing and nothing internal leaks out.
//
//   New               we have it, haven't taken it on yet
//   Accepted          we're finding / have found a vendor (Sourcing, Sourced)
//   Scheduled · In Progress · Completed · Reopened · Cancelled
//   Requires proposal · Waiting approval · Proposal Approved · Proposal Denied
//
// Anything in the finance phase (Fin Open, Invoiced, Client Paid, Closed…)
// is Completed to the client: the work is done; billing is our business.
//
// A new ops status that isn't listed shows as FALLBACK and logs a warning
// once, so a missing mapping is noticed without breaking the portal.

export const CLIENT_STATUSES = {
  New: { color: "info", opsStatuses: ["New"] },
  Accepted: { color: "success", opsStatuses: ["Sourcing", "Sourced"] },
  Scheduled: { color: "warning", opsStatuses: ["Scheduled"] },
  "In Progress": { color: "warning", opsStatuses: ["In Progress"] },
  Completed: { color: "success", opsStatuses: ["Completed"] },
  Reopened: { color: "error", opsStatuses: ["Reopened"] },
  Cancelled: { color: "error", opsStatuses: ["Cancelled"] },
  "Requires proposal": { color: "info", opsStatuses: ["Requires proposal"] },
  "Waiting approval": { color: "warning", opsStatuses: ["Waiting approval"] },
  "Proposal Approved": { color: "success", opsStatuses: ["Proposal Approved"] },
  "Proposal Denied": { color: "error", opsStatuses: ["Proposal Denied"] },
};

export const FALLBACK = "Accepted";

// ops status name (lowercased) → client status
const BY_OPS = new Map(
  Object.entries(CLIENT_STATUSES).flatMap(([client, s]) => s.opsStatuses.map((ops) => [ops.toLowerCase(), client])),
);
const warned = new Set();

/**
 * The client's view of a work order's status:
 *   { label: "Accepted", color: "success" }
 * Needs the work order's `phase` and its status name (Status.name, or pass
 * the name as `status`).
 */
export function clientStatusOf(wo) {
  if (wo?.phase === "finance") return view("Completed");
  const name = String(wo?.Status?.name ?? wo?.status ?? "").trim();
  const client = BY_OPS.get(name.toLowerCase());
  if (client) return view(client);
  if (name && !warned.has(name)) {
    warned.add(name);
    console.warn(`clientStatus: ops status "${name}" has no client status; showing "${FALLBACK}". Add it to CLIENT_STATUSES.`);
  }
  return view(FALLBACK);
}

const view = (label) => ({ label, color: CLIENT_STATUSES[label].color });

/** Ops status names behind a client status, for filtering a list query. */
export function opsStatusesFor(clientLabel) {
  return CLIENT_STATUSES[clientLabel]?.opsStatuses ?? [];
}

/** The client statuses in display order, for a filter menu. */
export const clientStatusOptions = () => Object.entries(CLIENT_STATUSES).map(([label, s]) => ({ label, color: s.color }));
