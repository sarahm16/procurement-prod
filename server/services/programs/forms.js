// services/programs/forms.js
//
// Vendor forms are data, not code. A form definition (WorkOrderForms.definition)
// is JSON:
//
//   {
//     "sections": [
//       {
//         "title": "Unit details",
//         "fields": [
//           { "key": "make", "label": "Make", "type": "text", "on": "equipment" },
//           { "key": "tonnage", "label": "Tonnage", "type": "number", "unit": "tons", "on": "equipment" },
//           { "key": "condition", "label": "Condition", "type": "choice",
//             "options": [{ "value": "Good", "help": "Replacement likely 3+ years out" }, …] },
//           { "key": "clean_unit", "label": "Clean the unit", "type": "check" },
//           { "key": "before", "label": "Before", "type": "photo" },
//           { "key": "notes", "label": "Notes", "type": "textarea", "required": false }
//         ]
//       }
//     ]
//   }
//
// Field types
//   text, textarea, number   typed answers (number may have min / max / unit)
//   choice                   pick one of `options` (shown as buttons)
//   yesno                    "Yes" / "No"
//   check                    a checklist item; done = true. `items` lists the
//                            sub-steps for reference.
//   photo                    a photo slot; filled by EquipmentRecordPhotos with that slot
//
// Every field is required unless it says "required": false. A check is only
// filled when it's ticked.
//
// "on": "equipment" saves the answer on the unit itself (Equipment) instead of
// this visit's record, so it carries forward and pre-fills next round. Keys in
// EQUIPMENT_COLUMNS go to their column (tonnage drives pricing); any other key
// goes in Equipment.attributes.
//
// Nothing here touches the database: the API, the office app and the vendor
// portal can all use the same rules.

export const FIELD_TYPES = ["text", "textarea", "number", "choice", "yesno", "check", "photo"];
export const EQUIPMENT_COLUMNS = ["make", "model", "serial_number", "tonnage", "manufacture_year", "location"];
const KEY_RE = /^[a-z][a-z0-9_]{0,49}$/;
const TEXT_MAX = { text: 200, textarea: 2000 };

/* ── Definitions ─────────────────────────────────────────────────────── */

/** Problems with a definition, as sentences. Empty when it's usable. */
export function definitionProblems(def) {
  const problems = [];
  if (!def || !Array.isArray(def.sections) || !def.sections.length) {
    return ["A form needs at least one section"];
  }
  const seen = new Set();
  def.sections.forEach((section, si) => {
    const where = section?.title ? `"${section.title}"` : `section ${si + 1}`;
    if (!section?.title) problems.push(`Section ${si + 1} needs a title`);
    if (!Array.isArray(section?.fields) || !section.fields.length) {
      problems.push(`${where} has no fields`);
      return;
    }
    for (const f of section.fields) {
      const name = f?.key ?? "(no key)";
      if (!KEY_RE.test(f?.key ?? "")) problems.push(`${where}: "${name}" isn't a valid key (lowercase letters, digits, _)`);
      if (seen.has(f?.key)) problems.push(`"${name}" is used twice`);
      seen.add(f?.key);
      if (!f?.label) problems.push(`"${name}" needs a label`);
      if (!FIELD_TYPES.includes(f?.type)) problems.push(`"${name}" has an unknown type "${f?.type}"`);
      if (f?.type === "choice" && !(Array.isArray(f.options) && f.options.length >= 2)) {
        problems.push(`"${name}" needs at least two options`);
      }
      if (f?.on && f.on !== "equipment" && f.on !== "record") problems.push(`"${name}": "on" must be "equipment" or "record"`);
      if (f?.on === "equipment" && ["check", "photo"].includes(f.type)) {
        problems.push(`"${name}": checklist items and photos belong to the visit, not the unit`);
      }
      if (f?.key === "tonnage" && f.type !== "number") problems.push(`"tonnage" must be a number`);
    }
  });
  return problems;
}

/** Parses WorkOrderForms.definition (string or object) and checks it. Throws on problems. */
export function parseForm(definition) {
  const def = typeof definition === "string" ? JSON.parse(definition) : definition;
  const problems = definitionProblems(def);
  if (problems.length) {
    const err = new Error(`Form definition has problems: ${problems.join("; ")}`);
    err.problems = problems;
    throw err;
  }
  return def;
}

export const fieldsOf = (def) => def.sections.flatMap((s) => s.fields);
const isRequired = (f) => f.required !== false;
const onEquipment = (f) => f.on === "equipment";
const optionValue = (o) => (typeof o === "string" ? o : o.value);

/* ── Answers ─────────────────────────────────────────────────────────── */

/** Reads an answer for a field from the visit's answers or the unit. */
export function answerFor(field, { answers = {}, equipment = {} } = {}) {
  if (!onEquipment(field)) return answers[field.key];
  if (EQUIPMENT_COLUMNS.includes(field.key)) return equipment[field.key];
  return parseJson(equipment.attributes)[field.key];
}

/**
 * Checks and tidies what a vendor submitted. Unknown keys are dropped;
 * empty strings become null. Partial saves are fine (required-ness is
 * checked by missingFields, not here).
 *
 * Returns { answers, equipment: { columns, attributes }, errors }
 *   answers     merged into the record's answers
 *   columns     Equipment column updates (make, tonnage…)
 *   attributes  merged into Equipment.attributes
 *   errors      { key: "message" } for values that don't fit
 */
export function cleanSubmission(def, input = {}) {
  const out = { answers: {}, equipment: { columns: {}, attributes: {} }, errors: {} };
  for (const f of fieldsOf(def)) {
    if (f.type === "photo" || !(f.key in input)) continue;
    const { value, error } = coerce(f, input[f.key]);
    if (error) {
      out.errors[f.key] = error;
      continue;
    }
    if (!onEquipment(f)) out.answers[f.key] = value;
    else if (EQUIPMENT_COLUMNS.includes(f.key)) out.equipment.columns[f.key] = value;
    else out.equipment.attributes[f.key] = value;
  }
  return out;
}

function coerce(f, raw) {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    return { value: f.type === "check" ? false : null };
  }
  switch (f.type) {
    case "check":
      return { value: raw === true || raw === "true" };
    case "number": {
      const n = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, "").trim());
      if (!Number.isFinite(n)) return { error: `${f.label} must be a number` };
      if (f.min != null && n < f.min) return { error: `${f.label} can't be less than ${f.min}` };
      if (f.max != null && n > f.max) return { error: `${f.label} can't be more than ${f.max}` };
      if (f.key === "manufacture_year" && !Number.isInteger(n)) return { error: `${f.label} must be a whole year` };
      return { value: n };
    }
    case "choice": {
      const v = String(raw).trim();
      const ok = f.options.map(optionValue);
      return ok.includes(v) ? { value: v } : { error: `${f.label} must be one of ${ok.join(", ")}` };
    }
    case "yesno": {
      const v = String(raw).trim().toLowerCase();
      if (["yes", "true"].includes(v)) return { value: "Yes" };
      if (["no", "false"].includes(v)) return { value: "No" };
      return { error: `${f.label} must be Yes or No` };
    }
    default: {
      const v = String(raw).trim();
      const max = f.max_length ?? TEXT_MAX[f.type] ?? 200;
      return v.length > max ? { error: `Keep ${f.label} under ${max} characters` } : { value: v };
    }
  }
}

/* ── Completion ──────────────────────────────────────────────────────── */

const filled = (field, value) => {
  if (field.type === "check") return value === true;
  if (value === null || value === undefined) return false;
  return String(value).trim() !== "";
};

/**
 * Required fields that aren't filled yet, as [{ key, label, section }].
 *   photos: { slot: count } for this record
 */
export function missingFields(def, { answers = {}, equipment = {}, photos = {} } = {}) {
  const missing = [];
  for (const s of def.sections) {
    for (const f of s.fields) {
      if (!isRequired(f)) continue;
      const ok = f.type === "photo" ? (photos[f.key] ?? 0) > 0 : filled(f, answerFor(f, { answers, equipment }));
      if (!ok) missing.push({ key: f.key, label: f.label, section: s.title });
    }
  }
  return missing;
}

export const isComplete = (def, state) => missingFields(def, state).length === 0;

/** "3 of 11 done" style progress for a record. */
export function progress(def, state) {
  const required = fieldsOf(def).filter(isRequired).length;
  const missing = missingFields(def, state).length;
  return { done: required - missing, required };
}

/* ── helpers ─────────────────────────────────────────────────────────── */

export function parseJson(s, fallback = {}) {
  if (!s) return fallback;
  if (typeof s === "object") return s;
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
}
