// workorder-details/tabs/AccountingTab/BillDialog.jsx
//
// Verify & Create Bill for one vendor. Opens with one line per vendor price
// (a rate-card line reads "HVAC PM 4–10 tons: 3 units × $160.00"), a line
// taking off any mobilization fee already paid, and the Category and Class
// last used for the work's trade. Finance types the vendor's invoice number.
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

export default function BillDialog({ open, onClose, workOrderId, workOrderNumber, onCreated }) {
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
      .get(`/api/workorders/${workOrderId}/accounting/bill-draft`)
      .then(({ data }) => {
        setDraft(data);
        setForm({
          doc_number: "",
          due_date: data.due_date,
          account: data.account,
          class: data.class,
          lines: data.lines.length ? data.lines.map((l) => ({ ...l })) : [{ description: "", amount: "" }],
        });
      })
      .catch((e) => setError(apiError(e, "Couldn't load the bill")));
  }, [open, workOrderId]);

  const total = useMemo(() => round2((form?.lines ?? []).reduce((t, l) => t + round2(l.amount), 0)), [form]);
  const setLine = (i, changes) => setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...changes } : l)) }));
  const blocked = draft?.problems?.[0] ?? null;
  const ready = form && form.doc_number.trim() && form.account && form.class && total > 0 && form.lines.every((l) => round2(l.amount) !== 0);

  const submit = async () => {
    setSaving(true);
    setError("");
    try {
      const { data } = await axios.post(`/api/workorders/${workOrderId}/accounting/bill`, {
        doc_number: form.doc_number.trim(),
        due_date: form.due_date,
        account_id: form.account?.id,
        class_id: form.class?.id,
        lines: form.lines.map((l) => ({ description: l.description, amount: Number(l.amount) })),
        user_id: user?.id,
      });
      onCreated(data);
      onClose();
    } catch (e) {
      setError(apiError(e, "Couldn't create the bill"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} fullWidth maxWidth="lg">
      <DialogTitle sx={{ pb: 0.5 }}>
        Create QuickBooks Bill
        {draft && (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {[draft.vendor?.company, draft.site, workOrderNumber].filter(Boolean).join(" · ")}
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
        {draft?.warnings?.map((w) => (
          <Alert key={w} severity="warning" sx={{ mb: 2 }}>
            {w}
          </Alert>
        ))}
        {!form ? (
          !error && <Skeleton variant="rounded" height={260} />
        ) : (
          <Box sx={{ display: "flex", gap: 3, flexDirection: { xs: "column", md: "row" } }}>
            <Stack spacing={2} sx={{ flex: 3, minWidth: 0 }}>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                <TextField
                  size="small"
                  label="Bill no."
                  required
                  value={form.doc_number}
                  onChange={(e) => setForm({ ...form, doc_number: e.target.value })}
                  inputProps={{ maxLength: 21 }}
                  helperText="The vendor's invoice number"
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
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                <Autocomplete
                  size="small"
                  options={lists?.accounts ?? []}
                  loading={!lists}
                  value={form.account}
                  onChange={(_, v) => setForm({ ...form, account: v })}
                  getOptionLabel={(o) => (o.number ? `${o.number} · ${o.name}` : o.name)}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  renderInput={(p) => <TextField {...p} label="Category" required />}
                  sx={{ flex: 1 }}
                />
                <Autocomplete
                  size="small"
                  options={lists?.classes ?? []}
                  loading={!lists}
                  value={form.class}
                  onChange={(_, v) => setForm({ ...form, class: v })}
                  getOptionLabel={(o) => o.name}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  renderInput={(p) => <TextField {...p} label="Class" required />}
                  sx={{ flex: 1 }}
                />
              </Stack>
              <Typography variant="caption" sx={{ color: "text.secondary", mt: "-4px !important" }}>
                Memo: {draft.memo}
              </Typography>

              <Typography sx={{ fontWeight: 700, color: "primary.main" }}>Line items</Typography>
              {form.lines.map((l, i) => (
                <Box key={i} sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}>
                  <TextField
                    size="small"
                    multiline
                    fullWidth
                    label="Description"
                    value={l.description ?? ""}
                    onChange={(e) => setLine(i, { description: e.target.value })}
                  />
                  <TextField
                    size="small"
                    type="number"
                    label="Amount"
                    value={l.amount ?? ""}
                    onChange={(e) => setLine(i, { amount: e.target.value })}
                    inputProps={{ step: "0.01" }}
                    InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
                    sx={{ width: 150, flexShrink: 0, ...(Number(l.amount) < 0 && { "& input": { color: "error.main" } }) }}
                  />
                  {form.lines.length > 1 && (
                    <IconButton
                      size="small"
                      aria-label={`Remove line ${i + 1}`}
                      onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))}
                      sx={{ mt: 0.5 }}
                    >
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  )}
                </Box>
              ))}
              <Button
                size="small"
                variant="outlined"
                startIcon={<AddIcon />}
                onClick={() => setForm((f) => ({ ...f, lines: [...f.lines, { description: "", amount: "" }] }))}
              >
                Add line
              </Button>
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <Typography sx={{ fontWeight: 700 }}>Bill total</Typography>
                <Typography sx={{ fontWeight: 700, fontSize: "1.1rem", fontVariantNumeric: "tabular-nums" }}>{money(total)}</Typography>
              </Box>
              {draft.work_total !== draft.total && (
                <Typography variant="caption" sx={{ color: "text.secondary", mt: "-8px !important" }}>
                  Work {money(draft.work_total)}, less {money(draft.work_total - draft.total)} in mobilization fees already paid.
                </Typography>
              )}
              {Math.abs(total - draft.total) >= 0.01 && (
                <Alert severity="info">The work order's vendor price comes to {money(draft.total)}.</Alert>
              )}
            </Stack>
            <Box sx={{ flex: 2, minWidth: 0 }}>
              <WorkOrderReference workOrderId={workOrderId} />
            </Box>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={saving || !lists || Boolean(blocked) || !ready}
          startIcon={saving ? <CircularProgress size={14} color="inherit" /> : null}
        >
          {saving ? "Creating in QuickBooks…" : "Create bill"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
