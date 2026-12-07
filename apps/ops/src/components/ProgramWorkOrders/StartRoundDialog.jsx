// components/ProgramWorkOrders/StartRoundDialog.jsx
//
// "Start a round": one work order per site for each program picked, in one
// go. Shows exactly what will be created (site, vendor, units on file)
// before anything is.
//
//   const [roundOpen, setRoundOpen] = useState(false);
//   <Button onClick={() => setRoundOpen(true)}>Start a round</Button>
//   <StartRoundDialog open={roundOpen} onClose={() => setRoundOpen(false)} onCreated={() => reloadWorkOrders()} />
import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  InputAdornment,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import useAuthenticatedUser from "../../*/hooks/useAuthenticatedUser";
import { apiError, fmtDay } from "./pwoUtils";

const EMPTY = { client: null, programIds: [], name: "", type: "", starts_on: "", due_on: "", notes: "", allSites: true, siteIds: [] };

export default function StartRoundDialog({ open, onClose, onCreated }) {
  const { user } = useAuthenticatedUser();
  const [step, setStep] = useState("setup"); // setup | preview | done
  const [options, setOptions] = useState(null);
  const [sites, setSites] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [siteQ, setSiteQ] = useState("");
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setStep("setup");
    setForm(EMPTY);
    setPreview(null);
    setResult(null);
    setError("");
    axios
      .get("/api/program-work-orders/round-options")
      .then(({ data }) => setOptions(data))
      .catch((e) => setError(apiError(e, "Couldn't load the programs")));
  }, [open]);

  useEffect(() => {
    setSites([]);
    if (!form.client) return;
    axios
      .get("/api/program-work-orders/round-sites", { params: { client_id: form.client.id } })
      .then(({ data }) => setSites(data))
      .catch((e) => setError(apiError(e, "Couldn't load the sites")));
  }, [form.client]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const programs = form.client?.programs ?? [];
  const shownSites = useMemo(() => {
    const t = siteQ.trim().toLowerCase();
    return t ? sites.filter((s) => `${s.store} ${s.place}`.toLowerCase().includes(t)) : sites;
  }, [sites, siteQ]);

  const body = () => ({
    client_id: form.client?.id,
    program_ids: form.programIds,
    ...(form.allSites ? {} : { site_ids: form.siteIds }),
  });
  const ready =
    form.client && form.programIds.length && form.name.trim() && form.type.trim() && form.due_on && (form.allSites || form.siteIds.length);

  const toPreview = async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await axios.post("/api/program-work-orders/rounds/preview", body());
      setPreview(data);
      setStep("preview");
    } catch (e) {
      setError(apiError(e, "Couldn't work out the round"));
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await axios.post("/api/program-work-orders/rounds", {
        ...body(),
        name: form.name.trim(),
        type: form.type.trim(),
        starts_on: form.starts_on || null,
        due_on: form.due_on,
        notes: form.notes.trim() || null,
        user_id: user?.id,
      });
      setResult(data);
      setStep("done");
      onCreated?.(data);
    } catch (e) {
      setError(apiError(e, "Couldn't create the round"));
    } finally {
      setBusy(false);
    }
  };

  const s = preview?.summary;
  const toggleSite = (id) =>
    set("siteIds", form.siteIds.includes(id) ? form.siteIds.filter((x) => x !== id) : [...form.siteIds, id]);

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="md">
      <DialogTitle>
        {step === "done" ? "Round created" : "Start a round"}
        {step === "preview" && (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {form.name} · {form.client?.client} · due {fmtDay(form.due_on)}
          </Typography>
        )}
      </DialogTitle>
      <DialogContent dividers>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        {step === "setup" && (
          <Stack spacing={2.25}>
            <Autocomplete
              options={options?.clients ?? []}
              getOptionLabel={(c) => c.client}
              value={form.client}
              onChange={(_, c) => setForm((f) => ({ ...f, client: c, programIds: (c?.programs ?? []).filter((p) => p.uses_rounds).map((p) => p.id), siteIds: [] }))}
              renderInput={(params) => <TextField {...params} label="Client" helperText="Clients with programs" autoFocus />}
            />
            {form.client && (
              <Box>
                <Typography variant="overline" sx={{ color: "text.secondary" }}>
                  Programs
                </Typography>
                <Stack>
                  {programs.map((p) => (
                    <FormControlLabel
                      key={p.id}
                      control={
                        <Checkbox
                          checked={form.programIds.includes(p.id)}
                          onChange={(e) => set("programIds", e.target.checked ? [...form.programIds, p.id] : form.programIds.filter((x) => x !== p.id))}
                        />
                      }
                      label={
                        <Typography variant="body2">
                          {p.name}
                          <Typography component="span" variant="caption" sx={{ color: "text.secondary", ml: 1 }}>
                            {p.uses_equipment ? (p.equipment_type ? `${p.equipment_type}s` : "Equipment") : "Hours"}
                            {p.uses_rounds ? "" : " · not usually run in rounds"}
                          </Typography>
                        </Typography>
                      }
                    />
                  ))}
                </Stack>
              </Box>
            )}
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
              <TextField label="Round name" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Spring 2027" sx={{ flex: 1 }} inputProps={{ maxLength: 100 }} />
              <Autocomplete
                freeSolo
                options={options?.types ?? []}
                inputValue={form.type}
                onInputChange={(_, v) => set("type", v)}
                sx={{ flex: 1 }}
                renderInput={(params) => <TextField {...params} label="Work order type" />}
              />
            </Stack>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
              <TextField type="date" label="Start" value={form.starts_on} onChange={(e) => set("starts_on", e.target.value)} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
              <TextField type="date" label="Due" value={form.due_on} onChange={(e) => set("due_on", e.target.value)} InputLabelProps={{ shrink: true }} required sx={{ flex: 1 }} />
            </Stack>
            <TextField label="Notes" value={form.notes} onChange={(e) => set("notes", e.target.value)} multiline minRows={2} placeholder="Optional" inputProps={{ maxLength: 1000 }} />

            {form.client && (
              <Box>
                <Typography variant="overline" sx={{ color: "text.secondary" }}>
                  Sites
                </Typography>
                <RadioGroup row value={form.allSites ? "all" : "some"} onChange={(e) => set("allSites", e.target.value === "all")}>
                  <FormControlLabel value="all" control={<Radio />} label={`All ${sites.length} sites`} />
                  <FormControlLabel value="some" control={<Radio />} label={`Pick sites${form.siteIds.length ? ` (${form.siteIds.length})` : ""}`} />
                </RadioGroup>
                {!form.allSites && (
                  <Paper variant="outlined" sx={{ mt: 1 }}>
                    <Stack direction="row" spacing={1} sx={{ p: 1 }}>
                      <TextField
                        size="small"
                        placeholder="Search sites"
                        value={siteQ}
                        onChange={(e) => setSiteQ(e.target.value)}
                        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                        sx={{ flex: 1 }}
                      />
                      <Button size="small" onClick={() => set("siteIds", [...new Set([...form.siteIds, ...shownSites.map((x) => x.id)])])}>
                        Select shown
                      </Button>
                      <Button size="small" onClick={() => set("siteIds", [])}>
                        Clear
                      </Button>
                    </Stack>
                    <List dense sx={{ maxHeight: 260, overflow: "auto", py: 0 }}>
                      {shownSites.map((x) => (
                        <ListItemButton key={x.id} onClick={() => toggleSite(x.id)} sx={{ py: 0 }}>
                          <ListItemIcon sx={{ minWidth: 36 }}>
                            <Checkbox edge="start" size="small" checked={form.siteIds.includes(x.id)} tabIndex={-1} disableRipple />
                          </ListItemIcon>
                          <ListItemText primary={x.store} secondary={x.place} />
                        </ListItemButton>
                      ))}
                    </List>
                  </Paper>
                )}
              </Box>
            )}
          </Stack>
        )}

        {step === "preview" && preview && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Chip color="primary" label={`${s.work_orders} work orders`} />
              {s.skipped > 0 && <Chip label={`${s.skipped} skipped`} />}
              {s.no_vendor > 0 && <Chip color="warning" label={`${s.no_vendor} without a vendor`} />}
              {s.no_units > 0 && <Chip variant="outlined" label={`${s.no_units} with no units on file`} />}
            </Stack>
            {s.no_lines.length > 0 && (
              <Alert severity="error">
                {s.no_lines.join(", ")} {s.no_lines.length === 1 ? "has" : "have"} no lines yet, so there'd be nothing to bill. Add its lines before starting the round.
              </Alert>
            )}
            {s.no_vendor > 0 && (
              <Alert severity="warning">
                For these, no single vendor has rates at the site. They'll be created without a vendor; assign one on each work order.
              </Alert>
            )}
            <Paper variant="outlined" sx={{ maxHeight: 380, overflow: "auto" }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>Site</TableCell>
                    {form.programIds.length > 1 && <TableCell>Program</TableCell>}
                    <TableCell>Vendor</TableCell>
                    <TableCell align="right">Units on file</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {preview.rows.map((r) => (
                    <TableRow key={`${r.program_id}-${r.site_id}`} sx={{ opacity: r.skip ? 0.5 : 1 }}>
                      <TableCell>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {r.site}
                        </Typography>
                        <Typography variant="caption" sx={{ color: "text.secondary" }}>
                          {r.skip ?? r.place}
                        </Typography>
                      </TableCell>
                      {form.programIds.length > 1 && <TableCell>{r.program}</TableCell>}
                      <TableCell>{r.vendor ?? <Box component="span" sx={{ color: "warning.main" }}>None yet</Box>}</TableCell>
                      <TableCell align="right">{r.units == null ? "—" : r.units}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          </Stack>
        )}

        {step === "done" && result && (
          <Stack spacing={1.5}>
            <Alert severity="success">
              Created {result.created.length} work orders in {result.round.name}.
              {result.no_vendor ? ` ${result.no_vendor} still need a vendor.` : ""}
            </Alert>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              They're on the work order list with the round's due date. Each one lists the units on file at its site.
            </Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {step === "setup" && (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="contained" onClick={toPreview} disabled={!ready || busy}>
              {busy ? "Working it out…" : "Review"}
            </Button>
          </>
        )}
        {step === "preview" && (
          <>
            <Button onClick={() => setStep("setup")} disabled={busy}>
              Back
            </Button>
            <Button variant="contained" onClick={create} disabled={busy || !s?.work_orders || s?.no_lines.length > 0}>
              {busy ? "Creating…" : `Create ${s?.work_orders ?? 0} work orders`}
            </Button>
          </>
        )}
        {step === "done" && (
          <Button variant="contained" onClick={onClose}>
            Done
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
