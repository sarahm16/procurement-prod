// workorder-details/tabs/AccountingTab/quickbooksShared.jsx
//
// Bits shared by the invoice and bill cards and dialogs: loading the
// QuickBooks lists, the status chip, the "already made it in QuickBooks?"
// link box, and the unlink confirm.
import { useEffect, useState } from "react";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Link,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import LinkOffIcon from "@mui/icons-material/LinkOff";

export const apiError = (e, fallback) => e?.response?.data?.error ?? fallback;
export const money = (n) =>
  n == null || n === ""
    ? "—"
    : Number(n).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });
export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const shortDate = (d) =>
  d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";

/* ── QuickBooks lists (Products/Services, Classes, Categories) ───────── */

let listsPromise = null;

/** Loaded once per page visit and shared by every dialog. */
export function useQuickBooksLists(enabled = true) {
  const [state, setState] = useState({ lists: null, error: "" });
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    listsPromise =
      listsPromise ??
      axios.get("/api/workorders/accounting-lists").then((r) => r.data);
    listsPromise
      .then((lists) => live && setState({ lists, error: "" }))
      .catch((e) => {
        listsPromise = null; // try again next time
        if (live) setState({ lists: null, error: apiError(e, "Couldn't load the QuickBooks lists") });
      });
    return () => {
      live = false;
    };
  }, [enabled]);
  return state;
}

/* ── Status ───────────────────────────────────────────────────────────── */

const STATUS_COLOR = { Paid: "success", "Partly paid": "info", Unpaid: "warning" };

export function DocStatus({ doc }) {
  const label =
    doc.status === "Partly paid" ? `Partly paid · ${money(doc.balance)} left` : doc.status;
  return <Chip size="small" color={STATUS_COLOR[doc.status] ?? "default"} label={label} sx={{ fontWeight: 600 }} />;
}

/**
 * One created or linked invoice/bill: number, amount, status, who and when,
 * open in QuickBooks, unlink.
 */
export function DocSummary({ doc, label, onUnlink, locked }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Typography sx={{ fontSize: "0.88rem", fontWeight: 700 }}>
          {label} {doc.doc_number ? `#${doc.doc_number}` : `(QuickBooks ${doc.quickbooks_id})`}
        </Typography>
        <Typography sx={{ fontSize: "0.88rem", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
          {money(doc.total)}
        </Typography>
        <DocStatus doc={doc} />
        <Box sx={{ flex: 1 }} />
        <Tooltip title="Open in QuickBooks">
          <IconButton size="small" component="a" href={doc.link} target="_blank" rel="noopener noreferrer">
            <OpenInNewIcon sx={{ fontSize: 17 }} />
          </IconButton>
        </Tooltip>
        {!locked && onUnlink && (
          <Tooltip title="Unlink (it stays in QuickBooks)">
            <IconButton size="small" onClick={() => setConfirm(true)} sx={{ color: "text.secondary" }}>
              <LinkOffIcon sx={{ fontSize: 17 }} />
            </IconButton>
          </Tooltip>
        )}
      </Box>
      <Typography sx={{ fontSize: "0.76rem", color: "text.secondary" }}>
        {doc.source === "linked" ? "Linked" : "Created"} {shortDate(doc.created_at)}
        {doc.created_by ? ` by ${doc.created_by}` : ""}
        {doc.paid_at ? ` · paid ${shortDate(doc.paid_at)}` : ""}
      </Typography>
      {error && <Alert severity="error">{error}</Alert>}

      <Dialog open={confirm} onClose={() => !busy && setConfirm(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Unlink this {label.toLowerCase()}?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {label} {doc.doc_number ? `#${doc.doc_number}` : doc.quickbooks_id} ({money(doc.total)}) stops being tied to this work
            order. It isn't deleted from QuickBooks; void or delete it there if it shouldn't stand.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await onUnlink();
                setConfirm(false);
              } catch (e) {
                setError(apiError(e, "Couldn't unlink it"));
                setConfirm(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            Unlink
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

/** "Already created it in QuickBooks? Paste the link." */
export function LinkExisting({ label, disabled, onLink }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await onLink(text.trim());
      setText("");
    } catch (e) {
      setError(apiError(e, "Couldn't link it"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box>
      <Box sx={{ display: "flex", gap: 1 }}>
        <TextField
          size="small"
          fullWidth
          disabled={disabled || busy}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && text.trim() && save()}
          placeholder={`Already created it? Paste the QuickBooks ${label} link`}
          sx={{ "& .MuiInputBase-input": { fontSize: "0.82rem" } }}
        />
        <Button size="small" variant="outlined" disabled={disabled || busy || !text.trim()} onClick={save}>
          {busy ? "Linking…" : "Link"}
        </Button>
      </Box>
      {error && (
        <Alert severity="error" sx={{ mt: 1, fontSize: "0.8rem" }} onClose={() => setError("")}>
          {error}
        </Alert>
      )}
    </Box>
  );
}

/** Shown in place of a create button that can't be used yet. */
export const Blocked = ({ text }) =>
  text ? (
    <Typography sx={{ fontSize: "0.76rem", color: "text.secondary" }}>{text}</Typography>
  ) : null;

export const qbLink = (kind, id) => (
  <Link href={`https://qbo.intuit.com/app/${kind}?txnId=${id}`} target="_blank" rel="noopener noreferrer">
    {id}
  </Link>
);
