// components/ProgramWorkOrders/ProgramRates.jsx
//
// A program work order's rates: the client rate at this site for each line,
// and the vendor's rate on this work order, which can be typed in here.
//
// Shown in two places, which stay in step: the Scope & Pricing card on the
// Details tab (the default export) and the Program tab (ProgramRatesTable).
// A save in either one updates the other.
//
//   // Scope & Pricing card, in place of the services table on a program work order
//   {details.program_id ? (
//     <ProgramRates workOrderId={Number(id)} vendorId={details.vendor_id} />
//   ) : (
//     /* your services / client price / vendor price table */
//   )}
//
// Pass vendorId so the rates reload when the vendor on the work order changes:
// a new vendor starts with no rates on this work order.
import { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  InputAdornment,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import useAuthenticatedUser from "../../*/hooks/useAuthenticatedUser";
import { apiError, money } from "./pwoUtils";

/* ── Keeping the two places in step ──────────────────────────────────── */

const CHANGED = "program-work-order-changed";

/** Tell every program view on the page that this work order's data changed. */
export function announceProgramChange(data) {
  if (!data?.work_order_id) return;
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: data }));
}

/** Calls onData with the fresh data whenever another view saves this work order. */
export function useProgramChanges(workOrderId, onData) {
  useEffect(() => {
    const handler = (e) => {
      if (Number(e.detail?.work_order_id) === Number(workOrderId))
        onData(e.detail);
    };
    window.addEventListener(CHANGED, handler);
    return () => window.removeEventListener(CHANGED, handler);
  }, [workOrderId, onData]);
}

/**
 * Loads GET /api/program-work-orders/:woId and keeps it current: reloads when
 * the vendor changes (rates are per vendor on the work order) and picks up
 * saves made anywhere else on the page. Pass a null workOrderId to skip it,
 * e.g. on a standard work order.
 */
export function useProgramWorkOrder(workOrderId, vendorId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!workOrderId) return;
    try {
      const { data: d } = await axios.get(
        `/api/program-work-orders/${workOrderId}`,
      );
      setData(d);
      setError("");
    } catch (e) {
      setError(apiError(e, "Couldn't load the program rates"));
    }
  }, [workOrderId]);

  useEffect(() => {
    if (workOrderId) load();
    else setData(null);
  }, [workOrderId, vendorId, load]);
  useProgramChanges(workOrderId, setData);

  return { data, setData, error, load };
}

/** How many of the program's lines have a vendor rate on this work order. */
export function vendorRateProgress(data) {
  const items = (data?.rate_items ?? []).filter((i) => i.active);
  const set = items.filter((i) => i.vendor_rate != null).length;
  return {
    set,
    total: items.length,
    complete:
      Boolean(data?.vendor_id) && items.length > 0 && set === items.length,
  };
}

/* ── The table ───────────────────────────────────────────────────────── */

const FROM = { site: "this site", default: "default" };

export function ratesSubtitle(data) {
  return data.vendor
    ? `What the client pays at this site, and what ${data.vendor} is paid on this work order. The vendor agrees to their rates before going out; they go on the work order MSA. They're for this work order only: the next round starts blank.`
    : "What the client pays per line at this site. Assign a vendor to the work order to enter what they're paid.";
}

const parse = (t) => {
  const v = String(t ?? "").replace(/[$,\s]/g, "");
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};

/**
 * The rates table with its save bar. `data` is the GET /api/program-work-orders/:woId
 * response; onChange gets the response after a save.
 */
export function ProgramRatesTable({ data, onChange }) {
  const { user } = useAuthenticatedUser();
  const items = data.rate_items.filter((i) => i.active);
  const saved = useMemo(
    () =>
      Object.fromEntries(
        items.map((i) => [
          i.id,
          i.vendor_rate == null ? "" : String(i.vendor_rate),
        ]),
      ),
    [data],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setDraft(saved), [saved]);

  const changed = items.filter(
    (i) => (draft[i.id] ?? "") !== (saved[i.id] ?? ""),
  );
  const bad = items.some((i) => Number.isNaN(parse(draft[i.id])));
  const missingClient = items.filter((i) => i.client_rate == null);
  const missingVendor = items.filter((i) => i.vendor_rate == null);
  const editable = !data.locked && data.vendor_id;

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const { data: out } = await axios.put(
        `/api/program-work-orders/${data.work_order_id}/vendor-rates`,
        {
          rates: changed.map((i) => ({
            rate_item_id: i.id,
            vendor_rate: parse(draft[i.id]),
          })),
          user_id: user?.id,
        },
      );
      onChange(out);
      announceProgramChange(out);
    } catch (e) {
      setError(apiError(e, "Couldn't save the rates"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {error && (
        <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError("")}>
          {error}
        </Alert>
      )}
      {missingClient.length > 0 && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          No client rate at this site for{" "}
          {missingClient.map((i) => i.label).join(", ")}.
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
                  <Typography
                    variant="caption"
                    sx={{ color: "text.secondary" }}
                  >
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
                      <Typography
                        variant="caption"
                        sx={{ color: "text.secondary", display: "block" }}
                      >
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
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, [i.id]: e.target.value }))
                      }
                      placeholder="Not set"
                      error={Number.isNaN(parse(draft[i.id]))}
                      InputProps={{
                        startAdornment: (
                          <InputAdornment position="start">$</InputAdornment>
                        ),
                        endAdornment: (
                          <InputAdornment position="end">
                            /{i.unit}
                          </InputAdornment>
                        ),
                      }}
                      inputProps={{
                        inputMode: "decimal",
                        "aria-label": `${i.label} vendor rate`,
                        style: { textAlign: "right" },
                      }}
                      sx={{ width: 200 }}
                    />
                  ) : i.vendor_rate == null ? (
                    <Typography
                      variant="body2"
                      sx={{
                        color: data.vendor ? "warning.main" : "text.secondary",
                      }}
                    >
                      {data.vendor ? "Not set" : "—"}
                    </Typography>
                  ) : (
                    money(i.vendor_rate)
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
      {editable && (
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          alignItems={{ sm: "center" }}
          sx={{ mt: 1.5 }}
        >
          <Typography
            variant="body2"
            sx={{
              color: missingVendor.length ? "warning.main" : "text.secondary",
              flex: 1,
            }}
          >
            {missingVendor.length
              ? `The MSA can't go out until every line has a vendor rate (${missingVendor.length} to go).`
              : "Every line has a vendor rate."}
          </Typography>
          {changed.length > 0 && (
            <>
              <Button
                size="small"
                onClick={() => setDraft(saved)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button
                size="small"
                variant="contained"
                onClick={save}
                disabled={saving || bad}
              >
                {saving ? "Saving…" : "Save rates"}
              </Button>
            </>
          )}
        </Stack>
      )}
    </>
  );
}

/* ── For the Scope & Pricing card ────────────────────────────────────── */

/**
 * Loads the work order's program and shows its rates. No card of its own: it
 * sits inside yours. `dense` drops the title and uses a one-line note, for a
 * card that already has its own heading (Scope & Pricing).
 */
export default function ProgramRates({ workOrderId, vendorId, dense = false }) {
  const { data, setData, error, load } = useProgramWorkOrder(
    workOrderId,
    vendorId,
  );

  if (error && !data) {
    return (
      <Alert severity="error" action={<Button onClick={load}>Retry</Button>}>
        {error}
      </Alert>
    );
  }
  if (!data) return <Skeleton variant="rounded" height={160} />;

  return (
    <Box>
      {dense ? (
        <Typography
          sx={{ fontSize: "0.75rem", color: "text.secondary", mb: 1 }}
        >
          {data.program.name}: the client's rate at this site
          {data.vendor
            ? `, and ${data.vendor}'s rate on this work order. Their rates go on the work order MSA.`
            : ". Assign a vendor to enter their rates."}
        </Typography>
      ) : (
        <>
          <Typography sx={{ fontWeight: 700 }}>
            {data.program.name} rates
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", mb: 1.5 }}>
            {ratesSubtitle(data)}
          </Typography>
        </>
      )}
      {data.locked && (
        <Alert
          severity="info"
          icon={<LockOutlinedIcon fontSize="small" />}
          sx={{ mb: 1.5 }}
        >
          In finance: the rates are locked. Send it back to ops to change them.
        </Alert>
      )}
      <ProgramRatesTable data={data} onChange={setData} />
    </Box>
  );
}
