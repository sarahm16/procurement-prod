// services/programs/unitForms.js
//
// One unit's form on a program work order: what's been filled in, what's
// still needed, and saving answers and photos. Built on forms.js, so the
// portal and the office app use the same rules.
//
// A unit is complete when every required field and photo is filled in. It
// completes itself as soon as that's true, and goes back to open if a
// required answer or photo is taken away (like the old portal).
//
// Ops can mark a unit done with things still missing (the vendor sent them
// another way). Filling in more doesn't undo that; only taking away
// something that was there reopens it.
import { answerFor, cleanSubmission, fieldsOf, missingFields, parseJson } from "./forms.js";

export const RECORD_INCLUDE = {
  Equipment: true,
  Form: { select: { id: true, name: true, definition: true } },
  Photos: { orderBy: { id: "asc" } },
};

export class UnitFormError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** The form's definition, or an empty one if it can't be read. */
export function definitionOf(form) {
  const def = parseJson(form?.definition, null);
  return def && Array.isArray(def.sections) ? def : { sections: [] };
}

const num = (v) => (v == null ? v : typeof v === "object" && "toNumber" in v ? v.toNumber() : v);

/** { slot: count } of a record's photos. */
const photoCounts = (photos = []) =>
  photos.reduce((acc, p) => ({ ...acc, [p.slot]: (acc[p.slot] ?? 0) + 1 }), {});

/** Equipment with numbers as numbers (Prisma Decimals otherwise). */
const plainEquipment = (e) => (e ? { ...e, tonnage: num(e.tonnage) } : {});

/** What's still needed on a record: [{ key, label, section }]. */
export function recordMissing(def, rec) {
  return missingFields(def, {
    answers: parseJson(rec.answers),
    equipment: plainEquipment(rec.Equipment),
    photos: photoCounts(rec.Photos),
  });
}

/** The list row for a unit. */
export function unitSummary(def, rec) {
  const required = fieldsOf(def).filter((f) => f.required !== false).length;
  const missing = recordMissing(def, rec);
  const e = rec.Equipment ?? {};
  return {
    id: rec.id,
    barcode: e.barcode,
    make: e.make ?? null,
    model: e.model ?? null,
    serial_number: e.serial_number ?? null,
    location: e.location ?? null,
    tonnage: num(e.tonnage) ?? null,
    status: rec.status,
    required,
    done: required - missing.length,
    missing: missing.map((m) => m.label),
    photos: rec.Photos?.length ?? 0,
  };
}

/**
 * The whole form for a unit, as the portal shows it:
 *   { unit, sections: [{ title, fields: [{ ...field, value, photos? }] }], missing }
 * `value` is read from the visit's answers or the unit itself ("on":
 * "equipment" fields, which carry forward to the next round).
 */
export function unitForm(def, rec, photoView) {
  const answers = parseJson(rec.answers);
  const equipment = plainEquipment(rec.Equipment);
  return {
    unit: unitSummary(def, rec),
    form: rec.Form?.name ?? null,
    sections: def.sections.map((s) => ({
      title: s.title,
      fields: s.fields.map((f) =>
        f.type === "photo"
          ? { ...f, required: f.required !== false, photos: (rec.Photos ?? []).filter((p) => p.slot === f.key).map(photoView) }
          : { ...f, required: f.required !== false, value: answerFor(f, { answers, equipment }) ?? (f.type === "check" ? false : null) },
      ),
    })),
    missing: recordMissing(def, rec).map((m) => m.label),
  };
}

/**
 * Save answers (any subset of the form's fields). Throws UnitFormError(400)
 * with { errors: { key: message } } if any value doesn't fit.
 * Returns the changes it made, for the activity log.
 */
export async function saveAnswers(tx, def, rec, input, actor) {
  const { answers, equipment, errors } = cleanSubmission(def, input ?? {});
  if (Object.keys(errors).length) {
    throw new UnitFormError(400, Object.values(errors)[0], { errors });
  }
  const data = { answers: JSON.stringify({ ...parseJson(rec.answers), ...answers }), ...actor };
  await tx.equipmentRecords.update({ where: { id: rec.id }, data });

  const eq = { ...equipment.columns };
  if (Object.keys(equipment.attributes).length) {
    eq.attributes = JSON.stringify({ ...parseJson(rec.Equipment?.attributes), ...equipment.attributes });
  }
  if (Object.keys(eq).length) await tx.equipment.update({ where: { id: rec.equipment_id }, data: eq });
  return { answers: Object.keys(answers).length, unit: Object.keys(eq).length };
}

/**
 * Complete or reopen a record to match its form. Returns "complete",
 * "open" or null (no change).
 *
 * before: the record as it was before this change (with RECORD_INCLUDE).
 * With it, a complete unit reopens only if something that was filled in is
 * now missing, so a unit ops marked done with gaps stays done.
 */
export async function syncStatus(tx, def, recordId, actor, before = null) {
  const rec = await tx.equipmentRecords.findUnique({ where: { id: recordId }, include: RECORD_INCLUDE });
  if (!rec || rec.status === "removed") return null;
  // A form with nothing required: only ops marks those done.
  if (!fieldsOf(def).some((f) => f.required !== false)) return null;
  const missing = recordMissing(def, rec);
  const done = missing.length === 0;
  const wasMissing = before ? new Set(recordMissing(def, before).map((m) => m.key)) : null;
  const lostSomething = wasMissing ? missing.some((m) => !wasMissing.has(m.key)) : !done;
  if (done && rec.status !== "complete") {
    await tx.equipmentRecords.update({ where: { id: rec.id }, data: { status: "complete", completed_at: new Date(), ...actor } });
    return "complete";
  }
  if (lostSomething && rec.status === "complete") {
    await tx.equipmentRecords.update({ where: { id: rec.id }, data: { status: "open", completed_at: null, ...actor } });
    return "open";
  }
  return null;
}
