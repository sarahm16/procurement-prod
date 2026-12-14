// services/pandadoc/portalDocs.js
//
// PandaDoc calls the vendor portal makes for the vendor: download a document
// as a PDF, and open an unsigned one to sign.
//
// Which credential: the documents were sent from different PandaDoc accounts
// (ACH from accounting, W-9 and MSA from whoever clicked Send), so this tries,
// in order, until one can see the document:
//   1. PANDADOC_API_KEY, if set (a workspace API key sees every document)
//   2. the accounting account (getAccountingToken)
//   3. the account of the employee who sent it, when we know who (sent_by)
import axios from "axios";
import { getAccountingToken } from "./tokens/accountingToken.js";
import { getValidUserToken } from "./tokens/getValidUserToken.js";

const BASE = "https://api.pandadoc.com/public/v1";
const SIGN_URL = "https://app.pandadoc.com/s/";
const SESSION_SECONDS = 60 * 60;

let http = axios;
/** Tests swap the HTTP client. */
export const _setHttp = (h) => {
  http = h;
};

export class PandaDocError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Credentials to try, lazily, in order. */
function credentials(senderId) {
  const list = [];
  if (process.env.PANDADOC_API_KEY) list.push(async () => ({ Authorization: `API-Key ${process.env.PANDADOC_API_KEY}` }));
  list.push(async () => ({ Authorization: `Bearer ${await getAccountingToken()}` }));
  if (senderId) list.push(async () => ({ Authorization: `Bearer ${await getValidUserToken(senderId)}` }));
  return list;
}

/** Run a call with the first credential that can see the document. */
async function withAccess(senderId, call) {
  let last;
  for (const headersFor of credentials(senderId)) {
    let headers;
    try {
      headers = await headersFor();
    } catch (e) {
      last = e; // that account isn't connected; try the next
      continue;
    }
    try {
      return await call(headers);
    } catch (e) {
      const status = e.response?.status;
      if (status === 401 || status === 403 || status === 404) {
        last = e;
        continue;
      }
      throw e;
    }
  }
  console.error("PandaDoc: no credential could open the document:", last?.response?.data ?? last?.message);
  throw new PandaDocError(502, "We couldn't get this document from PandaDoc right now. Try again in a few minutes, or ask us to email it.");
}

/** The signed (or current) PDF: { stream, contentType }. */
export async function downloadDocument(pandadocId, { senderId } = {}) {
  return withAccess(senderId, async (headers) => {
    const res = await http.get(`${BASE}/documents/${pandadocId}/download`, { headers, responseType: "stream" });
    return { stream: res.data, contentType: res.headers?.["content-type"] ?? "application/pdf" };
  });
}

/**
 * A link that opens the document in PandaDoc to sign, as the person it was
 * sent to. Refuses if it's already signed or can't be signed.
 */
export async function signingLink(pandadocId, { senderId } = {}) {
  return withAccess(senderId, async (headers) => {
    const { data: doc } = await http.get(`${BASE}/documents/${pandadocId}/details`, { headers });
    const status = String(doc.status ?? "");
    if (status === "document.completed") throw new PandaDocError(409, "This one's already signed. It can take a minute to show here.");
    if (!["document.sent", "document.viewed"].includes(status)) {
      throw new PandaDocError(409, "This document isn't ready to sign. Ask us to send a new copy.");
    }
    const recipient = (doc.recipients ?? []).find((r) => !r.has_completed && r.email);
    if (!recipient) throw new PandaDocError(409, "There's nothing left for you to sign on this one.");
    const { data: session } = await http.post(
      `${BASE}/documents/${pandadocId}/session`,
      { recipient: recipient.email, lifetime: SESSION_SECONDS },
      { headers },
    );
    return { url: `${SIGN_URL}${session.id}`, recipient: recipient.email };
  });
}
