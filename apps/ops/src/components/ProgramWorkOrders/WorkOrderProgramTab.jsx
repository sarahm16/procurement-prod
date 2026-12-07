// components/ProgramWorkOrders/WorkOrderProgramTab.jsx
//
// The Program tab on a program work order: what it bills (quantity × rate,
// client and vendor), the hours ops logs, and the units at the site.
//
//   { label: "Program", content: <WorkOrderProgramTab workOrderId={workorder.id} /> }
//
// Show the tab only when the work order has a program (workorder.program_id
// from the detail route; see CHANGES.md).
import { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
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
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import useAuthenticatedUser from "../../*/hooks/useAuthenticatedUser";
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

function Units({ data, onChange, user }) {
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState(null); // { anchor, unit }
  const [removing, setRemoving] = useState(null);
  const [reason, setReason] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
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

  const setStatus = async (unit, status, removed_reason) => {
    setError("");
    try {
      const { data: out } = await axios.patch(`${base}/${unit.id}`, { status, removed_reason, user_id: user?.id });
      onChange(out);
      return true;
    } catch (e) {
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
          : "Every unit on file at the site. The vendor completes each one in the portal; ops can mark it here too."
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
                    {data.program.has_tonnage && <TableCell align="right">{u.tonnage ?? <Box component="span" sx={{ color: "warning.main" }}>?</Box>}</TableCell>}
                    <TableCell>{u.status === "removed" ? "—" : u.line ?? <Box component="span" sx={{ color: "warning.main" }}>Can't price yet</Box>}</TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <Tooltip title={u.status === "removed" ? u.removed_reason ?? "" : u.completed_at ? `Done ${fmtDay(u.completed_at)}` : ""}>
                          <Chip size="small" label={UNIT_STATUS[u.status]?.label ?? u.status} color={UNIT_STATUS[u.status]?.color ?? "default"} variant={u.status === "open" ? "outlined" : "filled"} />
                        </Tooltip>
                        {u.photos > 0 && (
                          <Tooltip title={`${u.photos} photo${u.photos === 1 ? "" : "s"}`}>
                            <PhotoCameraOutlinedIcon fontSize="small" sx={{ color: "text.secondary" }} />
                          </Tooltip>
                        )}
                      </Stack>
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

/* ── Rates ───────────────────────────────────────────────────────────── */

const FROM = { site: "this site", default: "default", all: "all sites" };

function Rates({ data, onChange, user }) {
  const items = data.rate_items.filter((i) => i.active);
  const saved = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i.vendor_rate == null ? "" : String(i.vendor_rate)])), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState(saved);
  const [allSites, setAllSites] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setDraft(saved), [saved]);

  const parse = (t) => {
    const v = String(t ?? "").replace(/[$,\s]/g, "");
    if (v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : NaN;
  };
  const changed = items.filter((i) => (draft[i.id] ?? "") !== (saved[i.id] ?? ""));
  const bad = items.some((i) => Number.isNaN(parse(draft[i.id])));
  const missingClient = items.filter((i) => i.client_rate == null);
  const missingVendor = items.filter((i) => i.vendor_rate == null);
  const editable = !data.locked && data.vendor_id;

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const { data: out } = await axios.put(`/api/program-work-orders/${data.work_order_id}/vendor-rates`, {
        rates: (allSites ? items : changed).map((i) => ({ rate_item_id: i.id, vendor_rate: parse(draft[i.id]) })),
        all_sites: allSites,
        user_id: user?.id,
      });
      onChange(out);
      setAllSites(false);
    } catch (e) {
      setError(apiError(e, "Couldn't save the rates"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section
      title="Rates"
      subtitle={
        data.vendor
          ? `What the client pays and what ${data.vendor} is paid, per line, at this site. The vendor agrees to these before going out; they go on the work order MSA.`
          : "What the client pays per line at this site. Assign a vendor to the work order to enter what they're paid."
      }
    >
      {error && (
        <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError("")}>
          {error}
        </Alert>
      )}
      {missingClient.length > 0 && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          No client rate at this site for {missingClient.map((i) => i.label).join(", ")}.
        </Alert>
      )}
      <Box sx={{ overflowX: "auto" }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Line</TableCell>
              <TableCell align="right">Client rate</TableCell>
              <TableCell align="right" sx={{ width: 220 }}>
                {data.vendor ? `${data.vendor} rate` : "Vendor rate"}
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {items.map((i) => (
              <TableRow key={i.id}>
                <TableCell>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {i.label}
                  </Typography>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    per {i.unit}
                  </Typography>
                </TableCell>
                <TableCell align="right">
                  {i.client_rate == null ? (
                    <Typography variant="body2" sx={{ color: "warning.main" }}>
                      Not set
                    </Typography>
                  ) : (
                    <>
                      {money(i.client_rate)}
                      <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                        {FROM[i.client_from]}
                      </Typography>
                    </>
                  )}
                </TableCell>
                <TableCell align="right">
                  {editable ? (
                    <TextField
                      size="small"
                      value={draft[i.id] ?? ""}
                      onChange={(e) => setDraft((d) => ({ ...d, [i.id]: e.target.value }))}
                      placeholder="Not set"
                      error={Number.isNaN(parse(draft[i.id]))}
                      helperText={i.vendor_from && (draft[i.id] ?? "") === (saved[i.id] ?? "") ? `Set for ${FROM[i.vendor_from]}` : " "}
                      FormHelperTextProps={{ sx: { textAlign: "right", mr: 0 } }}
                      InputProps={{
                        startAdornment: <InputAdornment position="start">$</InputAdornment>,
                        endAdornment: <InputAdornment position="end">/{i.unit}</InputAdornment>,
                      }}
                      inputProps={{ inputMode: "decimal", "aria-label": `${i.label} vendor rate`, style: { textAlign: "right" } }}
                      sx={{ width: 200 }}
                    />
                  ) : i.vendor_rate == null ? (
                    <Typography variant="body2" sx={{ color: data.vendor ? "warning.main" : "text.secondary" }}>
                      {data.vendor ? "Not set" : "—"}
                    </Typography>
                  ) : (
                    <>
                      {money(i.vendor_rate)}
                      <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                        {FROM[i.vendor_from]}
                      </Typography>
                    </>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
      {editable && (
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1} alignItems={{ sm: "center" }} sx={{ mt: 1.5 }}>
          <Typography variant="body2" sx={{ color: missingVendor.length ? "warning.main" : "text.secondary", flex: 1 }}>
            {missingVendor.length
              ? `The MSA can't go out until every line has a vendor rate (${missingVendor.length} to go).`
              : "Every line has a vendor rate."}
          </Typography>
          {(changed.length > 0 || allSites) && (
            <>
              <Tooltip title={`Saves these as ${data.vendor}'s rates at every site in this program, instead of just this one`}>
                <FormControlLabel
                  control={<Checkbox size="small" checked={allSites} onChange={(e) => setAllSites(e.target.checked)} />}
                  label={<Typography variant="body2">Use at all their sites</Typography>}
                />
              </Tooltip>
              <Button size="small" onClick={() => { setDraft(saved); setAllSites(false); }} disabled={saving}>
                Cancel
              </Button>
              <Button size="small" variant="contained" onClick={save} disabled={saving || bad}>
                {saving ? "Saving…" : "Save rates"}
              </Button>
            </>
          )}
        </Stack>
      )}
    </Section>
  );
}

/* ── The tab ─────────────────────────────────────────────────────────── */

export default function WorkOrderProgramTab({ workOrderId }) {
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

  useEffect(() => {
    if (workOrderId) load();
  }, [workOrderId, load]);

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
      <Rates data={data} onChange={setData} user={user} />
      <Billing data={data} />
      <Hours data={data} onChange={setData} user={user} />
      {data.program.uses_equipment && <Units data={data} onChange={setData} user={user} />}
    </Stack>
  );
}
