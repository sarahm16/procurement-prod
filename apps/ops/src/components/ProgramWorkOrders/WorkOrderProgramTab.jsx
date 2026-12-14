// components/ProgramWorkOrders/WorkOrderProgramTab.jsx
//
// The Program tab on a program work order: what it bills (quantity × rate,
// client and vendor), the hours ops logs, and the units at the site.
//
//   { label: "Program", content: <WorkOrderProgramTab workOrderId={Number(id)} vendorId={details.vendor_id} /> }
//
// The Rates section here is the same one as on the Scope & Pricing card
// (ProgramRates.jsx); saving in either updates the other.
//
// Show the tab only when the work order has a program (workorder.program_id
// from the detail route; see CHANGES.md).
import { useCallback, useEffect, useMemo, useState } from "react";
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
  InputAdornment,
  LinearProgress,
  Menu,
  MenuItem,
  Paper,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import SearchIcon from "@mui/icons-material/Search";
import AssignmentOutlinedIcon from "@mui/icons-material/AssignmentOutlined";
import useAuthenticatedUser from "../../*/hooks/useAuthenticatedUser";
import UnitPhotosDialog from "./UnitPhotosDialog";
import UnitFormDialog, { lastChangeText } from "./UnitFormDialog";
import { ProgramRatesTable, ratesSubtitle, useProgramChanges } from "./ProgramRates";
import { UNIT_STATUS, apiError, entryQty, fmtDay, money, qty, todayIso } from "./pwoUtils";

function Section({ title, subtitle, action, children }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 } }}>
      <Stack direction="row" alignItems="flex-start" spacing={2} sx={{ mb: 1.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 700, fontSize: "1.05rem" }}>{title}</Typography>
          {subtitle && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {subtitle}
            </Typography>
          )}
        </Box>
        {action}
      </Stack>
      {children}
    </Paper>
  );
}

/* ── Billing ─────────────────────────────────────────────────────────── */

function Billing({ data }) {
  const b = data.billing;
  return (
    <Section
      title="Billing"
      subtitle={
        data.locked
          ? "Locked when the work order moved to finance. These lines are on the client invoice and the vendor bill."
          : "What the client invoice and vendor bill will say, at today's rates. Locked when the work order moves to finance."
      }
      action={data.locked ? <Chip icon={<LockOutlinedIcon />} label="Locked" size="small" /> : null}
    >
      {data.problems.length > 0 && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          {data.problems.length === 1 ? data.problems[0] : (
            <Box component="ul" sx={{ m: 0, pl: 2 }}>
              {data.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </Box>
          )}
        </Alert>
      )}
      {b.lines.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary", py: 1 }}>
          Nothing to bill yet. {data.program.uses_equipment ? "Lines appear as units are completed." : "Lines appear as hours are logged."}
        </Typography>
      ) : (
        <Box sx={{ overflowX: "auto" }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Line</TableCell>
                <TableCell align="right">Quantity</TableCell>
                <TableCell align="right">Client rate</TableCell>
                <TableCell align="right">Client total</TableCell>
                <TableCell align="right">Vendor rate</TableCell>
                <TableCell align="right">Vendor total</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {b.lines.map((l, i) => (
                <TableRow key={i}>
                  <TableCell sx={{ fontWeight: 600 }}>{l.label}</TableCell>
                  <TableCell align="right">
                    {qty(l.quantity)} {l.unit}
                    {l.quantity === 1 ? "" : "s"}
                  </TableCell>
                  <TableCell align="right">{money(l.client_rate)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>
                    {money(l.client_total)}
                  </TableCell>
                  <TableCell align="right">{money(l.vendor_rate)}</TableCell>
                  <TableCell align="right">{money(l.vendor_total)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow sx={{ "& td": { fontWeight: 700, color: "text.primary", fontSize: "0.875rem", borderBottom: 0 } }}>
                <TableCell colSpan={3}>
                  Total
                  {b.margin_pct != null && (
                    <Typography component="span" variant="body2" sx={{ ml: 1, color: "text.secondary" }}>
                      · {b.margin_pct}% margin
                    </Typography>
                  )}
                </TableCell>
                <TableCell align="right">{money(b.client_total)}</TableCell>
                <TableCell />
                <TableCell align="right">{money(b.vendor_total)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </Box>
      )}
    </Section>
  );
}

/* ── Hours ───────────────────────────────────────────────────────────── */

function EntryDialog({ open, onClose, items, entry, onSave }) {
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setForm(
      entry
        ? { rate_item_id: entry.rate_item_id, work_date: entry.work_date ?? "", people: entry.people, amount: entry.amount, notes: entry.notes ?? "" }
        : { rate_item_id: items[0]?.id ?? "", work_date: todayIso(), people: 1, amount: "", notes: "" },
    );
  }, [open, entry, items]);

  const item = items.find((i) => i.id === Number(form.rate_item_id));
  const hourly = item?.unit === "hour";
  const total = Number(form.people || 0) * Number(form.amount || 0);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await onSave({ ...form, people: Number(form.people), amount: form.amount, work_date: form.work_date || null });
      onClose();
    } catch (e) {
      setError(apiError(e, "Couldn't save the entry"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{entry ? "Edit entry" : hourly || !item ? "Log hours" : "Log a quantity"}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField select label={hourly ? "Role" : "Line"} value={form.rate_item_id ?? ""} onChange={set("rate_item_id")}>
            {items.map((i) => (
              <MenuItem key={i.id} value={i.id}>
                {i.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField type="date" label="Date" value={form.work_date ?? ""} onChange={set("work_date")} InputLabelProps={{ shrink: true }} />
          <Stack direction="row" spacing={1.5}>
            {hourly && (
              <TextField label="People" value={form.people ?? ""} onChange={set("people")} inputProps={{ inputMode: "numeric" }} sx={{ flex: 1 }} />
            )}
            <TextField
              label={hourly ? "Hours each" : `Quantity (${item?.unit ?? "unit"})`}
              value={form.amount ?? ""}
              onChange={set("amount")}
              autoFocus
              inputProps={{ inputMode: "decimal" }}
              InputProps={hourly ? { endAdornment: <InputAdornment position="end">h</InputAdornment> } : undefined}
              sx={{ flex: 1 }}
            />
          </Stack>
          {hourly && total > 0 && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {qty(total)} hours in total
            </Typography>
          )}
          <TextField label="Note" value={form.notes ?? ""} onChange={set("notes")} placeholder="Optional" inputProps={{ maxLength: 500 }} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={saving || !form.rate_item_id || !form.amount}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function Hours({ data, onChange, user }) {
  const items = data.rate_items.filter((i) => i.quantity_source === "entries" && i.active);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");
  const base = `/api/program-work-orders/${data.work_order_id}/entries`;
  const hourly = items.some((i) => i.unit === "hour");

  const save = async (body) => {
    const { data: out } = editing?.id
      ? await axios.patch(`${base}/${editing.id}`, { ...body, user_id: user?.id })
      : await axios.post(base, { ...body, user_id: user?.id });
    onChange(out);
  };
  const remove = async (e) => {
    try {
      const { data: out } = await axios.delete(`${base}/${e.id}`, { data: { user_id: user?.id } });
      onChange(out);
    } catch (err) {
      setError(apiError(err, "Couldn't delete the entry"));
    }
  };

  // Totals per line, for the summary chips
  const totals = useMemo(() => {
    const m = new Map();
    for (const e of data.entries) m.set(e.item, (m.get(e.item) ?? 0) + e.quantity);
    return [...m];
  }, [data.entries]);

  if (!items.length && !data.entries.length) return null;
  return (
    <Section
      title={hourly ? "Hours" : "Logged quantities"}
      subtitle={hourly ? "Logged by ops. People × hours each, per role and day." : "Logged by ops."}
      action={
        !data.locked && (
          <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({})} disabled={!items.length}>
            {hourly ? "Log hours" : "Log"}
          </Button>
        )
      }
    >
      {error && (
        <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError("")}>
          {error}
        </Alert>
      )}
      {totals.length > 0 && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
          {totals.map(([label, n]) => (
            <Chip key={label} size="small" label={`${label}: ${qty(n)}`} />
          ))}
        </Stack>
      )}
      {data.entries.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          Nothing logged yet.
        </Typography>
      ) : (
        <Box sx={{ overflowX: "auto" }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell>{hourly ? "Role" : "Line"}</TableCell>
                <TableCell align="right">{hourly ? "People × hours" : "Quantity"}</TableCell>
                <TableCell align="right">Total</TableCell>
                <TableCell>Note</TableCell>
                <TableCell>Logged by</TableCell>
                {!data.locked && <TableCell />}
              </TableRow>
            </TableHead>
            <TableBody>
              {data.entries.map((e) => (
                <TableRow key={e.id}>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>{fmtDay(e.work_date)}</TableCell>
                  <TableCell>{e.item}</TableCell>
                  <TableCell align="right">{entryQty(e)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600 }}>
                    {qty(e.quantity)} {e.unit === "hour" ? "h" : e.unit}
                  </TableCell>
                  <TableCell sx={{ color: "text.secondary", maxWidth: 240 }}>{e.notes ?? ""}</TableCell>
                  <TableCell sx={{ color: "text.secondary", whiteSpace: "nowrap" }}>{e.entered_by}</TableCell>
                  {!data.locked && (
                    <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                      <IconButton size="small" aria-label="Edit entry" onClick={() => setEditing(e)}>
                        <EditOutlinedIcon fontSize="small" />
                      </IconButton>
                      <IconButton size="small" aria-label="Delete entry" onClick={() => remove(e)}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
      <EntryDialog open={Boolean(editing)} onClose={() => setEditing(null)} items={items} entry={editing?.id ? editing : null} onSave={save} />
    </Section>
  );
}

/* ── Units ───────────────────────────────────────────────────────────── */

function AddUnitDialog({ open, onClose, data, onSave }) {
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) {
      setForm({ barcode: "", make: "", model: "", tonnage: "", location: "" });
      setError("");
    }
  }, [open]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await onSave(form);
      onClose();
    } catch (e) {
      setError(apiError(e, "Couldn't add the unit"));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Add a unit</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {error && <Alert severity="error">{error}</Alert>}
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            A unit found at the site that isn't on the work order. A barcode already at this site brings that unit back.
          </Typography>
          <TextField label="Barcode" value={form.barcode ?? ""} onChange={set("barcode")} autoFocus required inputProps={{ maxLength: 50 }} />
          {data.program.has_tonnage && (
            <TextField
              label="Tonnage"
              value={form.tonnage ?? ""}
              onChange={set("tonnage")}
              inputProps={{ inputMode: "decimal" }}
              InputProps={{ endAdornment: <InputAdornment position="end">tons</InputAdornment> }}
              helperText="Sets which line the unit bills under"
            />
          )}
          <Stack direction="row" spacing={1.5}>
            <TextField label="Make" value={form.make ?? ""} onChange={set("make")} sx={{ flex: 1 }} />
            <TextField label="Model" value={form.model ?? ""} onChange={set("model")} sx={{ flex: 1 }} />
          </Stack>
          <TextField label="Location" value={form.location ?? ""} onChange={set("location")} placeholder="Roof, northeast corner" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={saving || !form.barcode?.trim()}>
          {saving ? "Adding…" : "Add unit"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const EDIT_FIELDS = ["barcode", "tonnage", "make", "model", "serial_number", "manufacture_year", "location"];

/**
 * Fix a unit's details: barcode, tonnage, make, model, serial, year, location.
 * They're the unit's own, so they carry to later rounds too.
 */
function EditUnitDialog({ unit, data, onClose, onSave }) {
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState({ text: "", field: null });
  useEffect(() => {
    if (unit) {
      setForm(Object.fromEntries(EDIT_FIELDS.map((k) => [k, unit[k] == null ? "" : String(unit[k])])));
      setError({ text: "", field: null });
    }
  }, [unit]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const changed = unit ? EDIT_FIELDS.filter((k) => (form[k] ?? "").trim() !== (unit[k] == null ? "" : String(unit[k]))) : [];
  const save = async () => {
    setSaving(true);
    setError({ text: "", field: null });
    try {
      await onSave(Object.fromEntries(changed.map((k) => [k, form[k].trim()])));
      onClose();
    } catch (e) {
      setError({ text: apiError(e, "Couldn't save the unit"), field: e.response?.data?.field ?? null });
    } finally {
      setSaving(false);
    }
  };
  const field = (k) => ({ value: form[k] ?? "", onChange: set(k), error: error.field === k });
  return (
    <Dialog open={Boolean(unit)} onClose={saving ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>
        Edit unit <Box component="span" sx={{ fontFamily: "monospace" }}>{unit?.barcode}</Box>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {error.text && <Alert severity="error">{error.text}</Alert>}
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            These are the unit's own details, so a fix carries to later rounds too.
          </Typography>
          <TextField label="Barcode" {...field("barcode")} required inputProps={{ maxLength: 50 }} />
          {data.program.has_tonnage && (
            <TextField
              label="Tonnage"
              {...field("tonnage")}
              autoFocus={unit?.tonnage == null}
              inputProps={{ inputMode: "decimal" }}
              InputProps={{ endAdornment: <InputAdornment position="end">tons</InputAdornment> }}
              helperText="Sets which line the unit bills under"
            />
          )}
          <Stack direction="row" spacing={1.5}>
            <TextField label="Make" {...field("make")} sx={{ flex: 1 }} />
            <TextField label="Model" {...field("model")} sx={{ flex: 1 }} />
          </Stack>
          <Stack direction="row" spacing={1.5}>
            <TextField label="Serial number" {...field("serial_number")} sx={{ flex: 2 }} />
            <TextField label="Year" {...field("manufacture_year")} inputProps={{ inputMode: "numeric", maxLength: 4 }} sx={{ flex: 1 }} />
          </Stack>
          <TextField label="Location" {...field("location")} placeholder="Roof, northeast corner" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" onClick={save} disabled={saving || !changed.length || !form.barcode?.trim()}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function Units({ data, onChange, reload, user }) {
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState(null); // { anchor, unit }
  const [removing, setRemoving] = useState(null);
  const [reason, setReason] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [photosFor, setPhotosFor] = useState(null); // unit
  const [formFor, setFormFor] = useState(null); // unit record id
  const [photosChanged, setPhotosChanged] = useState(0); // reloads an open form
  const [editing, setEditing] = useState(null); // unit
  const [confirmDone, setConfirmDone] = useState(null); // { unit, missing }
  const base = `/api/program-work-orders/${data.work_order_id}/units`;

  const units = data.units;
  const counts = useMemo(() => {
    const c = { open: 0, complete: 0, removed: 0 };
    for (const u of units) c[u.status] += 1;
    return c;
  }, [units]);
  const counted = counts.open + counts.complete;
  const shown = units.filter(
    (u) =>
      (filter === "all" || u.status === filter) &&
      (!q.trim() || [u.barcode, u.make, u.model, u.serial_number, u.location].some((v) => v?.toLowerCase().includes(q.trim().toLowerCase()))),
  );

  const setStatus = async (unit, status, removed_reason, extra = {}) => {
    setError("");
    try {
      const { data: out } = await axios.patch(`${base}/${unit.id}`, { status, removed_reason, user_id: user?.id, ...extra });
      onChange(out);
      return true;
    } catch (e) {
      // Required answers or photos missing: ask before marking it done anyway.
      if (e.response?.status === 409 && e.response.data?.needs_confirm) {
        setConfirmDone({ unit, missing: e.response.data.missing ?? e.response.data.missing_photos ?? [] });
        return false;
      }
      setError(apiError(e, "Couldn't update the unit"));
      return false;
    }
  };

  return (
    <Section
      title={data.program.equipment_type ? `${data.program.equipment_type}s` : "Units"}
      subtitle={
        data.program.equipment_mode === "assessment"
          ? "The vendor registers each unit at the site."
          : "Every unit on file at the site. The vendor fills in each one's form in the portal and it completes on its own; click a unit's form to see their answers or fill in for them."
      }
      action={
        !data.locked && (
          <Button size="small" variant="outlined" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
            Add unit
          </Button>
        )
      }
    >
      {error && (
        <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError("")}>
          {error}
        </Alert>
      )}
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }}>
        <LinearProgress
          variant="determinate"
          value={counted ? (counts.complete / counted) * 100 : 0}
          color={counts.open ? "primary" : "success"}
          sx={{ flex: 1, height: 8, borderRadius: 4, maxWidth: 360 }}
        />
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {counts.complete} of {counted} done
        </Typography>
        {counts.removed > 0 && (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            · {counts.removed} removed
          </Typography>
        )}
      </Stack>

      {units.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          No units on file at this site yet. {data.program.vendors_can_add ? "The vendor adds them as they find them." : ""}
        </Typography>
      ) : (
        <>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ mb: 1 }}>
            <ToggleButtonGroup size="small" exclusive value={filter} onChange={(_, v) => v && setFilter(v)}>
              <ToggleButton value="all">All {units.length}</ToggleButton>
              <ToggleButton value="open">Open {counts.open}</ToggleButton>
              <ToggleButton value="complete">Done {counts.complete}</ToggleButton>
              {counts.removed > 0 && <ToggleButton value="removed">Removed {counts.removed}</ToggleButton>}
            </ToggleButtonGroup>
            {units.length > 8 && (
              <TextField
                size="small"
                placeholder="Barcode, make, model…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                sx={{ maxWidth: 280 }}
              />
            )}
          </Stack>
          <Box sx={{ overflowX: "auto" }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Barcode</TableCell>
                  <TableCell>Unit</TableCell>
                  {data.program.has_tonnage && <TableCell align="right">Tons</TableCell>}
                  <TableCell>Bills as</TableCell>
                  <TableCell>Status</TableCell>
                  {!data.locked && <TableCell />}
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((u) => (
                  <TableRow key={u.id} sx={{ opacity: u.status === "removed" ? 0.6 : 1 }}>
                    <TableCell sx={{ fontWeight: 700, fontFamily: "monospace" }}>{u.barcode}</TableCell>
                    <TableCell>
                      <Typography variant="body2">{[u.make, u.model].filter(Boolean).join(" ") || "—"}</Typography>
                      {u.location && (
                        <Typography variant="caption" sx={{ color: "text.secondary" }}>
                          {u.location}
                        </Typography>
                      )}
                    </TableCell>
                    {data.program.has_tonnage && (
                      <TableCell align="right">
                        {u.tonnage ??
                          (!data.locked && u.status !== "removed" ? (
                            <Button size="small" color="warning" onClick={() => setEditing(u)} sx={{ minWidth: 0, px: 0.75 }}>
                              Add
                            </Button>
                          ) : (
                            <Box component="span" sx={{ color: "warning.main" }}>?</Box>
                          ))}
                      </TableCell>
                    )}
                    <TableCell>{u.status === "removed" ? "—" : u.line ?? <Box component="span" sx={{ color: "warning.main" }}>Can't price yet</Box>}</TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <Tooltip title={u.status === "removed" ? u.removed_reason ?? "" : u.completed_at ? `Done ${fmtDay(u.completed_at)}` : ""}>
                          <Chip size="small" label={UNIT_STATUS[u.status]?.label ?? u.status} color={UNIT_STATUS[u.status]?.color ?? "default"} variant={u.status === "open" ? "outlined" : "filled"} />
                        </Tooltip>
                        {/* The form: how much is in, out of what's required. Opens the answers. */}
                        <Tooltip
                          title={
                            u.status === "removed"
                              ? "See the form"
                              : u.missing?.length
                                ? `Still needed: ${u.missing.join(", ")}`
                                : "Everything required is filled in"
                          }
                        >
                          <Chip
                            size="small"
                            variant="outlined"
                            icon={<AssignmentOutlinedIcon sx={{ fontSize: 16 }} />}
                            label={u.required ? `${u.done}/${u.required}` : "Form"}
                            color={u.status !== "removed" && u.missing?.length ? "warning" : "default"}
                            onClick={() => setFormFor(u.id)}
                            aria-label={`Form for ${u.barcode}`}
                          />
                        </Tooltip>
                      </Stack>
                      {u.last_updated_by && (
                        <Typography variant="caption" component="div" sx={{ color: "text.secondary", mt: 0.25 }}>
                          {lastChangeText(u.last_updated_by, u.last_updated)}
                        </Typography>
                      )}
                    </TableCell>
                    {!data.locked && (
                      <TableCell align="right">
                        <IconButton size="small" aria-label={`Actions for ${u.barcode}`} onClick={(e) => setMenu({ anchor: e.currentTarget, unit: u })}>
                          <MoreVertIcon fontSize="small" />
                        </IconButton>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
          {shown.length === 0 && (
            <Typography variant="body2" sx={{ color: "text.secondary", py: 1.5 }}>
              No units match.
            </Typography>
          )}
        </>
      )}

      <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => { setFormFor(menu.unit.id); setMenu(null); }}>Form…</MenuItem>
        <MenuItem onClick={() => { setPhotosFor(menu.unit); setMenu(null); }}>Photos…</MenuItem>
        {menu?.unit.status !== "removed" && (
          <MenuItem onClick={() => { setEditing(menu.unit); setMenu(null); }}>Edit details…</MenuItem>
        )}
        {menu?.unit.status === "open" && (
          <MenuItem onClick={() => { setStatus(menu.unit, "complete"); setMenu(null); }}>Mark done</MenuItem>
        )}
        {menu?.unit.status === "complete" && (
          <MenuItem onClick={() => { setStatus(menu.unit, "open"); setMenu(null); }}>Reopen</MenuItem>
        )}
        {menu?.unit.status !== "removed" && (
          <MenuItem onClick={() => { setRemoving(menu.unit); setReason(""); setMenu(null); }}>Remove from site…</MenuItem>
        )}
        {menu?.unit.status === "removed" && (
          <MenuItem onClick={() => { setStatus(menu.unit, "open"); setMenu(null); }}>Put back</MenuItem>
        )}
      </Menu>

      <EditUnitDialog
        unit={editing}
        data={data}
        onClose={() => setEditing(null)}
        onSave={async (changes) => {
          const { data: out } = await axios.patch(`${base}/${editing.id}/details`, { ...changes, user_id: user?.id });
          onChange(out);
        }}
      />

      {/* Form first, so the photos dialog opens on top of it. */}
      <UnitFormDialog
        workOrderId={data.work_order_id}
        unitId={formFor}
        onClose={() => setFormFor(null)}
        onChanged={reload}
        onPhotos={(unit) => setPhotosFor(unit)}
        refreshKey={photosChanged}
      />

      <UnitPhotosDialog
        workOrderId={data.work_order_id}
        unit={photosFor}
        open={Boolean(photosFor)}
        onClose={() => setPhotosFor(null)}
        onChanged={() => {
          reload();
          setPhotosChanged((n) => n + 1);
        }}
      />

      <Dialog open={Boolean(confirmDone)} onClose={() => setConfirmDone(null)} fullWidth maxWidth="xs">
        <DialogTitle>Mark {confirmDone?.unit.barcode} done with things missing?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 1 }}>
            Still needed: <strong>{confirmDone?.missing.join(", ")}</strong>.
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            If the vendor sent these another way, fill them in on the form first. The activity log notes what was missing.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setFormFor(confirmDone.unit.id);
              setConfirmDone(null);
            }}
          >
            Open form
          </Button>
          <Box sx={{ flex: 1 }} />
          <Button onClick={() => setConfirmDone(null)}>Cancel</Button>
          <Button
            variant="contained"
            color="warning"
            onClick={async () => {
              const u = confirmDone.unit;
              setConfirmDone(null);
              await setStatus(u, "complete", undefined, { confirm_incomplete: true });
            }}
          >
            Mark done
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(removing)} onClose={() => setRemoving(null)} fullWidth maxWidth="xs">
        <DialogTitle>Remove unit {removing?.barcode}?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            For a unit that's no longer at the site. It won't bill on this work order and won't be listed next round.
          </Typography>
          <TextField fullWidth label="Why" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Replaced, not at this site…" autoFocus inputProps={{ maxLength: 300 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRemoving(null)}>Cancel</Button>
          <Button
            color="warning"
            variant="contained"
            disabled={!reason.trim()}
            onClick={async () => {
              if (await setStatus(removing, "removed", reason.trim())) setRemoving(null);
            }}
          >
            Remove
          </Button>
        </DialogActions>
      </Dialog>

      <AddUnitDialog
        open={adding}
        onClose={() => setAdding(false)}
        data={data}
        onSave={async (form) => {
          const { data: out } = await axios.post(base, { ...form, user_id: user?.id });
          onChange(out);
        }}
      />
    </Section>
  );
}

/* ── The tab ─────────────────────────────────────────────────────────── */

export default function WorkOrderProgramTab({ workOrderId, vendorId }) {
  const { user } = useAuthenticatedUser();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const { data: d } = await axios.get(`/api/program-work-orders/${workOrderId}`);
      setData(d);
      setError("");
    } catch (e) {
      setError(apiError(e, "Couldn't load the program details"));
    }
  }, [workOrderId]);

  // Reload when the vendor changes: rates are per vendor on this work order.
  useEffect(() => {
    if (workOrderId) load();
  }, [workOrderId, vendorId, load]);
  useProgramChanges(workOrderId, setData);

  if (error && !data) {
    return (
      <Alert severity="error" action={<Button onClick={load}>Retry</Button>}>
        {error}
      </Alert>
    );
  }
  if (!data) return <Skeleton variant="rounded" height={260} />;

  return (
    <Stack spacing={2.5}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography sx={{ fontWeight: 700, fontSize: "1.15rem" }}>{data.program.name}</Typography>
        {data.program.category && <Chip size="small" label={data.program.category} />}
        {data.round && <Chip size="small" variant="outlined" label={`Round: ${data.round.name}${data.round.due_on ? ` · due ${fmtDay(data.round.due_on)}` : ""}`} />}
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {data.vendor ? `Vendor: ${data.vendor}` : "No vendor yet"}
        </Typography>
      </Stack>
      {data.locked && (
        <Alert severity="info" icon={<LockOutlinedIcon fontSize="small" />}>
          This work order is in finance, so its hours, units and lines are locked. Send it back to ops to change them.
        </Alert>
      )}
      <Section title="Rates" subtitle={ratesSubtitle(data)}>
        <ProgramRatesTable data={data} onChange={setData} />
      </Section>
      <Billing data={data} />
      <Hours data={data} onChange={setData} user={user} />
      {data.program.uses_equipment && <Units data={data} onChange={setData} reload={load} user={user} />}
    </Stack>
  );
}
