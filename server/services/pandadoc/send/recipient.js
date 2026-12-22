// services/pandadoc/send/recipient.js
//
// Who a vendor document goes to: the vendor's primary contact (contact role
// 1), who must have an email. Checked BEFORE anything touches PandaDoc, so a
// missing contact never leaves a half-made document or voids an old one.
//
// The error carries a status and a plain sentence the routes pass straight
// to the screen:
//   if (error instanceof PandaDocSendError)
//     return res.status(error.status).json({ error: error.message });

export class PandaDocSendError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "PandaDocSendError";
    this.status = status;
  }
}

const PRIMARY_ROLE_ID = 1;

/**
 * The primary contact to send to, or a PandaDocSendError saying what to fix.
 * @param vendor   - with Contacts (or contacts)
 * @param docLabel - "W-9", "ACH form", "MSA", "work order MSA"
 */
export function primaryContactOf(vendor, docLabel = "document") {
  const company = vendor?.company || "This vendor";
  const contacts = vendor?.Contacts ?? vendor?.contacts ?? [];
  const primary = contacts.find((c) => c.contact_role_id === PRIMARY_ROLE_ID);
  if (!primary) {
    throw new PandaDocSendError(
      `${company} has no primary contact, so the ${docLabel} has no one to go to. Add a primary contact on the vendor's Contacts, then send it again.`,
    );
  }
  const email = String(primary.email ?? "").trim();
  if (!email) {
    const name = primary.name || "no name";
    throw new PandaDocSendError(
      `${company}'s primary contact (${name}) has no email, so the ${docLabel} can't be sent. Add their email on the vendor's Contacts, then send it again.`,
    );
  }
  return { ...primary, email };
}
