import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library";
const UNIQUE = { rateItems: ["program_id", "label"], workOrderPrograms: ["client_id", "name"], programRounds: ["client_id", "name"], workOrders: ["work_order_number"], equipment: ["site_id", "barcode"], programWorkOrders: ["work_order_id"] };
const DEFAULTS = { equipmentRecords: { status: "open", answers: "{}" }, workOrders: { phase: "ops" }, equipment: { status: "active" }, workOrderPrograms: { active: true }, rateItems: { active: true } };
// A small in-memory stand-in for the Prisma calls the program routes make.
const R = (model, local, foreign = "id", many = false) => ({ model, local, foreign, many });
const RELATIONS = {
  programWorkOrders: {
    Program: R("workOrderPrograms", "program_id"),
    Round: R("programRounds", "round_id"),
    WorkOrder: R("workOrders", "work_order_id"),
    EquipmentRecords: R("equipmentRecords", "id", "program_work_order_id", true),
    Entries: R("workEntries", "id", "program_work_order_id", true),
  },
  workEntries: { EnteredBy: R("employees", "entered_by"), RateItem: R("rateItems", "rate_item_id") },
  equipmentRecords: { Equipment: R("equipment", "equipment_id"), Photos: R("equipmentRecordPhotos", "id", "record_id", true) },
  workOrders: { Children: R("workOrders", "id", "parent_work_order_id", true), Vendor: R("vendors", "vendor_id"), Status: R("workOrderStatuses", "status_id"), Site: R("sites", "site_id") },
  programRounds: { WorkOrders: R("programWorkOrders", "id", "round_id", true), CreatedBy: R("employees", "created_by") },
  workOrderPrograms: {
    Client: R("clients", "client_id"),
    EquipmentType: R("equipmentTypes", "equipment_type_id"),
    Form: R("workOrderForms", "form_id"),
    CreatedBy: R("employees", "created_by"),
    RateItems: R("rateItems", "id", "program_id", true),
    WorkOrders: R("programWorkOrders", "id", "program_id", true),
  },
  rateItems: { Trade: R("trades", "trade_id"), Program: R("workOrderPrograms", "program_id") },
  rateItemSitePrices: { RateItem: R("rateItems", "rate_item_id"), Site: R("sites", "site_id") },
  rateItemVendorPrices: { RateItem: R("rateItems", "rate_item_id"), Vendor: R("vendors", "vendor_id"), Site: R("sites", "site_id") },
  activityLog: { Employee: R("employees", "changed_by") },
};
const MODELS = ["workOrders", "workOrderStatuses", "programRounds", "equipment", "equipmentRecordPhotos", "roleAssignments", "workOrderPrograms", "rateItems", "rateItemSitePrices", "rateItemVendorPrices", "sites", "clients", "vendors", "trades", "equipmentTypes", "workOrderForms", "equipmentRecords", "workEntries", "workOrderServices", "activityLog", "employees", "programWorkOrders"];

export function makeFake(seed = {}) {
  const db = Object.fromEntries(MODELS.map((m) => [m, (seed[m] ?? []).map((r) => ({ ...r }))]));
  const ids = Object.fromEntries(MODELS.map((m) => [m, Math.max(0, ...db[m].map((r) => r.id ?? 0))]));
  const rel = (model, key) => RELATIONS[model]?.[key];
  const related = (model, row, key) => {
    const r = rel(model, key);
    const rows = db[r.model].filter((x) => x[r.foreign] === row[r.local]);
    return r.many ? rows : rows[0] ?? null;
  };
  const val = (v) => (v != null && typeof v === "object" && "toNumber" in v ? v.toNumber() : v);
  const cmp = (a, cond) => {
    if (cond === null) return a == null;
    if (typeof cond !== "object" || cond instanceof Date) return val(a) === cond;
    if ("in" in cond && !cond.in.includes(a)) return false;
    if ("not" in cond && (cond.not === null ? a == null : a === cond.not)) return false;
    if ("equals" in cond && a !== cond.equals) return false;
    return true;
  };
  const match = (model, row, where = {}) =>
    Object.entries(where).every(([k, c]) => {
      if (k === "OR") return c.some((w) => match(model, row, w));
      if (k.includes("_") && c && typeof c === "object" && !Array.isArray(c) && !(c instanceof Date) && Object.keys(c).every((x) => k.split("_").join("|").includes(x.split("_")[0]))) {
        if (k === "site_id_barcode") return match(model, row, c);
      }
      if (k === "AND") return c.every((w) => match(model, row, w));
      const r = rel(model, k);
      if (r) {
        const x = related(model, row, k);
        if (r.many) return c.some ? x.some((y) => match(r.model, y, c.some)) : true;
        if (c?.is === null) return x == null;
        return x != null && match(r.model, x, c);
      }
      return cmp(row[k], c);
    });
  const shape = (model, row, { include, select } = {}) => {
    if (!row) return row;
    let out;
    if (select) {
      out = {};
      for (const [k, v] of Object.entries(select)) {
        if (!v) continue;
        if (k === "_count") out._count = count(model, row, v.select);
        else if (rel(model, k)) out[k] = sub(model, row, k, v);
        else out[k] = row[k];
      }
    } else {
      out = { ...row };
      for (const [k, v] of Object.entries(include ?? {})) {
        if (!v) continue;
        if (k === "_count") out._count = count(model, row, v.select);
        else out[k] = sub(model, row, k, v);
      }
    }
    return out;
  };
  const count = (model, row, sel) => Object.fromEntries(Object.keys(sel).map((k) => [k, related(model, row, k).length]));
  const sub = (model, row, k, v) => {
    const r = rel(model, k);
    const opts = v === true ? {} : v;
    if (r.many) return findMany(r.model, { ...opts, where: { ...(opts.where ?? {}), [r.foreign]: row[r.local] } });
    return shape(r.model, related(model, row, k), opts);
  };
  const order = (rows, orderBy) => {
    const list = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
    return rows.sort((a, b) => {
      for (const o of list) {
        const [k, dir] = Object.entries(o)[0];
        const x = val(a[k]);
        const y = val(b[k]);
        if (x === y) continue;
        const c = x == null ? -1 : y == null ? 1 : x < y ? -1 : 1;
        return dir === "desc" ? -c : c;
      }
      return 0;
    });
  };
  function findMany(model, args = {}) {
    let rows = order(db[model].filter((r) => match(model, r, args.where)), args.orderBy);
    if (args.distinct) {
      const seen = new Set();
      rows = rows.filter((r) => {
        const k = args.distinct.map((d) => r[d]).join("|");
        return seen.has(k) ? false : seen.add(k);
      });
    }
    return rows.map((r) => shape(model, r, args));
  }
  const api = {};
  for (const m of MODELS) {
    api[m] = {
      findMany: async (a) => findMany(m, a),
      findFirst: async (a = {}) => findMany(m, a)[0] ?? null,
      findUnique: async (a) => findMany(m, a)[0] ?? null,
      count: async (a = {}) => db[m].filter((r) => match(m, r, a.where)).length,
      create: async ({ data, include, select }) => {
        const u = UNIQUE[m];
        if (u && db[m].some((r) => u.every((k) => r[k] === data[k]))) throw new PrismaClientKnownRequestError("dup", { code: "P2002" });
        const row = { id: ++ids[m], created_at: new Date(), ...(DEFAULTS[m] ?? {}), ...data };
        if (m === "activityLog") row.changed_at = new Date();
        db[m].push(row);
        return shape(m, row, { include, select });
      },
      createMany: async ({ data }) => {
        for (const d of data) db[m].push({ id: ++ids[m], created_at: new Date(), ...(DEFAULTS[m] ?? {}), ...(m === "activityLog" && { changed_at: new Date() }), ...d });
        return { count: data.length };
      },
      update: async ({ where, data, include }) => {
        const row = db[m].find((r) => match(m, r, where));
        if (!row) throw new Error(`${m}.update: not found`);
        Object.assign(row, data);
        return shape(m, row, { include });
      },
      delete: async ({ where }) => {
        const i = db[m].findIndex((r) => match(m, r, where));
        return db[m].splice(i, 1)[0];
      },
      deleteMany: async ({ where }) => {
        const before = db[m].length;
        db[m] = db[m].filter((r) => !match(m, r, where));
        return { count: before - db[m].length };
      },
      upsert: async () => {
        throw new Error("upsert not used");
      },
      groupBy: async ({ by, where }) => {
        const groups = new Map();
        for (const r of db[m].filter((x) => match(m, x, where))) {
          const k = by.map((b) => r[b]).join("|");
          const g = groups.get(k) ?? { ...Object.fromEntries(by.map((b) => [b, r[b]])), _count: { _all: 0 } };
          g._count._all += 1;
          groups.set(k, g);
        }
        return [...groups.values()];
      },
    };
  }
  api.$transaction = async (fn) => fn(api);
  api._db = db;
  return api;
}
