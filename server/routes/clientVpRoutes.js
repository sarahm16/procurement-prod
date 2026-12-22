// routes/clientVpRoutes.js — Admin → Client VPs.
//
//   GET /api/client-vps
//       → { default_vp, assignments: [{ client_id, service_line_id, vp }] }
//   PUT /api/client-vps/default                      { employee_id | null, user_id }
//   PUT /api/client-vps/:clientId/:serviceLineId     { employee_id | null, user_id }
//   PUT /api/client-vps/bulk
//       { employee_id | null, lines: [{ client_id, service_line_id }], user_id }
//       → the same as GET, plus changed: how many lines actually changed
//   GET /api/client-vps/:clientId/:serviceLineId/resolved
//       → the VP an Exhibit would go out as: { vp: { …, source } | null }
//
// Every PUT returns the same shape as GET, so the screen just replaces it.
//
// Mount in your server entry, next to the other routers:
//   import clientVpRoutes from "./routes/clientVpRoutes.js";
//   app.use("/api/client-vps", clientVpRoutes(prisma));
import { Router } from "express";
import { logActivities, logActivity } from "../utils/logActivity.js";
import { loadClientVps, loadDefaultVp, resolveVp, saveDefaultVp } from "../services/clientVps.js";

const CLIENT = 3; // activity log entity type
const MAX_BULK = 2000;

class VpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export default function clientVpRoutes(prisma) {
  const router = Router();

  const fail = (res, e, what) => {
    if (e instanceof VpError) return res.status(e.status).json({ error: e.message });
    console.error(`Error ${what}:`, e);
    return res.status(500).json({ error: "Internal Server Error" });
  };
  const userIdOf = (req) => {
    const id = Number(req.body?.user_id);
    if (!Number.isInteger(id) || id <= 0) throw new VpError(400, "user_id is required");
    return id;
  };
  /** The picked employee (active), or null when clearing. */
  const employeeOf = async (raw) => {
    if (raw == null || raw === "") return null;
    const id = Number(raw);
    const e = Number.isInteger(id) ? await prisma.employees.findUnique({ where: { id }, select: { id: true, name: true, terminated: true } }) : null;
    if (!e) throw new VpError(400, "That employee doesn't exist");
    if (e.terminated) throw new VpError(400, `${e.name} is a former employee`);
    return e;
  };

  router.get("/", async (req, res) => {
    try {
      res.json(await loadClientVps(prisma));
    } catch (e) {
      fail(res, e, "loading client VPs");
    }
  });

  // Many client service lines to one VP (or back to the default, with null).
  // All or nothing; one activity entry per client naming its lines.
  router.put("/bulk", async (req, res) => {
    try {
      const userId = userIdOf(req);
      const raw = Array.isArray(req.body?.lines) ? req.body.lines : null;
      if (!raw?.length) throw new VpError(400, "Pick at least one client service line");
      if (raw.length > MAX_BULK) throw new VpError(400, `That's more than ${MAX_BULK} lines at once`);
      const wanted = new Map();
      for (const l of raw) {
        const c = Number(l?.client_id);
        const s = Number(l?.service_line_id);
        if (!Number.isInteger(c) || !Number.isInteger(s)) throw new VpError(400, "Each line needs a client_id and service_line_id");
        wanted.set(`${c}:${s}`, { client_id: c, service_line_id: s });
      }
      const employee = await employeeOf(req.body?.employee_id);
      const target = employee?.id ?? null;

      const clientIds = [...new Set([...wanted.values()].map((l) => l.client_id))];
      const rows = await prisma.clientServiceLines.findMany({
        where: { client_id: { in: clientIds } },
        select: {
          client_id: true,
          service_line_id: true,
          vp_employee_id: true,
          ServiceLine: { select: { name: true } },
        },
      });
      const found = rows.filter((r) => wanted.has(`${r.client_id}:${r.service_line_id}`));
      if (found.length !== wanted.size) throw new VpError(400, "Some of those lines aren't on that client anymore. Reload and try again.");
      const changing = found.filter((r) => (r.vp_employee_id ?? null) !== target);

      if (changing.length) {
        await prisma.$transaction(async (tx) => {
          // Group by service line so it's one update per line type, not per row.
          const byLine = new Map();
          for (const r of changing) byLine.set(r.service_line_id, [...(byLine.get(r.service_line_id) ?? []), r.client_id]);
          for (const [serviceLineId, ids] of byLine) {
            await tx.clientServiceLines.updateMany({
              where: { service_line_id: serviceLineId, client_id: { in: ids } },
              data: { vp_employee_id: target },
            });
          }
          const byClient = new Map();
          for (const r of changing) byClient.set(r.client_id, [...(byClient.get(r.client_id) ?? []), r.ServiceLine?.name ?? "a service line"]);
          const names = (xs) => (xs.length <= 1 ? xs[0] : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
          await logActivities(
            tx,
            [...byClient].map(([clientId, lines]) => ({
              entityTypeId: CLIENT,
              entityId: clientId,
              userId,
              action: employee
                ? `Assigned ${employee.name} as VP for ${names(lines)} (bulk)`
                : `Cleared the VP for ${names(lines)}; ${lines.length === 1 ? "it uses" : "they use"} the default VP now (bulk)`,
            })),
          );
        });
      }
      res.json({ ...(await loadClientVps(prisma)), changed: changing.length });
    } catch (e) {
      fail(res, e, "bulk assigning VPs");
    }
  });

  router.put("/default", async (req, res) => {
    try {
      const userId = userIdOf(req);
      const employee = await employeeOf(req.body?.employee_id);
      await saveDefaultVp(prisma, employee?.id ?? null, userId);
      res.json(await loadClientVps(prisma));
    } catch (e) {
      fail(res, e, "saving the default VP");
    }
  });

  router.get("/:clientId/:serviceLineId/resolved", async (req, res) => {
    try {
      res.json({ vp: await resolveVp(prisma, req.params.clientId, req.params.serviceLineId) });
    } catch (e) {
      fail(res, e, "resolving a VP");
    }
  });

  router.put("/:clientId/:serviceLineId", async (req, res) => {
    try {
      const userId = userIdOf(req);
      const clientId = Number(req.params.clientId);
      const serviceLineId = Number(req.params.serviceLineId);
      const line = Number.isInteger(clientId) && Number.isInteger(serviceLineId)
        ? await prisma.clientServiceLines.findFirst({
            where: { client_id: clientId, service_line_id: serviceLineId },
            select: { vp_employee_id: true, ServiceLine: { select: { name: true } }, VP: { select: { name: true } } },
          })
        : null;
      if (!line) throw new VpError(404, "This client doesn't have that service line");
      const employee = await employeeOf(req.body?.employee_id);
      if ((employee?.id ?? null) !== (line.vp_employee_id ?? null)) {
        const lineName = line.ServiceLine?.name ?? "a service line";
        await prisma.$transaction(async (tx) => {
          // updateMany: ClientServiceLines has a two-column key.
          await tx.clientServiceLines.updateMany({
            where: { client_id: clientId, service_line_id: serviceLineId },
            data: { vp_employee_id: employee?.id ?? null },
          });
          await logActivity(tx, {
            entityTypeId: CLIENT,
            entityId: clientId,
            userId,
            action: employee
              ? `Assigned ${employee.name} as VP for ${lineName}${line.VP?.name ? ` (was ${line.VP.name})` : ""}`
              : `Removed ${line.VP?.name ?? "the VP"} as VP for ${lineName}; it uses the default VP now`,
          });
        });
      }
      res.json(await loadClientVps(prisma));
    } catch (e) {
      fail(res, e, "saving a client VP");
    }
  });

  return router;
}

export { loadDefaultVp };
