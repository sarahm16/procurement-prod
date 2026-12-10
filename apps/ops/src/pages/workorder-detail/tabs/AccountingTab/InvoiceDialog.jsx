// workorder-details/tabs/AccountingTab/InvoiceDialog.jsx
//
// Verify & Create Invoice. Opens with one line per client price (a rate-card
// line keeps its quantity and rate: "HVAC PM 4–10 tons · 3 × $300"), each with
// the Product/Service and Class last used for its trade. Finance checks it
// against the scope and attachments on the right, adjusts, and creates it.
import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import useAuthenticatedUser from "../../../../*/hooks/useAuthenticatedUser";
import { apiError, money, round2, useQuickBooksLists } from "./quickbooksShared";
import WorkOrderReference from "./WorkOrderReference";

const blank = { description: "", qty: 1, unit_price: "", item: null, class: null, trade_id: null };
const lineAmount = (l) => round2(Number(l.qty) * Number(l.unit_price));

export default function InvoiceDialog({ open, onClose, workOrderId, title, onCreated }) {
  const { user } = useAuthenticatedUser();
  const { lists, error: listError } = useQuickBooksLists(open);
  const [draft, setDraft] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(null);
    setForm(null);
    setError("");
    axios
      .get(`/api/workorders/${workOrderId}/accounting/invoice-draft`)
      .then(({ data }) => {
        setDraft(data);
        setForm({
          doc_number: data.doc_number ?? "",
          due_date: data.due_date,
          lines: data.lines.length ? data.lines.map((l) => ({ ...l })) : [{ ...blank }],
        });
      })
      .catch((e) => setError(apiError(e, "Couldn't load the invoice")));
  }, [open, workOrderId]);

  const total = useMemo(() => round2((form?.lines ?? []).reduce((t, l) => t + lineAmount(l), 0)), [form]);
  const setLine = (i, changes) => setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...changes } : l)) }));
  const applyAll = (field, value) => setForm((f) => ({ ...f, lines: f.lines.map((l) => ({ ...l, [field]: value })) }));

  const missing =
    form?.lines.findIndex((l) => !l.item || !l.class || !(Number(l.qty) > 0) || l.unit_price === "" || l.unit_price == null) ?? -1;
  const blocked = draft?.problems?.[0] ?? null;

  const submit = async () => {
    setSaving(true);
    setError("");
    try {
      const { data } = await axios.post(`/api/workorders/${workOrderId}/accounting/invoice`, {
        doc_number: form.doc_number,
        due_date: form.due_date,
        lines: form.lines.map((l) => ({
          description: l.description,
          qty: Number(l.qty),
          unit_price: Number(l.unit_price),
          item_id: l.item?.id,
          class_id: l.class?.id,
          trade_id: l.trade_id,
        })),
        user_id: user?.id,
      });
      onCreated(data);
      onClose();
    } catch (e) {
      setError(apiError(e, "Couldn't create the invoice"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} fullWidth maxWidth="lg">
      <DialogTitle sx={{ pb: 0.5 }}>
        Create QuickBooks Invoice
        {draft && (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {[draft.customer.client, draft.customer.site].filter(Boolean).join(" · ")}
            {title ? ` · ${title}` : ""}
          </Typography>
        )}
      </DialogTitle>
      <DialogContent dividers>
        {(error || listError) && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={error ? () => setError("") : undefined}>
            {error || listError}
          </Alert>
        )}
        {blocked && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {blocked}
          </Alert>
        )}
        {!form ? (
          !error && <Skeleton variant="rounded" height={260} />
        ) : (
          <Box sx={{ display: "flex", gap: 3, flexDirection: { xs: "column", md: "row" } }}>
            <Stack spacing={2} sx={{ flex: 3, minWidth: 0 }}>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                <TextField
                  size="small"
                  label="Invoice no."
                  value={form.doc_number}
                  onChange={(e) => setForm({ ...form, doc_number: e.target.value })}
                  inputProps={{ maxLength: 21 }}
                  helperText="The client's work order number, if they have one"
                  sx={{ flex: 1 }}
                />
                <TextField
                  size="small"
                  type="date"
                  label="Due date"
                  value={form.due_date ?? ""}
                  onChange={(e) => setForm({ ...form, due_date: e.target.value })}
                  InputLabelProps={{ shrink: true }}
                  sx={{ width: { sm: 180 } }}
                />
              </Stack>

              <Typography sx={{ fontWeight: 700, color: "primary.main" }}>Line items</Typography>
              {form.lines.map((l, i) => (
                <Box key={i} sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1.5 }}>
                  <Stack spacing={1.25}>
                    <Box sx={{ display: "flex", gap: 1 }}>
                      <TextField
                        size="small"
                        label="Description"
                        value={l.description ?? ""}
                        onChange={(e) => setLine(i, { description: e.target.value })}
                        fullWidth
                      />
                      {form.lines.length > 1 && (
                        <IconButton
                          size="small"
                          aria-label={`Remove line ${i + 1}`}
                          onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))}
                        >
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Box>
                    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1.4fr 1fr 90px 130px" }, gap: 1 }}>
                      <Autocomplete
                        size="small"
                        options={lists?.items ?? []}
                        loading={!lists}
                        value={l.item}
                        onChange={(_, v) => setLine(i, { item: v })}
                        getOptionLabel={(o) => o.name}
                        isOptionEqualToValue={(a, b) => a.id === b.id}
                        renderInput={(p) => <TextField {...p} label="Product/Service" required />}
                      />
                      <Autocomplete
                        size="small"
                        options={lists?.classes ?? []}
                        loading={!lists}
                        value={l.class}
                        onChange={(_, v) => setLine(i, { class: v })}
                        getOptionLabel={(o) => o.name}
                        isOptionEqualToValue={(a, b) => a.id === b.id}
                        renderInput={(p) => <TextField {...p} label="Class" required />}
                      />
                      <TextField
                        size="small"
                        type="number"
                        label={l.unit ? `Qty (${l.unit}s)` : "Qty"}
                        value={l.qty ?? ""}
                        onChange={(e) => setLine(i, { qty: e.target.value })}
                        inputProps={{ min: 0, step: "any" }}
                      />
                      <TextField
                        size="small"
                        type="number"
                        label="Unit price"
                        value={l.unit_price ?? ""}
                        onChange={(e) => setLine(i, { unit_price: e.target.value })}
                        inputProps={{ step: "0.01" }}
                        InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
                      />
                    </Box>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                      {form.lines.length > 1 && l.item && (
                        <Button size="small" sx={{ textTransform: "none" }} onClick={() => applyAll("item", l.item)}>
                          Use this Product/Service on all lines
                        </Button>
                      )}
                      {form.lines.length > 1 && l.class && (
                        <Button size="small" sx={{ textTransform: "none" }} onClick={() => applyAll("class", l.class)}>
                          Use this class on all lines
                        </Button>
                      )}
                      <Box sx={{ flex: 1 }} />
                      <Typography variant="caption" sx={{ color: "text.secondary" }}>
                        Line total <strong>{money(lineAmount(l))}</strong>
                      </Typography>
                    </Box>
                  </Stack>
                </Box>
              ))}
              <Button
                size="small"
                variant="outlined"
                startIcon={<AddIcon />}
                onClick={() => setForm((f) => ({ ...f, lines: [...f.lines, { ...blank }] }))}
              >
                Add line
              </Button>
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <Typography sx={{ fontWeight: 700 }}>Invoice total (pre tax)</Typography>
                <Typography sx={{ fontWeight: 700, fontSize: "1.1rem", fontVariantNumeric: "tabular-nums" }}>
                  {money(total)}
                </Typography>
              </Box>
              {draft && Math.abs(total - draft.total) >= 0.01 && (
                <Alert severity="info">The work order's client price comes to {money(draft.total)}.</Alert>
              )}
            </Stack>
            <Box sx={{ flex: 2, minWidth: 0 }}>
              <WorkOrderReference workOrderId={workOrderId} />
            </Box>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        {missing >= 0 && !blocked && (
          <Typography variant="caption" sx={{ color: "text.secondary", mr: "auto", ml: 1 }}>
            Line {missing + 1} still needs a Product/Service, Class, quantity and price.
          </Typography>
        )}
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={saving || !form || !lists || Boolean(blocked) || missing >= 0 || total <= 0}
          startIcon={saving ? <CircularProgress size={14} color="inherit" /> : null}
        >
          {saving ? "Creating in QuickBooks…" : "Create invoice"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
