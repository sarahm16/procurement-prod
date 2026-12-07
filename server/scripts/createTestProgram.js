// scripts/createTestProgram.js
//
// Creates an HVAC PM program on a test client with client pricing per site,
// and nothing else. Everything after that happens in the app, the way it will
// for real: create work orders (one, or a round), assign vendors, enter the
// vendor's rates on the work order, send the work order MSA.
//
//   node scripts/createTestProgram.js --client "Acme Test Co" --dry-run
//   node scripts/createTestProgram.js --client 12 [--user 1] [--msa-template <PandaDoc template id>]
//
//   --client        the test client's id or exact name (required)
//   --user          employee id recorded as the creator (default: lowest id)
//   --msa-template  PandaDoc template for this program's work order MSAs. It
//                   needs a pricing table named "Pricing Table 1". Default:
//                   your IVX HVAC PM template from the old app.
//   --dry-run       show what it would do, change nothing
//
// What it creates:
//   program  "Test HVAC PM": HVAC units with the IVX assessment-and-PM form,
//            assessment and PM on one visit, rounds, several visits
//   lines    HVAC PM 0–4 tons, 4–10 tons, 10+ tons (per unit, HVAC trade)
//   pricing  a client rate for every line at every site, a little different
//            from site to site (0–4 from $185, 4–10 from $275, 10+ from $400)
//
// Run it again to price sites added to the client since; nothing that's
// already there is changed. Needs prisma/seeds/programs/seedPrograms.js first.
import { PrismaClient } from "@prisma/client";

const PROGRAM_NAME = "Test HVAC PM";
const FORM_NAME = "IVX HVAC Assessment and PM";
const DEFAULT_MSA_TEMPLATE = "ao9kbbnDcv3pEo5Q4EgvmM"; // the old app's IVX HVAC PM template
const LINES = [
  { label: "HVAC PM 0–4 tons", min_tons: null, max_tons: 4, base: 185, sort_order: 1 },
  { label: "HVAC PM 4–10 tons", min_tons: 4, max_tons: 10, base: 275, sort_order: 2 },
  { label: "HVAC PM 10+ tons", min_tons: 10, max_tons: null, base: 400, sort_order: 3 },
];
const STEP = 10; // site n's rate = base + (n % 5) × STEP

function args() {
  const out = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "--dry-run") out.dryRun = true;
    else if (a[i].startsWith("--")) out[a[i].slice(2)] = a[++i];
  }
  return out;
}

export async function createTestProgram(prisma, opts) {
  const say = opts.log ?? console.log;
  const dry = Boolean(opts.dryRun);

  if (!opts.client) throw new Error('Pass --client <id or "exact name">');
  const clientId = Number(opts.client);
  const client = Number.isInteger(clientId)
    ? await prisma.clients.findUnique({ where: { id: clientId }, select: { id: true, client: true } })
    : await prisma.clients.findFirst({ where: { client: String(opts.client) }, select: { id: true, client: true } });
  if (!client) throw new Error(`No client "${opts.client}"`);

  const sites = await prisma.sites.findMany({
    where: { client_id: client.id, sandbox: false },
    select: { id: true, store: true },
    orderBy: { id: "asc" },
  });
  if (!sites.length) throw new Error(`${client.client} has no (non-sandbox) sites`);

  const type = await prisma.equipmentTypes.findFirst({ where: { name: "HVAC Unit" } });
  const form = await prisma.workOrderForms.findFirst({ where: { name: FORM_NAME }, orderBy: { version: "desc" } });
  if (!type || !form) throw new Error("Run prisma/seeds/programs/seedPrograms.js first (HVAC Unit and the IVX form are missing)");

  const trades = await prisma.trades.findMany({ select: { id: true, name: true } });
  const trade = opts.trade ? trades.find((t) => t.id === Number(opts.trade)) : trades.find((t) => /hvac/i.test(t.name));
  if (!trade) throw new Error(`No HVAC trade found. Pass --trade <id>. Trades: ${trades.map((t) => `${t.id} ${t.name}`).join(", ")}`);

  const user = opts.user
    ? await prisma.employees.findUnique({ where: { id: Number(opts.user) }, select: { id: true, name: true } })
    : await prisma.employees.findFirst({ orderBy: { id: "asc" }, select: { id: true, name: true } });
  if (!user) throw new Error(opts.user ? `No employee ${opts.user}` : "No employees in the database");

  say(`Client:  ${client.client} (#${client.id}), ${sites.length} site${sites.length === 1 ? "" : "s"}`);
  say(`Trade:   ${trade.name} (#${trade.id})   Form: ${form.name} v${form.version}   Created by: ${user.name}`);

  const counts = { program: 0, lines: 0, site_rates: 0 };
  const run = async (tx) => {
    let program = await tx.workOrderPrograms.findFirst({ where: { client_id: client.id, name: PROGRAM_NAME } });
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
                "Assess every HVAC unit on site (barcode, make, model, serial, tonnage) and complete the PM checklist and photos for each one.",
              uses_equipment: true,
              equipment_type_id: type.id,
              form_id: form.id,
              equipment_mode: "assessment_pm",
              vendors_can_add: true,
              uses_rounds: true,
              multiple_visits: true,
              msa_template_id: opts["msa-template"] || DEFAULT_MSA_TEMPLATE,
              created_by: user.id,
            },
          });
    }

    const items = [];
    for (const l of LINES) {
      let item = program.id ? await tx.rateItems.findFirst({ where: { program_id: program.id, label: l.label } }) : null;
      if (!item) {
        counts.lines += 1;
        item = dry
          ? { id: 0 }
          : await tx.rateItems.create({
              data: {
                program_id: program.id,
                label: l.label,
                unit: "unit",
                quantity_source: "units",
                min_tons: l.min_tons,
                max_tons: l.max_tons,
                trade_id: trade.id,
                client_rate: null, // every site has its own
                sort_order: l.sort_order,
              },
            });
      }
      items.push({ ...l, id: item.id });
    }

    const rows = [];
    for (const it of items) {
      const have = it.id
        ? new Set((await tx.rateItemSitePrices.findMany({ where: { rate_item_id: it.id }, select: { site_id: true } })).map((p) => p.site_id))
        : new Set();
      sites.forEach((s, i) => {
        if (!have.has(s.id)) rows.push({ rate_item_id: it.id, site_id: s.id, client_rate: it.base + (i % 5) * STEP, updated_by: user.id });
      });
    }
    counts.site_rates = rows.length;
    if (!dry) for (let i = 0; i < rows.length; i += 500) await tx.rateItemSitePrices.createMany({ data: rows.slice(i, i + 500) });
    return program;
  };

  const program = dry ? await run(prisma) : await prisma.$transaction(run, { timeout: 120000 });

  say("");
  say(`${dry ? "Would add" : "Added"}: ${counts.program ? "the program, " : ""}${counts.lines} lines, ${counts.site_rates} site rates`);
  if (!dry) {
    say(`Program: ${PROGRAM_NAME} (#${program.id})`);
    say("");
    say("Next, in the app:");
    say(`  - New work order at one of ${client.client}'s sites → Program: ${PROGRAM_NAME}, or Start a round.`);
    say("  - Assign the vendor, then enter their rates on the work order's Program tab.");
    say("  - Send the work order MSA: it lists each line at the vendor's rate.");
  }
  return { program, counts };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  createTestProgram(prisma, args())
    .catch((e) => {
      console.error(e.message ?? e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
