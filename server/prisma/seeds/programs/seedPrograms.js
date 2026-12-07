// prisma/seeds/programs/seedPrograms.js
//
// Equipment types and the forms converted from the old app's templates.
// Safe to run more than once: it only adds what's missing.
//
//   node prisma/seeds/programs/seedPrograms.js
//
// Programs and rate items belong to real clients and are set up on the
// client page (see DESIGN.md, build step 2).
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { PrismaClient } from "@prisma/client";
import { parseForm } from "../../../services/programs/forms.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const prisma = new PrismaClient();

const EQUIPMENT_TYPES = [
  { name: "HVAC Unit", has_tonnage: true, sort_order: 1 },
  { name: "Exhaust Fan", has_tonnage: false, sort_order: 2 },
  { name: "Ice Machine", has_tonnage: false, sort_order: 3 },
];

async function main() {
  const types = new Map();
  for (const t of EQUIPMENT_TYPES) {
    const row = await prisma.equipmentTypes.upsert({ where: { name: t.name }, create: t, update: {} });
    types.set(row.name, row);
  }

  const dir = path.join(here, "forms");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const { name, equipment_type, definition } = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    parseForm(definition); // throws if the definition has problems
    const type = types.get(equipment_type);
    if (!type) throw new Error(`${file}: unknown equipment type "${equipment_type}"`);
    const existing = await prisma.workOrderForms.findFirst({ where: { name }, orderBy: { version: "desc" } });
    if (existing) {
      console.log(`  kept   ${name} (v${existing.version})`);
      continue;
    }
    await prisma.workOrderForms.create({
      data: { name, equipment_type_id: type.id, version: 1, definition: JSON.stringify(definition) },
    });
    console.log(`  added  ${name}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
