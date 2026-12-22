// pages/admin/tables/BulkAssignVpDialog.jsx — assign one VP to many client
// service lines at once (or send them back to the default VP).
//
// Narrow the list by service line, client name or "no VP yet", tick the
// lines (or tick all that are showing), pick the VP, Assign.
import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import InputAdornment from "@mui/material/InputAdornment";
import MenuItem from "@mui/material/MenuItem";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import SearchIcon from "@mui/icons-material/Search";
import VpPicker from "./VpPicker";

const keyOf = (clientId, lineId) => `${clientId}:${lineId}`;

export default function BulkAssignVpDialog({ open, onClose, clients, employees, byLine, defaultName, userId, onSaved }) {
  const [mode, setMode] = useState("assign"); // assign | clear
  const [vp, setVp] = useState(null);
  const [lineFilter, setLineFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [onlyEmpty, setOnlyEmpty] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setMode("assign");
    setVp(null);
    setLineFilter("all");
    setSearch("");
    setOnlyEmpty(false);
    setSelected(new Set());
    setError("");
  }, [open]);

  // Every client service line, flattened.
  const allRows = useMemo(
    () =>
      clients.flatMap((c) =>
        (c.service_lines ?? []).map((l) => ({
          key: keyOf(c.id, l.id),
          client_id: c.id,
          client: c.client,
          service_line_id: l.id,
          line: l.name,
          vp: byLine.get(keyOf(c.id, l.id)) ?? null,
        })),
      ),
    [clients, byLine],
  );
  const serviceLines = useMemo(() => {
    const m = new Map();
    allRows.forEach((r) => m.set(r.service_line_id, r.line));
    return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [allRows]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows
      .filter((r) => lineFilter === "all" || r.service_line_id === lineFilter)
      .filter((r) => !q || r.client.toLowerCase().includes(q))
      .filter((r) => !onlyEmpty || !r.vp || r.vp.terminated)
      .sort((a, b) => a.client.localeCompare(b.client) || a.line.localeCompare(b.line));
  }, [allRows, lineFilter, search, onlyEmpty]);

  const shownSelected = rows.filter((r) => selected.has(r.key)).length;
  const allShown = rows.length > 0 && shownSelected === rows.length;
  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      rows.forEach((r) => (allShown ? next.delete(r.key) : next.add(r.key)));
      return next;
    });
  const toggle = (key) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });

  const count = selected.size;
  const ready = count > 0 && (mode === "clear" || vp);
  const submit = async () => {
    if (!ready) return;
    setSaving(true);
    setError("");
    try {
      const lines = allRows.filter((r) => selected.has(r.key)).map((r) => ({ client_id: r.client_id, service_line_id: r.service_line_id }));
      const { data } = await axios.put("/api/client-vps/bulk", {
        employee_id: mode === "clear" ? null : vp.id,
        lines,
        user_id: userId,
      });
      onSaved(data);
    } catch (e) {
      setError(e?.response?.data?.error ?? "Couldn't save that. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const plural = (n) => `${n} line${n === 1 ? "" : "s"}`;

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="md">
      <DialogTitle>Bulk assign a VP</DialogTitle>
      <DialogContent>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2, pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}

          <Box sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
            <ToggleButtonGroup exclusive size="small" value={mode} onChange={(_, v) => v && setMode(v)}>
              <ToggleButton value="assign">Assign a VP</ToggleButton>
              <ToggleButton value="clear">Use the default</ToggleButton>
            </ToggleButtonGroup>
            {mode === "assign" ? (
              <VpPicker employees={employees} value={vp} onChange={setVp} label="VP" placeholder="Pick a VP" width={300} />
            ) : (
              <Typography sx={{ fontSize: "0.82rem", color: "text.secondary" }}>
                Clears the ticked lines so they use the default VP{defaultName ? ` (${defaultName})` : ""}.
              </Typography>
            )}
          </Box>

          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
            <TextField
              select
              size="small"
              label="Service line"
              value={lineFilter}
              onChange={(e) => setLineFilter(e.target.value)}
              sx={{ width: 200 }}
            >
              <MenuItem value="all">All service lines</MenuItem>
              {serviceLines.map((l) => (
                <MenuItem key={l.id} value={l.id}>
                  {l.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              placeholder="Search clients…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ width: 240 }}
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
            />
            <FormControlLabel
              control={<Switch size="small" checked={onlyEmpty} onChange={(e) => setOnlyEmpty(e.target.checked)} />}
              label={<Typography sx={{ fontSize: "0.82rem" }}>Only lines without a VP</Typography>}
            />
          </Box>

          <Box sx={{ border: (t) => `1px solid ${t.palette.divider}`, borderRadius: 2, overflow: "hidden" }}>
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: "42px 1.4fr 1fr 1.2fr",
                alignItems: "center",
                px: 1,
                py: 0.5,
                bgcolor: "action.hover",
                borderBottom: (t) => `1px solid ${t.palette.divider}`,
              }}
            >
              <Checkbox
                size="small"
                checked={allShown}
                indeterminate={shownSelected > 0 && !allShown}
                onChange={toggleAll}
                disabled={rows.length === 0}
                inputProps={{ "aria-label": "Select all showing" }}
              />
              {["Client", "Service line", "Current VP"].map((h) => (
                <Typography key={h} sx={{ fontSize: "0.7rem", fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: "text.secondary" }}>
                  {h}
                </Typography>
              ))}
            </Box>
            <Box sx={{ maxHeight: 340, overflow: "auto" }}>
              {rows.length === 0 ? (
                <Typography sx={{ p: 2, fontSize: "0.82rem", color: "text.disabled" }}>No client service lines match.</Typography>
              ) : (
                rows.map((r) => (
                  <Box
                    key={r.key}
                    onClick={() => toggle(r.key)}
                    sx={{
                      display: "grid",
                      gridTemplateColumns: "42px 1.4fr 1fr 1.2fr",
                      alignItems: "center",
                      px: 1,
                      cursor: "pointer",
                      borderBottom: (t) => `1px solid ${t.palette.divider}`,
                      bgcolor: selected.has(r.key) ? "action.selected" : "transparent",
                      "&:hover": { bgcolor: selected.has(r.key) ? "action.selected" : "action.hover" },
                    }}
                  >
                    <Checkbox size="small" checked={selected.has(r.key)} tabIndex={-1} inputProps={{ "aria-label": `${r.client} ${r.line}` }} />
                    <Typography sx={{ fontSize: "0.84rem", fontWeight: 500 }} noWrap>
                      {r.client}
                    </Typography>
                    <Typography sx={{ fontSize: "0.84rem" }} noWrap>
                      {r.line}
                    </Typography>
                    <Typography
                      noWrap
                      sx={{ fontSize: "0.82rem", color: !r.vp ? "text.disabled" : r.vp.terminated ? "warning.main" : "text.primary", fontStyle: r.vp ? "normal" : "italic" }}
                    >
                      {!r.vp ? `Default${defaultName ? ` (${defaultName})` : ""}` : r.vp.terminated ? `${r.vp.name} (left)` : r.vp.name}
                    </Typography>
                  </Box>
                ))
              )}
            </Box>
          </Box>
          <Typography sx={{ fontSize: "0.78rem", color: "text.secondary" }}>
            {count === 0 ? "Tick the lines to change." : `${plural(count)} ticked${count !== shownSelected ? ` (${shownSelected} showing)` : ""}.`}
          </Typography>
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={!ready || saving}
          startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}
        >
          {mode === "clear"
            ? `Use the default for ${plural(count)}`
            : vp
              ? `Assign ${vp.name} to ${plural(count)}`
              : `Assign to ${plural(count)}`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
