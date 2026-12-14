// src/pages/Documents/documentFiles.js — opening documents, signing, dates.
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";

export const fmtDay = (d) =>
  d
    ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    : "";

/**
 * Open (or save) a document. The tab opens right away, so phones don't block
 * it as a pop-up, then shows the file once it's loaded.
 */
export async function openFile(path, { download = false, name } = {}) {
  const tab = download ? null : window.open("", "_blank");
  try {
    const res = await api.get(`/documents/files/${path}`, { responseType: "blob", params: download ? { download: 1 } : undefined });
    const url = URL.createObjectURL(res.data);
    if (download) {
      const a = document.createElement("a");
      a.href = url;
      a.download = name ?? fileNameOf(res) ?? "document.pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } else if (tab) {
      tab.location.href = url;
    } else {
      window.location.href = url;
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw new Error(await blobError(e, "Couldn't open the document. Try again."));
  }
}

/** Open the document in PandaDoc to sign. */
export async function openToSign(kind, id) {
  const tab = window.open("", "_blank");
  try {
    const { data } = await api.post(`/documents/sign/${kind}/${id}`);
    if (tab) tab.location.href = data.url;
    else window.location.href = data.url;
  } catch (e) {
    tab?.close();
    throw new Error(errorMessage(e, "Couldn't open the document to sign. Try again."));
  }
}

function fileNameOf(res) {
  const m = /filename="([^"]+)"/.exec(res.headers?.["content-disposition"] ?? "");
  return m?.[1];
}

/** The server's message from a failed blob request. */
async function blobError(e, fallback) {
  const data = e?.response?.data;
  if (data instanceof Blob) {
    try {
      return JSON.parse(await data.text()).error ?? fallback;
    } catch {
      return fallback;
    }
  }
  return errorMessage(e, fallback);
}
