// src/pages/WorkOrder/NteApprovals.jsx — NTE increases NFC has asked the
// client to approve, inside Pricing & Scope.
//
// One waiting for an answer shows up front with Approve and Decline; answered
// ones are listed below as history. Approving adds the amount to the NTE;
// declining sends it back to NFC (a reason is optional but helps).
//
//   <NteApprovals workOrderId={wo.id} currentTotal={wo.pricing.total} onAnswered={reload} />
import { useCallback, useEffect, useState } from "react";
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
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";
import { fmtDate, money } from "../WorkOrders/workOrderFormat";

function Files({ files }) {
  if (!files?.length) return null;
  return (
    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", mt: 1 }}>
      {files.map((a) => (
        <Chip key={a.id} component="a" href={a.url} target="_blank" rel="noopener" clickable size="small" icon={<AttachFileIcon />} label={a.file_name} variant="outlined" />
      ))}
    </Stack>
  );
}

function AnswerDialog({ request, kind, currentTotal, onClose, onDone, workOrderId }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setReason("");
    setError("");
  }, [request, kind]);
  if (!request) return null;
  const approving = kind === "approve";
  const submit = async () => {
    setSaving(true);
    setError("");
    try {
      const { data } = await api.post(`/work-orders/${workOrderId}/nte-requests/${request.id}/${approving ? "approve" : "decline"}`, approving ? {} : { reason: reason.trim() || undefined });
      onDone(data, approving);
    } catch (e) {
      setError(errorMessage(e, "Couldn't save your answer. Try again."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{approving ? `Approve ${money(request.amount)} more?` : `Decline the ${money(request.amount)} increase?`}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {approving ? (
          <Typography variant="body2">
            {currentTotal != null ? (
              <>
                Your NTE goes from <strong>{money(currentTotal)}</strong> to <strong>{money(currentTotal + request.amount)}</strong>, and the work can go ahead.
              </>
            ) : (
              <>This adds {money(request.amount)} to your price, and the work can go ahead.</>
            )}
          </Typography>
        ) : (
          <>
            <Typography variant="body2" sx={{ mb: 2 }}>
              The extra work won't go ahead. Our team will be in touch about what happens next.
            </Typography>
            <TextField
              autoFocus
              fullWidth
              multiline
              minRows={3}
              label="Why? (optional)"
              placeholder="Over budget, want another quote, not needed…"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 1000 } }}
            />
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          color={approving ? "success" : "error"}
          onClick={submit}
          disabled={saving}
          startIcon={saving ? <CircularProgress size={16} color="inherit" /> : approving ? <CheckIcon /> : <CloseIcon />}
        >
          {approving ? "Approve" : "Decline"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function NteApprovals({ workOrderId, currentTotal, onAnswered }) {
  const [requests, setRequests] = useState(null);
  const [error, setError] = useState("");
  const [answering, setAnswering] = useState(null); // { request, kind }
  const [notice, setNotice] = useState("");

  const load = useCallback(() => {
    api
      .get(`/work-orders/${workOrderId}/nte-requests`)
      .then(({ data }) => setRequests(data.requests))
      .catch((e) => setError(errorMessage(e, "Couldn't load increase requests.")));
  }, [workOrderId]);
  useEffect(load, [load]);

  if (error) return <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>;
  if (!requests?.length) return null;

  const waiting = requests.filter((r) => r.status === "waiting");
  const answered = requests.filter((r) => r.status !== "waiting");

  return (
    <Box id="nte-approvals" sx={{ mt: 2 }}>
      {notice && (
        <Alert severity="success" onClose={() => setNotice("")} sx={{ mb: 1.5 }}>
          {notice}
        </Alert>
      )}
      {waiting.map((r) => (
        <Box key={r.id} sx={{ p: 2, mb: 1.5, borderRadius: 1.5, border: 2, borderColor: "warning.main", bgcolor: (t) => (t.palette.mode === "dark" ? "rgba(237,108,2,.08)" : "#fff8f0") }}>
          <Typography variant="caption" sx={{ fontWeight: 800, color: "warning.dark", textTransform: "uppercase", letterSpacing: "0.04em" }}>
            Approval needed
          </Typography>
          <Typography sx={{ fontWeight: 800, fontSize: "1.35rem", lineHeight: 1.3 }}>{money(r.amount)} more</Typography>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            Requested {fmtDate(r.sent_at)}
            {currentTotal != null ? ` · NTE would be ${money(currentTotal + r.amount)}` : ""}
          </Typography>
          {r.reason && (
            <Typography variant="body2" sx={{ mt: 1, whiteSpace: "pre-wrap" }}>
              {r.reason}
            </Typography>
          )}
          <Files files={r.attachments} />
          <Stack direction="row" spacing={1} sx={{ mt: 1.75 }}>
            <Button variant="contained" color="success" startIcon={<CheckIcon />} onClick={() => setAnswering({ request: r, kind: "approve" })}>
              Approve
            </Button>
            <Button variant="outlined" color="error" startIcon={<CloseIcon />} onClick={() => setAnswering({ request: r, kind: "decline" })}>
              Decline
            </Button>
          </Stack>
        </Box>
      ))}

      {answered.length > 0 && (
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.75 }}>
            Increase requests
          </Typography>
          {answered.map((r) => (
            <Box key={r.id} sx={{ py: 1, borderTop: 1, borderColor: "divider" }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {money(r.amount)} more
                </Typography>
                <Chip size="small" color={r.status === "approved" ? "success" : "error"} label={r.status === "approved" ? "Approved" : "Declined"} sx={{ height: 20, fontSize: "0.7rem" }} />
                <Typography variant="caption" sx={{ color: "text.secondary", ml: "auto" }}>
                  {fmtDate(r.responded_at)}
                  {r.answered_by ? ` · ${r.answered_by}` : ""}
                </Typography>
              </Box>
              {r.reason && (
                <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.25 }}>
                  {r.reason}
                </Typography>
              )}
              {r.decline_reason && (
                <Typography variant="caption" sx={{ color: "error.main", display: "block" }}>
                  Declined: {r.decline_reason}
                </Typography>
              )}
            </Box>
          ))}
        </Box>
      )}

      <AnswerDialog
        workOrderId={workOrderId}
        request={answering?.request}
        kind={answering?.kind}
        currentTotal={currentTotal}
        onClose={() => setAnswering(null)}
        onDone={(data, approved) => {
          setRequests(data.requests);
          setNotice(approved ? "Approved. Thanks! The NTE is updated and our team has been told." : "Declined. Our team has been told and will follow up.");
          setAnswering(null);
          onAnswered?.();
        }}
      />
    </Box>
  );
}
