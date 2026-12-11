// src/pages/WorkOrder/equipment/EquipmentTab.jsx — the units on a program work
// order, like the old portal's Equipment tab: progress at the top, Scan and
// Add, search, and a card per unit. Scanning a barcode opens that unit; a
// barcode that isn't on the work order is added (if the program allows it).
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  LinearProgress,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import QrCodeScannerIcon from "@mui/icons-material/QrCodeScanner";
import AddIcon from "@mui/icons-material/Add";
import SearchIcon from "@mui/icons-material/Search";
import ClearIcon from "@mui/icons-material/Clear";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import Inventory2OutlinedIcon from "@mui/icons-material/Inventory2Outlined";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { errorMessage } from "@sarlacc/portal";
import api from "../../../api";
import BarcodeScannerModal from "./BarcodeScannerModal";
import UnitForm from "./UnitForm";

function UnitCard({ unit, onOpen }) {
  const done = unit.status === "complete";
  const name = [unit.make, unit.model].filter(Boolean).join(" ");
  return (
    <Card variant="outlined" sx={{ borderColor: done ? "success.light" : "divider" }}>
      <CardActionArea onClick={onOpen} sx={{ p: 1.5, display: "flex", alignItems: "center", gap: 1.5 }}>
        <Box
          sx={{
            width: 44,
            height: 44,
            borderRadius: "50%",
            flexShrink: 0,
            display: "grid",
            placeItems: "center",
            bgcolor: done ? "success.main" : "action.hover",
            color: done ? "success.contrastText" : "text.secondary",
          }}
        >
          {done ? <CheckCircleIcon /> : <Inventory2OutlinedIcon />}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 700, fontFamily: "monospace", fontSize: "1rem" }}>{unit.barcode}</Typography>
          <Typography variant="body2" sx={{ color: "text.secondary" }} noWrap>
            {[name || "Details not filled in yet", unit.tonnage != null ? `${unit.tonnage} tons` : null, unit.location].filter(Boolean).join(" · ")}
          </Typography>
          {!done && (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 0.75 }}>
              <LinearProgress
                variant="determinate"
                value={unit.required ? (unit.done / unit.required) * 100 : 0}
                sx={{ flex: 1, maxWidth: 160, height: 6, borderRadius: 3 }}
              />
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                {unit.done} of {unit.required}
              </Typography>
            </Box>
          )}
        </Box>
        <Chip
          size="small"
          label={done ? "Complete" : unit.done ? "In progress" : "Not started"}
          color={done ? "success" : "default"}
          variant={done ? "filled" : "outlined"}
        />
        <ChevronRightIcon sx={{ color: "text.disabled" }} />
      </CardActionArea>
    </Card>
  );
}

export default function EquipmentTab({ wo, onUnitsChange }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState(null); // record id
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState(null); // { severity, text }
  const [adding, setAdding] = useState(null); // barcode waiting for "add it?", or "" to type one
  const [addText, setAddText] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `/work-orders/${wo.id}/units`;

  const load = useCallback(async () => {
    try {
      const { data: d } = await api.get(base);
      setData(d);
      setError("");
      return d;
    } catch (e) {
      setError(errorMessage(e, "Couldn't load the units."));
      return null;
    }
  }, [base]);
  useEffect(() => {
    load();
  }, [load]);

  const units = data?.units ?? [];
  const done = units.filter((u) => u.status === "complete").length;
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return units
      .filter((u) => filter === "all" || (filter === "open" ? u.status !== "complete" : u.status === "complete"))
      .filter((u) => !q || [u.barcode, u.make, u.model, u.serial_number, u.location].some((v) => v?.toLowerCase().includes(q)));
  }, [units, search, filter]);

  /** A unit was saved in the form: update its card, and the page's counts. */
  const unitSaved = (unit) => {
    setData((d) => (d ? { ...d, units: d.units.map((u) => (u.id === unit.id ? { ...u, ...unit } : u)) } : d));
    onUnitsChange?.();
  };

  const addUnit = async (barcode) => {
    setBusy(true);
    setNotice(null);
    try {
      const { data: r } = await api.post(base, { barcode });
      await load();
      onUnitsChange?.();
      setOpen(r.record_id);
    } catch (e) {
      setNotice({ severity: "error", text: errorMessage(e, "Couldn't add the unit.") });
    } finally {
      setBusy(false);
      setAdding(null);
    }
  };

  /** Add from the dialog: a barcode already here just opens that unit. */
  const submitAdd = () => {
    const code = (adding || addText).trim();
    if (!code) return;
    const known = units.find((u) => u.barcode.toLowerCase() === code.toLowerCase());
    if (known) {
      setAdding(null);
      setOpen(known.id);
    } else addUnit(code);
  };

  /** A scanned or typed barcode: open the unit, or offer to add it. */
  const found = (barcode) => {
    const unit = units.find((u) => u.barcode.toLowerCase() === barcode.toLowerCase());
    if (unit) return setOpen(unit.id);
    if (data?.can_add) return setAdding(barcode);
    setNotice({
      severity: "warning",
      text: `${barcode} isn't on this work order. If it's a unit we should service, message our team.`,
    });
  };

  if (error && !data) {
    return (
      <Alert severity="error" action={<Button onClick={load}>Retry</Button>}>
        {error}
      </Alert>
    );
  }
  if (!data) {
    return (
      <Box sx={{ py: 8, display: "flex", justifyContent: "center" }}>
        <CircularProgress size={28} />
      </Box>
    );
  }

  const pct = units.length ? Math.round((done / units.length) * 100) : 0;
  return (
    <Stack spacing={2}>
      <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1.5, flexWrap: "wrap" }}>
          <Box sx={{ flex: 1, minWidth: 180 }}>
            <Typography sx={{ fontWeight: 800, fontSize: "1.15rem" }}>{data.program.equipment_type ? `${data.program.equipment_type}s` : "Equipment"}</Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {data.form ?? data.program.name}
            </Typography>
          </Box>
          <Box sx={{ display: "flex", gap: 3 }}>
            <Box sx={{ textAlign: "center" }}>
              <Typography sx={{ fontWeight: 800, fontSize: "1.6rem", lineHeight: 1.1 }}>{units.length}</Typography>
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                Total
              </Typography>
            </Box>
            <Box sx={{ textAlign: "center" }}>
              <Typography sx={{ fontWeight: 800, fontSize: "1.6rem", lineHeight: 1.1, color: "success.main" }}>{done}</Typography>
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                Complete
              </Typography>
            </Box>
          </Box>
        </Box>
        {units.length > 0 && (
          <Box sx={{ mt: 1.5 }}>
            <Box sx={{ display: "flex", justifyContent: "space-between", mb: 0.5 }}>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                Overall progress
              </Typography>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {pct}%
              </Typography>
            </Box>
            <LinearProgress variant="determinate" value={pct} color={pct === 100 ? "success" : "primary"} sx={{ height: 8, borderRadius: 4 }} />
          </Box>
        )}
        {data.locked_reason ? (
          <Alert severity="info" sx={{ mt: 2 }}>
            {data.locked_reason}
          </Alert>
        ) : (
          <Stack direction="row" spacing={1} sx={{ mt: 2, "& .MuiButton-root": { whiteSpace: "nowrap" } }}>
            <Button fullWidth size="large" variant="contained" startIcon={<QrCodeScannerIcon />} onClick={() => setScanning(true)}>
              Scan
              <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
                &nbsp;barcode
              </Box>
            </Button>
            {data.can_add && (
              <Button
              fullWidth
              size="large"
              variant="outlined"
              startIcon={<AddIcon />}
              onClick={() => {
                setAddText("");
                setAdding("");
              }}
              disabled={busy}
            >
                Add unit
              </Button>
            )}
          </Stack>
        )}
      </Paper>

      {notice && (
        <Alert severity={notice.severity} onClose={() => setNotice(null)}>
          {notice.text}
        </Alert>
      )}

      {units.length > 0 && (
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "center" }}>
          <TextField
            placeholder="Search barcode, make, model, serial…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ flex: "1 1 220px", bgcolor: "background.paper" }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon />
                  </InputAdornment>
                ),
                endAdornment: search ? (
                  <InputAdornment position="end">
                    <IconButton size="small" edge="end" aria-label="Clear search" onClick={() => setSearch("")}>
                      <ClearIcon />
                    </IconButton>
                  </InputAdornment>
                ) : null,
              },
            }}
          />
          <ToggleButtonGroup
            exclusive
            size="small"
            value={filter}
            onChange={(_, v) => v && setFilter(v)}
            sx={{ bgcolor: "background.paper", "& .MuiToggleButton-root": { textTransform: "none", fontWeight: 600, px: 1.5 } }}
          >
            <ToggleButton value="all">All {units.length}</ToggleButton>
            <ToggleButton value="open">To do {units.length - done}</ToggleButton>
            <ToggleButton value="done">Done {done}</ToggleButton>
          </ToggleButtonGroup>
        </Box>
      )}

      {units.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 5, textAlign: "center" }}>
          <Inventory2OutlinedIcon sx={{ fontSize: 56, color: "text.disabled", mb: 1 }} />
          <Typography sx={{ fontWeight: 700 }}>No units yet</Typography>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {data.vendors_can_add ? "Scan each unit's barcode as you find it on site." : "Our team hasn't listed any units on this work order."}
          </Typography>
        </Paper>
      ) : shown.length === 0 ? (
        <Typography sx={{ color: "text.secondary", textAlign: "center", py: 3 }}>No units match.</Typography>
      ) : (
        <Stack spacing={1}>
          {shown.map((u) => (
            <UnitCard key={u.id} unit={u} onOpen={() => setOpen(u.id)} />
          ))}
        </Stack>
      )}

      <BarcodeScannerModal open={scanning} onClose={() => setScanning(false)} onScan={found} />

      <Dialog open={adding != null} onClose={() => !busy && setAdding(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{adding ? `Add unit ${adding}?` : "Add a unit"}</DialogTitle>
        <DialogContent>
          {adding ? (
            <Typography variant="body2">It isn't on this work order yet. Add it if you found it on site, then fill in its form.</Typography>
          ) : (
            <TextField
              autoFocus
              fullWidth
              label="Barcode"
              sx={{ mt: 1 }}
              value={addText}
              onChange={(e) => setAddText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submitAdd()}
              slotProps={{ htmlInput: { maxLength: 50 } }}
              helperText="The number on the barcode sticker. Or close this and use Scan barcode."
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAdding(null)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="contained" disabled={busy || !(adding || addText.trim())} onClick={submitAdd}>
            {busy ? <CircularProgress size={18} color="inherit" /> : "Add unit"}
          </Button>
        </DialogActions>
      </Dialog>

      {open && <UnitForm workOrderId={wo.id} recordId={open} onClose={() => setOpen(null)} onSaved={unitSaved} />}
    </Stack>
  );
}
