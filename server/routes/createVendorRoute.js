// routes/createVendorRoute.js — POST /api/vendors, creating a vendor with its
// primary contact in VendorContacts (not the old contact_* columns on Vendors).
//
// Replaces the router.post("/") handler in routes/vendors.js. Delete that
// handler and register this instead, next to the other register… calls:
//
//   import { registerCreateVendorRoute } from "./createVendorRoute.js";
//   registerCreateVendorRoute(router, prisma);
//
// Body:
//   company (required), quickbooks_id, sandbox, status_id,
//   mailing_* , lat, lng, billing_*, trade_ids: [ids],
//   contact: { name, email, phone, mobile }   the primary contact (optional;
//                                              skipped if it has no name)
//   user_id
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library";
import { logActivities } from "../utils/logActivity.js";

const VENDOR_ENTITY_TYPE_ID = 1;
const PRIMARY_CONTACT_ROLE_ID = 1; // the app's "Primary" contact role

// What can be set on the vendor row. contact_* stay out on purpose: contacts
// live in VendorContacts now.
const VENDOR_FIELDS = [
  "company",
  "quickbooks_id",
  "sandbox",
  "status_id",
  "mailing_address",
  "mailing_address2",
  "mailing_city",
  "mailing_state",
  "mailing_zipcode",
  "lat",
  "lng",
  "billing_address",
  "billing_address2",
  "billing_city",
  "billing_state",
  "billing_zipcode",
];

const clean = (v) => (typeof v === "string" ? v.trim() || null : (v ?? null));

export function registerCreateVendorRoute(router, prisma) {
  router.post("/", async (req, res) => {
    const body = req.body ?? {};
    const company = clean(body.company);
    if (!company) return res.status(400).json({ error: "Company name is required" });

    const data = {};
    for (const k of VENDOR_FIELDS) if (k in body) data[k] = clean(body[k]);
    data.company = company;
    data.status_id = Number(body.status_id) || 1;
    data.sandbox = body.sandbox === undefined ? true : Boolean(body.sandbox);

    const contact = body.contact ?? {};
    const contactName = clean(contact.name);
    const contactEmail = clean(contact.email);
    if (contactEmail && !/^\S+@\S+\.\S+$/.test(contactEmail)) {
      return res.status(400).json({ error: "Enter a valid email for the contact", field: "contact.email" });
    }
    const tradeIds = [...new Set((body.trade_ids ?? []).map(Number).filter(Number.isInteger))];
    const userId = Number(body.user_id) || null;

    try {
      const vendor = await prisma.$transaction(async (tx) => {
        const created = await tx.vendors.create({ data });
        if (tradeIds.length) {
          await tx.vendorTrades.createMany({ data: tradeIds.map((trade_id) => ({ vendor_id: created.id, trade_id })) });
        }
        let primary = null;
        if (contactName) {
          primary = await tx.vendorContacts.create({
            data: {
              vendor_id: created.id,
              contact_role_id: PRIMARY_CONTACT_ROLE_ID,
              name: contactName,
              email: contactEmail,
              phone: clean(contact.phone),
              mobile: clean(contact.mobile),
            },
          });
        }
        if (userId) {
          await logActivities(tx, [
            { entityTypeId: VENDOR_ENTITY_TYPE_ID, entityId: created.id, userId, action: "Created the vendor" },
            primary && {
              entityTypeId: VENDOR_ENTITY_TYPE_ID,
              entityId: created.id,
              userId,
              action: `Added contact ${primary.name} (Primary)`,
            },
          ]);
        }
        return created;
      });
      res.status(201).json(vendor);
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError) {
        console.error("Prisma error creating vendor:", error);
        return res.status(400).json({ error: "Database Error", code: error.code, message: error.message });
      }
      console.error("Error creating vendor:", error);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });
}
