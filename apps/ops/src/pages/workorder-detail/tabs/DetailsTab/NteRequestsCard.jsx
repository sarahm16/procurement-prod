// workorder-details/tabs/DetailsTab/NteRequestsCard.jsx
//
// NTE increases on a work order. Every amount is the EXTRA, never a new total.
//
//   • Vendor asks from the portal → Approve (amount can change) · Deny (with a
//     reason the vendor sees) · Send to client (margin calculator, reason,
//     attachments), then record the client's answer.
//   • "Ask the client" starts our own request to the client, no vendor needed.
//
// Approving adds an "NTE increase #id" line to Services & pricing, so totals,
// vendor pay and QuickBooks pick it up. Clients with portal access are emailed
// and answer in the client portal; for anyone else ops sends it and records
// their answer here.
//
//   <NteRequestsCard />   (inside WorkOrderDetailProvider)
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  InputAdornment,
  Link,
  MenuItem,
  Radio,
  RadioGroup,
  Skeleton,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  alpha,
  useTheme,
} from "@mui/material";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
import AddIcon from "@mui/icons-material/Add";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import SendOutlinedIcon from "@mui/icons-material/SendOutlined";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import ReplyIcon from "@mui/icons-material/Reply";
import SectionCard, { subLabelSx } from "../../../../components/SectionCard";
import { useLinkedWorkOrders, useWorkOrderActions } from "../../WorkOrderDetailProvider";
import useAuthenticatedUser from "../../../../*/hooks/useAuthenticatedUser";

const STANDARD_MARGIN = 50;
const MAX_FILES = 10;

const money = (n) =>
  n == null || n === ""
    ? "—"
    : `$${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (d) => (d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
const parse = (v) => {
  if (v === "" || v == null) return null;
  const n = Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : NaN;
};
const round2 = (n) => Math.round(n * 100) / 100;
/** What the client pays for a vendor amount at a margin (50% doubles it). */
export const clientAmountFor = (vendor, margin) => round2(vendor / (1 - margin / 100));
export const marginOf = (vendor, client) => (client > 0 ? Math.round(((client - vendor) / client) * 1000) / 10 : null);

const errorOf = (e, fallback) => e?.response?.data?.error ?? fallback;

const STATUS = {
  pending: { label: "Needs review", color: "warning" },
  with_client: { label: "With client", color: "info" },
  approved: { label: "Approved", color: "success" },
  denied: { label: "Denied", color: "error" },
};

/* ── Shared bits ─────────────────────────────────────────────────────── */

function AmountField({ label, value, onChange, error, helperText, autoFocus }) {
  return (
    <TextField
      label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      error={Boolean(error)}
      helperText={error || helperText}
      autoFocus={autoFocus}
      fullWidth
      slotProps={{
        input: { startAdornment: <InputAdornment position="start">$</InputAdornment> },
        htmlInput: { inputMode: "decimal" },
      }}
    />
  );
}

function TradeSelect({ trades, value, onChange }) {
  return (
    <TextField
      select
      label="Service line"
      value={value ?? ""}
      onChange={(e) => onChange(Number(e.target.value))}
      helperText="Which service the new pricing line goes under."
      fullWidth
    >
      {trades.map((t) => (
        <MenuItem key={t.id} value={t.id}>
          {t.name}
        </MenuItem>
      ))}
    </TextField>
  );
}

function FilePicker({ files, setFiles }) {
  const ref = useRef(null);
  return (
    <Box>
      <input
        ref={ref}
        type="file"
        hidden
        multiple
        accept="image/*,application/pdf"
        onChange={(e) => {
          setFiles([...files, ...Array.from(e.target.files ?? [])].slice(0, MAX_FILES));
          e.target.value = "";
        }}
      />
      <Button size="small" startIcon={<AttachFileIcon />} onClick={() => ref.current?.click()} disabled={files.length >= MAX_FILES}>
        Attach photos or quotes
      </Button>
      {files.length > 0 && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", mt: 1 }}>
          {files.map((f, i) => (
            <Chip key={`${f.name}-${i}`} size="small" label={f.name} onDelete={() => setFiles(files.filter((_, j) => j !== i))} />
          ))}
        </Stack>
      )}
    </Box>
  );
}

function DialogShell({ open, title, onClose, saving, error, children, actionLabel, onSubmit, actionColor = "primary" }) {
  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {children}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          color={actionColor}
          onClick={onSubmit}
          disabled={saving}
          startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}
        >
          {actionLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/* ── Client request (send a vendor's request, or start our own) ──────── */

/**
 * The old "Send to Client" margin calculator. With a vendor amount, pick the
 * standard 50% margin or type the client amount; with none, just the client
 * amount. `request` set = sending that vendor request; null = our own.
 */
function ClientRequestDialog({ open, request, onClose, onSubmit }) {
  const own = !request;
  const [vendor, setVendor] = useState("");
  const [mode, setMode] = useState("standard");
  const [custom, setCustom] = useState("");
  const [reason, setReason] = useState("");
  const [files, setFiles] = useState([]);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setVendor("");
    setMode("standard");
    setCustom("");
    setReason(request?.reason ?? "");
    setFiles([]);
    setTouched(false);
    setError("");
  }, [open, request]);

  const vendorAmount = own ? parse(vendor) : request.vendor_amount;
  const hasVendor = vendorAmount != null && vendorAmount > 0;
  const vendorBad = own && vendor !== "" && !(vendorAmount > 0);
  const useStandard = hasVendor && mode === "standard";
  const clientAmount = useStandard ? clientAmountFor(vendorAmount, STANDARD_MARGIN) : parse(custom);
  const clientOk = clientAmount != null && clientAmount > 0;
  const margin = hasVendor && clientOk ? marginOf(vendorAmount, clientAmount) : null;
  const reasonOk = reason.trim().length > 0;

  const submit = async () => {
    setTouched(true);
    if (!clientOk || !reasonOk || vendorBad) return;
    setSaving(true);
    setError("");
    try {
      const body = new FormData();
      body.append("client_amount", String(clientAmount));
      body.append("client_reason", reason.trim());
      if (own && hasVendor) body.append("vendor_amount", String(vendorAmount));
      files.forEach((f) => body.append("files", f));
      await onSubmit(body);
    } catch (e) {
      setError(errorOf(e, "Couldn't save that. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogShell
      open={open}
      title={own ? "Ask the client for an NTE increase" : "Send to client"}
      onClose={onClose}
      saving={saving}
      error={error}
      onSubmit={submit}
      actionLabel={clientOk ? `Send ${money(clientAmount)} to client` : "Send to client"}
    >
      {own ? (
        <AmountField
          label="Vendor needs (optional)"
          value={vendor}
          onChange={setVendor}
          error={vendorBad ? "Enter an amount, or leave it blank." : ""}
          helperText="The extra the vendor needs, if you know it. Leave blank if it's not about vendor cost."
          autoFocus
        />
      ) : (
        <Box>
          <Typography sx={subLabelSx}>Vendor asked for</Typography>
          <Typography sx={{ fontWeight: 700 }}>{money(request.vendor_amount)} more</Typography>
        </Box>
      )}

      {hasVendor ? (
        <RadioGroup value={mode} onChange={(e) => setMode(e.target.value)}>
          <FormControlLabel
            value="standard"
            control={<Radio />}
            label={
              <span>
                Standard {STANDARD_MARGIN}% margin: <strong>{money(clientAmountFor(vendorAmount, STANDARD_MARGIN))}</strong> more to the client
              </span>
            }
          />
          <FormControlLabel value="custom" control={<Radio />} label="Custom client amount" />
        </RadioGroup>
      ) : null}

      {(!hasVendor || mode === "custom") && (
        <AmountField
          label="Client pays this much more"
          value={custom}
          onChange={setCustom}
          error={touched && !clientOk ? "Enter the extra amount for the client." : ""}
          helperText={
            margin != null
              ? `${margin}% margin on the vendor's ${money(vendorAmount)}`
              : "Only the increase, not the new total."
          }
          autoFocus={!own}
        />
      )}
      {margin != null && margin < 0 && (
        <Alert severity="warning">The client amount is less than the vendor's. We'd lose money on this.</Alert>
      )}

      <TextField
        label="Reason for the client"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        multiline
        minRows={3}
        error={touched && !reasonOk}
        helperText={touched && !reasonOk ? "Tell the client why." : own ? "" : "Starts with the vendor's reason. Edit it for the client."}
        slotProps={{ htmlInput: { maxLength: 2000 } }}
      />
      <FilePicker files={files} setFiles={setFiles} />
      <Alert severity="info" icon={false} sx={{ py: 0.5 }}>
        The client's portal logins for this site are emailed and can approve or decline it in the client portal. If the client has no portal access, or
        answers by phone or email, record their answer here.
      </Alert>
    </DialogShell>
  );
}

/* ── Approve / deny / client's answer ────────────────────────────────── */

function ApproveDialog({ open, request, trades, defaultTradeId, onClose, onSubmit }) {
  const [amount, setAmount] = useState("");
  const [tradeId, setTradeId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !request) return;
    setAmount(String(request.vendor_amount ?? ""));
    setTradeId(defaultTradeId ?? null);
    setError("");
  }, [open, request, defaultTradeId]);

  const value = parse(amount);
  const ok = value != null && value > 0;
  const submit = async () => {
    if (!ok) return setError("Enter the amount you're approving.");
    if (!tradeId) return setError("Pick a service line.");
    setSaving(true);
    setError("");
    try {
      await onSubmit({ vendor_amount: value, trade_id: tradeId });
    } catch (e) {
      setError(errorOf(e, "Couldn't approve it. Try again."));
    } finally {
      setSaving(false);
    }
  };
  if (!request) return null;
  return (
    <DialogShell
      open={open}
      title="Approve NTE increase"
      onClose={onClose}
      saving={saving}
      error={error}
      onSubmit={submit}
      actionColor="success"
      actionLabel={ok ? `Approve ${money(value)} more` : "Approve"}
    >
      <AmountField
        label="Approve this much more for the vendor"
        value={amount}
        onChange={setAmount}
        helperText={value != null && value !== request.vendor_amount ? `They asked for ${money(request.vendor_amount)}.` : "Change it to approve a different amount."}
        autoFocus
      />
      {(!defaultTradeId || trades.length > 1) && <TradeSelect trades={trades} value={tradeId} onChange={setTradeId} />}
      {request.client?.response === "denied" && (
        <Alert severity="warning">The client said no to this. Approving adds the vendor cost with nothing billed to the client.</Alert>
      )}
      <Typography variant="body2" sx={{ color: "text.secondary" }}>
        Adds a line to Services &amp; pricing with this vendor price and no client price, and emails the vendor. Set a client price on that line if you're
        billing it.
      </Typography>
    </DialogShell>
  );
}

function DenyDialog({ open, request, onClose, onSubmit }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) {
      setReason(request?.client?.response === "denied" ? request.client.deny_reason ?? "" : "");
      setError("");
    }
  }, [open, request]);
  const submit = async () => {
    if (!reason.trim()) return setError("Give the vendor a reason.");
    setSaving(true);
    setError("");
    try {
      await onSubmit({ reason: reason.trim() });
    } catch (e) {
      setError(errorOf(e, "Couldn't deny it. Try again."));
    } finally {
      setSaving(false);
    }
  };
  if (!request) return null;
  return (
    <DialogShell open={open} title={`Deny ${money(request.vendor_amount)} increase`} onClose={onClose} saving={saving} error={error} onSubmit={submit} actionColor="error" actionLabel="Deny">
      <TextField
        label="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        multiline
        minRows={3}
        autoFocus
        helperText="The vendor sees this in the portal and in their email."
        slotProps={{ htmlInput: { maxLength: 2000 } }}
      />
    </DialogShell>
  );
}

function ClientResponseDialog({ open, request, trades, defaultTradeId, onClose, onSubmit }) {
  const [response, setResponse] = useState("approved");
  const [reason, setReason] = useState("");
  const [tradeId, setTradeId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setResponse("approved");
    setReason("");
    setTradeId(defaultTradeId ?? null);
    setError("");
  }, [open, defaultTradeId]);
  if (!request) return null;
  const c = request.client ?? {};
  const fromVendor = request.source === "vendor";
  const submit = async () => {
    if (response === "approved" && !tradeId) return setError("Pick a service line.");
    setSaving(true);
    setError("");
    try {
      await onSubmit({ response, reason: reason.trim() || undefined, trade_id: response === "approved" ? tradeId : undefined });
    } catch (e) {
      setError(errorOf(e, "Couldn't save the answer. Try again."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <DialogShell
      open={open}
      title="Record the client's answer"
      onClose={onClose}
      saving={saving}
      error={error}
      onSubmit={submit}
      actionColor={response === "approved" ? "success" : "error"}
      actionLabel={response === "approved" ? "Client approved" : "Client said no"}
    >
      <Typography variant="body2">
        We asked the client for <strong>{money(c.amount)}</strong> more
        {request.vendor_amount != null && (
          <>
            {" "}
            (vendor {money(request.vendor_amount)}, {c.margin}% margin)
          </>
        )}
        {c.sent_at && <> on {date(c.sent_at)}</>}.
      </Typography>
      <ToggleButtonGroup exclusive fullWidth size="small" value={response} onChange={(_, v) => v && setResponse(v)}>
        <ToggleButton value="approved" color="success">
          <CheckIcon fontSize="small" sx={{ mr: 0.5 }} /> Approved
        </ToggleButton>
        <ToggleButton value="denied" color="error">
          <CloseIcon fontSize="small" sx={{ mr: 0.5 }} /> Said no
        </ToggleButton>
      </ToggleButtonGroup>
      {response === "approved" ? (
        <>
          {(!defaultTradeId || trades.length > 1) && <TradeSelect trades={trades} value={tradeId} onChange={setTradeId} />}
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Adds a line to Services &amp; pricing: client {money(c.amount)}
            {request.vendor_amount != null ? `, vendor ${money(request.vendor_amount)}` : ", no vendor price"}.
            {fromVendor ? " The vendor gets an approval email." : ""}
          </Typography>
        </>
      ) : (
        <>
          <TextField
            label="What did the client say? (optional)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            multiline
            minRows={2}
            slotProps={{ htmlInput: { maxLength: 2000 } }}
          />
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {fromVendor
              ? "The vendor's request comes back to you to approve anyway or deny. The vendor isn't told yet."
              : "This request closes as denied."}
          </Typography>
        </>
      )}
    </DialogShell>
  );
}

/* ── A request ───────────────────────────────────────────────────────── */

function RequestRow({ r, locked, onAction }) {
  const theme = useTheme();
  const s = STATUS[r.status] ?? STATUS.pending;
  const fromVendor = r.source === "vendor";
  const c = r.client;
  const headline = fromVendor ? `${money(r.vendor_amount)} more` : `${money(c?.amount)} more from the client`;
  const lockTip = locked ? "This work order is in finance. Send it back to ops to change pricing." : "";

  return (
    <Box
      sx={{
        p: 1.75,
        borderRadius: 1.5,
        border: `1px solid ${theme.palette.divider}`,
        borderLeft: `3px solid ${theme.palette[s.color].main}`,
        backgroundColor: r.status === "pending" ? alpha(theme.palette.warning.main, 0.04) : "transparent",
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Typography sx={{ fontWeight: 700 }}>{headline}</Typography>
        <Chip size="small" label={s.label} color={s.color} variant={r.status === "approved" || r.status === "denied" ? "filled" : "outlined"} />
        <Typography variant="caption" sx={{ color: "text.secondary", ml: "auto" }}>
          {fromVendor ? `${r.requested_by.name} (vendor)` : `Started by ${r.requested_by.name ?? "ops"}`} · {date(r.created_at)}
        </Typography>
      </Box>
      {!fromVendor && r.vendor_amount != null && (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          Vendor {money(r.vendor_amount)} more · {c?.margin}% margin
        </Typography>
      )}
      <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: "pre-wrap" }}>
        {r.reason}
      </Typography>

      {r.attachments.length > 0 && (
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: "wrap", mt: 0.75 }}>
          {r.attachments.map((a) => (
            <Link key={a.id} href={a.url} target="_blank" rel="noopener" variant="body2" sx={{ display: "inline-flex", alignItems: "center", gap: 0.25 }}>
              <AttachFileIcon sx={{ fontSize: 14 }} />
              {a.file_name}
              {fromVendor && a.audience === "client" ? " (to client)" : ""}
            </Link>
          ))}
        </Stack>
      )}

      {fromVendor && c && (
        <Box sx={{ mt: 1, pl: 1.25, borderLeft: `2px solid ${theme.palette.divider}` }}>
          <Typography variant="body2">
            Sent to client: <strong>{money(c.amount)}</strong> more ({c.margin}% margin) by {c.sent_by ?? "ops"} on {date(c.sent_at)}
          </Typography>
          {c.reason && c.reason !== r.reason && (
            <Typography variant="body2" sx={{ color: "text.secondary", whiteSpace: "pre-wrap" }}>
              {c.reason}
            </Typography>
          )}
        </Box>
      )}
      {c?.response === "denied" && (
        <Alert severity={r.status === "pending" ? "warning" : "error"} sx={{ mt: 1, py: 0 }}>
          {c.answered_by_client ? `${c.answered_by_client} said no in the client portal` : "Client said no"}
          {c.responded_at ? ` on ${date(c.responded_at)}` : ""}
          {c.deny_reason ? `: ${c.deny_reason}` : "."}
          {r.status === "pending" ? " Approve it anyway or deny it." : ""}
        </Alert>
      )}
      {r.status === "approved" && (
        <Alert severity="success" sx={{ mt: 1, py: 0 }}>
          {c?.response === "approved"
            ? `${c.answered_by_client ? `${c.answered_by_client} approved` : "Client approved"} ${money(c.amount)}${c.answered_by_client ? " in the client portal" : ""}`
            : "Approved"}
          {r.approved_vendor_amount != null ? ` · vendor +${money(r.approved_vendor_amount)}` : ""}
          {r.decided_by ? ` · ${r.decided_by}` : ""} · {date(r.decided_at)}. Added to Services &amp; pricing.
        </Alert>
      )}
      {r.status === "denied" && !(c?.response === "denied" && !fromVendor) && (
        <Alert severity="error" sx={{ mt: 1, py: 0 }}>
          Denied{r.decided_by ? ` by ${r.decided_by}` : ""} on {date(r.decided_at)}: {r.deny_reason}
        </Alert>
      )}

      {(r.status === "pending" || r.status === "with_client") && (
        <Tooltip title={lockTip}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 1.25, flexWrap: "wrap" }}>
            {r.status === "pending" && (
              <>
                <Button size="small" variant="contained" color="success" startIcon={<CheckIcon />} disabled={locked} onClick={() => onAction("approve", r)}>
                  Approve
                </Button>
                <Button size="small" variant="outlined" color="error" startIcon={<CloseIcon />} disabled={locked} onClick={() => onAction("deny", r)}>
                  Deny
                </Button>
                {c?.response !== "denied" && (
                  <Button size="small" variant="outlined" startIcon={<SendOutlinedIcon />} disabled={locked} onClick={() => onAction("send", r)}>
                    Send to client
                  </Button>
                )}
              </>
            )}
            {r.status === "with_client" && (
              <>
                <Button size="small" variant="contained" startIcon={<ReplyIcon />} disabled={locked} onClick={() => onAction("answer", r)}>
                  Record client's answer
                </Button>
                <Typography variant="caption" sx={{ color: "text.secondary", alignSelf: "center" }}>
                  Waiting on the client since {date(c?.sent_at)}
                </Typography>
              </>
            )}
          </Stack>
        </Tooltip>
      )}
    </Box>
  );
}

/* ── The card ────────────────────────────────────────────────────────── */

export default function NteRequestsCard() {
  const { workOrderId } = useLinkedWorkOrders();
  const { refresh } = useWorkOrderActions();
  const { user } = useAuthenticatedUser();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [trades, setTrades] = useState([]);
  const [dialog, setDialog] = useState(null); // { kind, request }

  const base = `/api/workorders/${workOrderId}/nte-requests`;
  const load = useCallback(() => {
    setLoadError("");
    return axios
      .get(base)
      .then((res) => setData(res.data))
      .catch((e) => setLoadError(errorOf(e, "Couldn't load NTE requests.")));
  }, [base]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    axios
      .get("/api/trades")
      .then((res) => setTrades(res.data ?? []))
      .catch(() => setTrades([]));
  }, []);

  // Every action returns the fresh list. Approvals add a pricing line, so the
  // rest of the page reloads too.
  // Our routes take the acting user as user_id, in JSON or the form.
  const post = (path, body) => {
    if (body instanceof FormData) body.append("user_id", String(user?.id ?? ""));
    else body = { ...body, user_id: user?.id };
    return axios.post(path, body);
  };
  const run = async (promise, { pricing = false } = {}) => {
    const res = await promise;
    setData(res.data);
    setDialog(null);
    if (pricing) refresh?.();
  };
  const close = () => setDialog(null);
  const open = dialog?.request ?? null;

  const counts = useMemo(() => {
    const rs = data?.requests ?? [];
    return { review: rs.filter((r) => r.status === "pending").length, client: rs.filter((r) => r.status === "with_client").length };
  }, [data]);

  const badge =
    counts.review > 0 ? (
      <Chip size="small" color="warning" label={`${counts.review} to review`} sx={{ height: 20, fontSize: "0.7rem" }} />
    ) : counts.client > 0 ? (
      <Chip size="small" color="info" variant="outlined" label="With client" sx={{ height: 20, fontSize: "0.7rem" }} />
    ) : null;

  const locked = Boolean(data?.locked);
  const totals = data?.approved_totals;

  return (
    <SectionCard
      title="NTE Increases"
      icon={<TrendingUpIcon />}
      badge={badge}
      actions={
        <Tooltip title={locked ? "This work order is in finance." : "Ask the client to approve more, without a vendor request"}>
          <span>
            <Button size="small" startIcon={<AddIcon sx={{ fontSize: 16 }} />} disabled={!data || locked} onClick={() => setDialog({ kind: "own", request: null })}>
              Ask the client
            </Button>
          </span>
        </Tooltip>
      }
    >
      {loadError ? (
        <Alert severity="error" action={<Button onClick={load}>Retry</Button>}>
          {loadError}
        </Alert>
      ) : !data ? (
        <Skeleton variant="rounded" height={72} />
      ) : (
        <Stack spacing={1.25}>
          {(totals.vendor > 0 || totals.client > 0) && (
            <Box sx={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
              <Box>
                <Typography sx={subLabelSx}>Approved for vendor</Typography>
                <Typography sx={{ fontWeight: 700 }}>+{money(totals.vendor)}</Typography>
              </Box>
              <Box>
                <Typography sx={subLabelSx}>Approved by client</Typography>
                <Typography sx={{ fontWeight: 700 }}>+{money(totals.client)}</Typography>
              </Box>
            </Box>
          )}
          {data.requests.length === 0 ? (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              No NTE increases yet. {data.has_vendor ? "The vendor can ask from the portal. " : ""}Use Ask the client to request more from the client yourself.
            </Typography>
          ) : (
            data.requests.map((r) => <RequestRow key={r.id} r={r} locked={locked} onAction={(kind, request) => setDialog({ kind, request })} />)
          )}
        </Stack>
      )}

      <ClientRequestDialog
        open={dialog?.kind === "own" || dialog?.kind === "send"}
        request={dialog?.kind === "send" ? open : null}
        onClose={close}
        onSubmit={(body) => run(post(dialog.kind === "send" ? `${base}/${open.id}/send-to-client` : base, body))}
      />
      <ApproveDialog
        open={dialog?.kind === "approve"}
        request={open}
        trades={trades}
        defaultTradeId={data?.default_trade_id}
        onClose={close}
        onSubmit={(body) => run(post(`${base}/${open.id}/approve`, body), { pricing: true })}
      />
      <DenyDialog open={dialog?.kind === "deny"} request={open} onClose={close} onSubmit={(body) => run(post(`${base}/${open.id}/deny`, body))} />
      <ClientResponseDialog
        open={dialog?.kind === "answer"}
        request={open}
        trades={trades}
        defaultTradeId={data?.default_trade_id}
        onClose={close}
        onSubmit={(body) => run(post(`${base}/${open.id}/client-response`, body), { pricing: body.response === "approved" })}
      />
    </SectionCard>
  );
}
