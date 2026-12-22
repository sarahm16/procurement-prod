// node server/services/pandadoc/send/recipient.test.mjs
import assert from "assert/strict";
import { PandaDocSendError, primaryContactOf } from "./recipient.js";
const v = (Contacts) => ({ company: "North Shore HVAC", Contacts });
assert.throws(() => primaryContactOf(v([]), "W-9"), (e) => e instanceof PandaDocSendError && e.status === 400 && /North Shore HVAC has no primary contact, so the W-9/.test(e.message));
assert.throws(() => primaryContactOf(v([{ contact_role_id: 2, email: "x@y.z" }]), "MSA"), /no primary contact/);
assert.throws(() => primaryContactOf(v([{ contact_role_id: 1, name: "Dana Ruiz", email: "  " }]), "ACH form"), /primary contact \(Dana Ruiz\) has no email, so the ACH form/);
assert.equal(primaryContactOf({ company: "X", contacts: [{ contact_role_id: 1, email: " d@x.com " }] }).email, "d@x.com");
console.log("recipient: all passed");
