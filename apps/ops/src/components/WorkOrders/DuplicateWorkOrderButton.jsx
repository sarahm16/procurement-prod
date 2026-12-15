// components/WorkOrders/DuplicateWorkOrderButton.jsx
//
// "Duplicate" on a work order: a labeled button (styled like the header's
// Send to Finance) that opens a dialog to set the new
// start and due dates, choose whether to keep the vendor, and see what comes
// over. Then it offers to open the new work order.
//
//   <DuplicateWorkOrderButton workOrderId={Number(id)} />
//
// Put it in the work order page's header actions, where the old app had it.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Skeleton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import ContentCopy from "@mui/icons-material/ContentCopy";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RemoveCircleOutlineIcon from "@mui/icons-material/RemoveCircleOutline";
import TaskAltIcon from "@mui/icons-material/TaskAlt";
import useAuthenticatedUser from "../../*/hooks/useAuthenticatedUser";

const DAY = 86400000;
const ymd = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Start today; due as many days later as the original had, else a week. */
function defaultDates(p) {
  const span =
    p?.start_date && p?.due_date
      ? Math.max(
          0,
          Math.round((new Date(p.due_date) - new Date(p.start_date)) / DAY),
        )
      : 7;
  const today = new Date();
  return { start: ymd(today), due: ymd(today.getTime() + span * DAY) };
}

function Line({ yes, children }) {
  return (
    <Stack direction="row" spacing={1} alignItems="flex-start">
      {yes ? (
        <CheckCircleIcon
          sx={{ fontSize: 18, color: "success.main", mt: "2px" }}
        />
      ) : (
        <RemoveCircleOutlineIcon
          sx={{ fontSize: 18, color: "text.disabled", mt: "2px" }}
        />
      )}
      <Typography
        variant="body2"
        sx={{ color: yes ? "text.primary" : "text.secondary" }}
      >
        {children}
      </Typography>
    </Stack>
  );
}

export default function DuplicateWorkOrderButton({ workOrderId }) {
  const navigate = useNavigate();
  const { user } = useAuthenticatedUser();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [start, setStart] = useState("");
  const [due, setDue] = useState("");
  const [keepVendor, setKeepVendor] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState(null);

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setCreated(null);
    setError("");
    setKeepVendor(false);
    axios
      .get(`/api/workorders/${workOrderId}/duplicate`)
      .then(({ data }) => {
        setPreview(data);
        const d = defaultDates(data);
        setStart(d.start);
        setDue(d.due);
      })
      .catch((e) =>
        setError(e?.response?.data?.error ?? "Couldn't load the work order."),
      );
  }, [open, workOrderId]);

  const duplicate = async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await axios.post(
        `/api/workorders/${workOrderId}/duplicate`,
        {
          start_date: start || null,
          due_date: due,
          keep_vendor: keepVendor,
          user_id: user?.id,
          created_by_email: user?.email,
        },
      );
      setCreated(data);
    } catch (e) {
      setError(
        e?.response?.data?.error ?? "Couldn't duplicate the work order.",
      );
    } finally {
      setBusy(false);
    }
  };

  const p = preview;
  const badDates = start && due && start > due;

  return (
    <>
      <Tooltip title="Make a new work order from this one">
        <Button
          size="small"
          variant="outlined"
          startIcon={<ContentCopy sx={{ fontSize: "16px !important" }} />}
          onClick={() => setOpen(true)}
          sx={{ whiteSpace: "nowrap" }}
        >
          Duplicate
        </Button>
      </Tooltip>

      <Dialog
        open={open}
        onClose={() => !busy && setOpen(false)}
        fullWidth
        maxWidth="xs"
      >
        {created ? (
          <>
            <DialogContent sx={{ textAlign: "center", pt: 4 }}>
              <TaskAltIcon
                sx={{ fontSize: 48, color: "success.main", mb: 1 }}
              />
              <Typography sx={{ fontWeight: 700, fontSize: "1.1rem" }}>
                Created {created.work_order_number}
              </Typography>
              <Typography
                variant="body2"
                sx={{ color: "text.secondary", mt: 0.5 }}
              >
                {keepVendor
                  ? "The vendor is on it, but it isn't released to them yet and needs its own MSA."
                  : "It has no vendor yet, ready for sourcing."}
                {created.parent_dropped &&
                  " Its parent is in finance, so the copy stands on its own."}
              </Typography>
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2, justifyContent: "center" }}>
              <Button onClick={() => setOpen(false)}>Stay here</Button>
              <Button
                variant="contained"
                onClick={() => {
                  setOpen(false);
                  navigate(`/workorders/${created.id}`);
                }}
              >
                Open {created.work_order_number}
              </Button>
            </DialogActions>
          </>
        ) : (
          <>
            <DialogTitle sx={{ pb: 0.5 }}>
              Duplicate work order
              {p && (
                <Typography
                  variant="body2"
                  sx={{ color: "text.secondary", fontFamily: "monospace" }}
                >
                  Copying {p.work_order_number}
                </Typography>
              )}
            </DialogTitle>
            <DialogContent>
              {!p ? (
                error ? (
                  <Alert severity="error" sx={{ mt: 1 }}>
                    {error}
                  </Alert>
                ) : (
                  <Skeleton variant="rounded" height={220} sx={{ mt: 1 }} />
                )
              ) : (
                <Stack spacing={2} sx={{ pt: 1.5 }}>
                  <Stack direction="row" spacing={1.5}>
                    <TextField
                      type="date"
                      label="Start date"
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                      InputLabelProps={{ shrink: true }}
                      size="small"
                      fullWidth
                    />
                    <TextField
                      type="date"
                      label="Due date"
                      value={due}
                      onChange={(e) => setDue(e.target.value)}
                      InputLabelProps={{ shrink: true }}
                      size="small"
                      fullWidth
                      required
                      error={Boolean(badDates)}
                      helperText={badDates ? "Before the start date" : " "}
                    />
                  </Stack>

                  {p.vendor && (
                    <Box
                      sx={{
                        border: 1,
                        borderColor: "divider",
                        borderRadius: 1.5,
                        px: 1.5,
                        py: 0.5,
                      }}
                    >
                      <FormControlLabel
                        control={
                          <Checkbox
                            checked={keepVendor}
                            onChange={(e) => setKeepVendor(e.target.checked)}
                          />
                        }
                        label={
                          <Box>
                            <Typography
                              variant="body2"
                              sx={{ fontWeight: 600 }}
                            >
                              Keep {p.vendor.company} as the vendor
                            </Typography>
                            <Typography
                              variant="caption"
                              sx={{ color: "text.secondary" }}
                            >
                              Brings their prices too. Still needs a new MSA and
                              releasing to the portal.
                            </Typography>
                          </Box>
                        }
                      />
                    </Box>
                  )}

                  <Box>
                    <Typography
                      variant="overline"
                      sx={{ color: "text.secondary", lineHeight: 2 }}
                    >
                      What comes over
                    </Typography>
                    <Stack spacing={0.75}>
                      <Line yes>Site, type, priority and scope of work</Line>
                      {p.program ? (
                        <Line yes>
                          The {p.program.name} program, with the site's units
                          listed fresh
                        </Line>
                      ) : (
                        <Line yes={p.services > 0}>
                          {p.services
                            ? `${plural(p.services, "service")} with client prices`
                            : "No services to copy"}
                          {p.services > 0 && !keepVendor
                            ? " (no vendor prices)"
                            : ""}
                        </Line>
                      )}
                      <Line yes={p.team > 0}>
                        {p.team
                          ? `The team (${plural(p.team, "person", "people")})`
                          : "No team to copy"}
                      </Line>
                      <Line yes={p.attachments > 0}>
                        {p.attachments
                          ? `${plural(p.attachments, "attachment")}, not the vendor's photos`
                          : "No attachments to copy"}
                      </Line>
                      {p.parent && (
                        <Line yes={p.parent.kept}>
                          {p.parent.kept
                            ? `Under the same parent, ${p.parent.work_order_number}`
                            : `Not under ${p.parent.work_order_number}: it's in finance`}
                        </Line>
                      )}
                      <Line>
                        Not the client reference #, notes, messages, check-ins
                        or billing
                      </Line>
                      {p.has_children && <Line>Not its child work orders</Line>}
                    </Stack>
                  </Box>
                  {error && <Alert severity="error">{error}</Alert>}
                </Stack>
              )}
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2 }}>
              <Button onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button
                variant="contained"
                onClick={duplicate}
                disabled={!p || !due || badDates || busy}
                startIcon={
                  busy ? (
                    <CircularProgress size={16} color="inherit" />
                  ) : (
                    <ContentCopy sx={{ fontSize: "16px !important" }} />
                  )
                }
              >
                {busy ? "Duplicating…" : "Duplicate"}
              </Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </>
  );
}
