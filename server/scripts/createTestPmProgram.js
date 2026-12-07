// scripts/createTestPmProgram.js
//
// Sets up an HVAC PM program on a TEST client so the Program tab, rounds and
// Move to Finance can be tried end to end:
//
//   - program "Test HVAC PM": equipment (HVAC Unit + the IVX form),
//     assessment and PM on one visit, rounds, several visits
//   - three lines: HVAC PM 0–4 tons, 4–10 tons, 10+ tons
//   - client rates that vary a little by site (10+ uses one default)
//   - one vendor: a rate at every site, plus a higher 0–4 rate at the first site
//   - 3–6 test units at every site (barcodes TEST-<site>-<n>), mixed tonnage
//
//   node scripts/createTestPmProgram.js --client 12 [--vendor 8] [--user 1] [--dry-run]
//   node scripts/createTestPmProgram.js --client "Acme Test Co"
//
//   --client   the test client's id or exact name (required)
//   --vendor   vendor id to price; defaults to the lowest-id vendor
//   --user     employee id recorded as the creator; defaults to the lowest-id employee
//   --dry-run  print what it would do, change nothing
//
// Safe to run again: anything already there (program, lines, rates, units) is
// left as it is and only the missing pieces are added.
// Needs prisma/seeds/programs/seedPrograms.js to have run (equipment types and forms).
import { PrismaClient } from "@prisma/client";

const PROGRAM_NAME = "Test HVAC PM";
const FORM_NAME = "IVX HVAC Assessment and PM";
const LINES = [
  {
    label: "HVAC PM 0–4 tons",
    min_tons: null,
    max_tons: 4,
    base: 200,
    vendor: 110,
    sort_order: 1,
  },
  {
    label: "HVAC PM 4–10 tons",
    min_tons: 4,
    max_tons: 10,
    base: 300,
    vendor: 160,
    sort_order: 2,
  },
  // One default for every site, so the "default" path gets used too.
  {
    label: "HVAC PM 10+ tons",
    min_tons: 10,
    max_tons: null,
    base: null,
    default_rate: 450,
    vendor: 240,
    sort_order: 3,
  },
];
const TONNAGES = [2.5, 3, 4, 5, 7.5, 10, 12.5];
const MAKES = [
  ["Carrier", "48TC"],
  ["Trane", "YSC"],
  ["Lennox", "LGH"],
  ["York", "ZF"],
];
const LOCATIONS = [
  "Roof, north side",
  "Roof, south side",
  "Mechanical room",
  "Ground pad, rear",
];

function args() {
  const out = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "--dry-run") out.dryRun = true;
    else if (a[i].startsWith("--")) out[a[i].slice(2)] = a[++i];
  }
  return out;
}

export async function createTestPmProgram(prisma, opts) {
  const say = opts.log ?? console.log;
  const dry = Boolean(opts.dryRun);

  // ── Look everything up ──
  if (!opts.client) throw new Error('Pass --client <id or "exact name">');
  const clientId = Number(opts.client);
  const client = Number.isInteger(clientId)
    ? await prisma.clients.findUnique({
        where: { id: clientId },
        select: { id: true, client: true },
      })
    : await prisma.clients.findFirst({
        where: { client: String(opts.client) },
        select: { id: true, client: true },
      });
  if (!client) throw new Error(`No client "${opts.client}"`);

  const sites = await prisma.sites.findMany({
    where: { client_id: client.id, sandbox: false },
    select: { id: true, store: true },
    orderBy: { id: "asc" },
  });
  if (!sites.length)
    throw new Error(`${client.client} has no (non-sandbox) sites`);

  const type = await prisma.equipmentTypes.findFirst({
    where: { name: "HVAC Unit" },
  });
  const form = await prisma.workOrderForms.findFirst({
    where: { name: FORM_NAME },
    orderBy: { version: "desc" },
  });
  if (!type || !form)
    throw new Error(
      "Run prisma/seeds/programs/seedPrograms.js first (HVAC Unit and the IVX form are missing)",
    );

  const trades = await prisma.trades.findMany({
    select: { id: true, name: true },
  });
  const trade = opts.trade
    ? trades.find((t) => t.id === Number(opts.trade))
    : trades.find((t) => /hvac/i.test(t.name));
  if (!trade)
    throw new Error(
      `No HVAC trade found. Pass --trade <id>. Trades: ${trades.map((t) => `${t.id} ${t.name}`).join(", ")}`,
    );

  const vendor = opts.vendor
    ? await prisma.vendors.findUnique({
        where: { id: Number(opts.vendor) },
        select: { id: true, company: true },
      })
    : await prisma.vendors.findFirst({
        orderBy: { id: "asc" },
        select: { id: true, company: true },
      });
  if (!vendor)
    throw new Error(
      opts.vendor ? `No vendor ${opts.vendor}` : "No vendors in the database",
    );

  const user = opts.user
    ? await prisma.employees.findUnique({
        where: { id: Number(opts.user) },
        select: { id: true, name: true },
      })
    : await prisma.employees.findFirst({
        orderBy: { id: "asc" },
        select: { id: true, name: true },
      });
  if (!user)
    throw new Error(
      opts.user ? `No employee ${opts.user}` : "No employees in the database",
    );

  say(
    `Client:  ${client.client} (#${client.id}), ${sites.length} site${sites.length === 1 ? "" : "s"}`,
  );
  say(`Vendor:  ${vendor.company} (#${vendor.id})`);
  say(
    `Trade:   ${trade.name} (#${trade.id})   Form: ${form.name} v${form.version}   Created by: ${user.name}`,
  );

  const counts = {
    program: 0,
    lines: 0,
    site_rates: 0,
    vendor_rates: 0,
    units: 0,
  };

  const run = async (tx) => {
    // ── Program ──
    let program = await tx.workOrderPrograms.findFirst({
      where: { client_id: client.id, name: PROGRAM_NAME },
    });
    if (!program) {
      counts.program = 1;
      program = dry
        ? { id: 0 }
        : await tx.workOrderPrograms.create({
            data: {
              client_id: client.id,
              name: PROGRAM_NAME,
              category: "pm",
              scope_of_work:
                "Test program. Assess every HVAC unit on site (barcode, make, model, serial, tonnage) and complete the PM checklist and photos for each one.",
              uses_equipment: true,
              equipment_type_id: type.id,
              form_id: form.id,
              equipment_mode: "assessment_pm",
              vendors_can_add: true,
              uses_rounds: true,
              multiple_visits: true,
              created_by: user.id,
            },
          });
    }

    // ── Lines ──
    const items = [];
    for (const l of LINES) {
      let item = program.id
        ? await tx.rateItems.findFirst({
            where: { program_id: program.id, label: l.label },
          })
        : null;
      if (!item) {
        counts.lines += 1;
        item = dry
          ? { id: 0, label: l.label }
          : await tx.rateItems.create({
              data: {
                program_id: program.id,
                label: l.label,
                unit: "unit",
                quantity_source: "units",
                min_tons: l.min_tons,
                max_tons: l.max_tons,
                trade_id: trade.id,
                client_rate: l.default_rate ?? null,
                sort_order: l.sort_order,
              },
            });
      }
      items.push({ ...l, id: item.id });
    }

    // ── Client rates per site: base + $5 steps, so sites differ a little ──
    const sitePrices = [];
    for (const it of items.filter((i) => i.base != null)) {
      const have = it.id
        ? new Set(
            (
              await tx.rateItemSitePrices.findMany({
                where: { rate_item_id: it.id },
                select: { site_id: true },
              })
            ).map((p) => p.site_id),
          )
        : new Set();
      sites.forEach((s, i) => {
        if (!have.has(s.id))
          sitePrices.push({
            rate_item_id: it.id,
            site_id: s.id,
            client_rate: it.base + (i % 5) * 5,
            updated_by: user.id,
          });
      });
    }
    counts.site_rates = sitePrices.length;
    if (!dry)
      for (let i = 0; i < sitePrices.length; i += 500)
        await tx.rateItemSitePrices.createMany({
          data: sitePrices.slice(i, i + 500),
        });

    // ── Vendor: everywhere rate per line, plus a site override at the first site ──
    const vendorPrices = [];
    for (const it of items) {
      const have = it.id
        ? await tx.rateItemVendorPrices.findMany({
            where: { rate_item_id: it.id, vendor_id: vendor.id },
            select: { site_id: true },
          })
        : [];
      if (!have.some((p) => p.site_id == null))
        vendorPrices.push({
          rate_item_id: it.id,
          vendor_id: vendor.id,
          site_id: null,
          vendor_rate: it.vendor,
          updated_by: user.id,
        });
      if (it.sort_order === 1 && !have.some((p) => p.site_id === sites[0].id)) {
        vendorPrices.push({
          rate_item_id: it.id,
          vendor_id: vendor.id,
          site_id: sites[0].id,
          vendor_rate: it.vendor + 15,
          updated_by: user.id,
        });
      }
    }
    counts.vendor_rates = vendorPrices.length;
    if (!dry && vendorPrices.length)
      await tx.rateItemVendorPrices.createMany({ data: vendorPrices });

    // ── Test units: 3–6 per site, mixed sizes ──
    const existing = new Set(
      (
        await tx.equipment.findMany({
          where: { site_id: { in: sites.map((s) => s.id) } },
          select: { site_id: true, barcode: true },
        })
      ).map((e) => `${e.site_id}|${e.barcode}`),
    );
    const units = [];
    sites.forEach((s, si) => {
      const n = 3 + (si % 4);
      for (let k = 1; k <= n; k++) {
        const barcode = `TEST-${s.id}-${k}`;
        if (existing.has(`${s.id}|${barcode}`)) continue;
        const [make, model] = MAKES[(si + k) % MAKES.length];
        units.push({
          site_id: s.id,
          equipment_type_id: type.id,
          barcode,
          make,
          model,
          serial_number: `SN${s.id}${String(k).padStart(3, "0")}`,
          tonnage: TONNAGES[(si * 2 + k) % TONNAGES.length],
          location: LOCATIONS[k % LOCATIONS.length],
          created_by: user.id,
        });
      }
    });
    counts.units = units.length;
    if (!dry)
      for (let i = 0; i < units.length; i += 500)
        await tx.equipment.createMany({ data: units.slice(i, i + 500) });

    return program;
  };

  const program = dry
    ? await run(prisma)
    : await prisma.$transaction(run, { timeout: 120000 });

  say("");
  say(
    `${dry ? "Would add" : "Added"}: ${counts.program ? "the program, " : ""}${counts.lines} lines, ${counts.site_rates} site rates, ${counts.vendor_rates} vendor rates, ${counts.units} units`,
  );
  if (!dry) {
    say(`Program: ${PROGRAM_NAME} (#${program.id})`);
    say("");
    say("Try it:");
    say(
      `  1. Work orders → Start a round → ${client.client} → ${PROGRAM_NAME}.`,
    );
    say(
      `     ${vendor.company} gets every work order; each lists its site's TEST-… units.`,
    );
    say(
      "  2. On a work order's Program tab, mark units done and watch the lines and totals.",
    );
    say(
      `  3. At ${sites[0].store || `site #${sites[0].id}`}, the vendor is paid $${LINES[0].vendor + 15} per 0–4 ton unit instead of $${LINES[0].vendor}.`,
    );
    say(
      "  4. Set the status to Completed and Move to Finance: it's blocked until every unit is done or removed.",
    );
  }
  return { program, counts };
}

// Run from the command line (not when imported by a test).
if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  createTestPmProgram(prisma, args())
    .catch((e) => {
      console.error(e.message ?? e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
