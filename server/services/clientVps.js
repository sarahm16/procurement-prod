// services/clientVps.js
//
// Which VP (an employee) is responsible for a client's service line. The
// Exhibit sends use this as PandaDoc's "Sender" role.
//
//   ClientServiceLines.vp_employee_id   the VP for that client + service line
//   AppSettings "default_vp_employee_id" used when a line has no VP of its own
//
// A terminated employee never counts: a line pointing at one falls back to
// the default, the same as an empty line.

export const DEFAULT_VP_KEY = "default_vp_employee_id";
const EMPLOYEE = { id: true, name: true, email: true, terminated: true };
const view = (e) => (e ? { id: e.id, name: e.name, email: e.email, terminated: Boolean(e.terminated) } : null);

/** The default VP's employee row, or null. */
export async function loadDefaultVp(db) {
  const row = await db.appSettings.findFirst({ where: { key: DEFAULT_VP_KEY } });
  const id = Number(row?.value);
  if (!Number.isInteger(id) || id <= 0) return null;
  return view(await db.employees.findUnique({ where: { id }, select: EMPLOYEE }));
}

/** Set (or clear, with null) the default VP. */
export async function saveDefaultVp(db, employeeId, userId) {
  const value = employeeId == null ? null : String(employeeId);
  const existing = await db.appSettings.findFirst({ where: { key: DEFAULT_VP_KEY } });
  if (existing) {
    await db.appSettings.update({ where: { key: DEFAULT_VP_KEY }, data: { value, updated_by: userId, updated_at: new Date() } });
  } else {
    await db.appSettings.create({ data: { key: DEFAULT_VP_KEY, value, updated_by: userId } });
  }
}

/**
 * The VP to send as for a client's service line:
 *   { id, name, email, source: "service_line" | "default" }, or null when
 *   neither the line nor the default has an active VP.
 */
export async function resolveVp(db, clientId, serviceLineId) {
  if (clientId && serviceLineId) {
    const line = await db.clientServiceLines.findFirst({
      where: { client_id: Number(clientId), service_line_id: Number(serviceLineId) },
      select: { VP: { select: EMPLOYEE } },
    });
    if (line?.VP && !line.VP.terminated) return { ...view(line.VP), source: "service_line" };
  }
  const fallback = await loadDefaultVp(db);
  return fallback && !fallback.terminated ? { ...fallback, source: "default" } : null;
}

/** Every client service line's VP, for the admin screen. */
export async function loadClientVps(db) {
  const [lines, defaultVp] = await Promise.all([
    db.clientServiceLines.findMany({
      where: { vp_employee_id: { not: null } },
      select: { client_id: true, service_line_id: true, VP: { select: EMPLOYEE } },
    }),
    loadDefaultVp(db),
  ]);
  return {
    default_vp: defaultVp,
    assignments: lines.map((l) => ({ client_id: l.client_id, service_line_id: l.service_line_id, vp: view(l.VP) })),
  };
}
