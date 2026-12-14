// src/pages/Documents/DocumentsPage.jsx — the vendor's paperwork with NFC:
// insurance certificate, W-9 / MSA / ACH, per-work-order agreements, and
// notices. Unsigned documents open in PandaDoc to sign; signed ones download.
// A new certificate goes to our team for review before it's on file.
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Link,
  Paper,
  Skeleton,
  Stack,
  Typography,
} from "@mui/material";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import DrawOutlinedIcon from "@mui/icons-material/DrawOutlined";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import VerifiedUserOutlinedIcon from "@mui/icons-material/VerifiedUserOutlined";
import HourglassEmptyOutlinedIcon from "@mui/icons-material/HourglassEmptyOutlined";
import { PageHeader, errorMessage } from "@sarlacc/portal";
import api from "../../api";
import CoiUploadDialog from "./CoiUploadDialog";
import { fmtDay, openFile, openToSign } from "./documentFiles";

const STATUS = {
  signed: { label: "Signed", color: "success", variant: "filled" },
  waiting: {
    label: "Needs your signature",
    color: "warning",
    variant: "filled",
  },
  preparing: { label: "Being prepared", color: "default", variant: "outlined" },
  not_sent: { label: "Not sent yet", color: "default", variant: "outlined" },
};
const COI_STATE = {
  valid: { label: "On file", color: "success" },
  expiring: { label: "Expiring soon", color: "warning" },
  expired: { label: "Expired", color: "error" },
};

function Section({ title, subtitle, action, children }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1}
        alignItems={{ sm: "flex-start" }}
        sx={{ mb: 1.5 }}
      >
        <Box sx={{ flex: 1 }}>
          <Typography sx={{ fontWeight: 700, fontSize: "1.05rem" }}>
            {title}
          </Typography>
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

/** One document: name and dates on the left, status and buttons on the right. */
function Row({ title, detail, status, children }) {
  const s = STATUS[status];
  return (
    <Stack
      direction={{ xs: "column", sm: "row" }}
      spacing={{ xs: 1, sm: 2 }}
      alignItems={{ sm: "center" }}
      sx={{
        py: 1.5,
        borderTop: 1,
        borderColor: "divider",
        "&:first-of-type": { borderTop: 0, pt: 0.5 },
      }}
    >
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 600 }}>{title}</Typography>
        {detail && (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {detail}
          </Typography>
        )}
      </Box>
      <Stack
        direction="row"
        spacing={1}
        alignItems="center"
        flexWrap="wrap"
        useFlexGap
      >
        {s && (
          <Chip
            size="small"
            label={s.label}
            color={s.color}
            variant={s.variant}
          />
        )}
        {children}
      </Stack>
    </Stack>
  );
}

/** A button that shows a spinner while its action runs, and reports errors. */
function ActionButton({ onRun, onError, icon, children, ...props }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="small"
      startIcon={busy ? <CircularProgress size={14} color="inherit" /> : icon}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        onError("");
        try {
          await onRun();
        } catch (e) {
          onError(e.message);
        } finally {
          setBusy(false);
        }
      }}
      {...props}
    >
      {children}
    </Button>
  );
}

function Coi({ coi, onChange, onError }) {
  const [uploading, setUploading] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const { current, pending, rejected } = coi;
  const state = current && COI_STATE[current.state];
  const needsNew = !current || current.state !== "valid";

  const withdraw = async () => {
    setWithdrawing(true);
    onError("");
    try {
      const { data } = await api.delete("/documents/coi/pending");
      onChange(data);
    } catch (e) {
      onError(errorMessage(e, "Couldn't take it back. Try again."));
    } finally {
      setWithdrawing(false);
    }
  };

  return (
    <Section
      title="Insurance certificate (COI)"
      subtitle="Your certificate of insurance, with NFC listed as additionally insured."
      action={
        <Button
          variant={needsNew && !pending ? "contained" : "outlined"}
          startIcon={<UploadFileOutlinedIcon />}
          onClick={() => setUploading(true)}
          sx={{ flexShrink: 0 }}
        >
          {pending ? "Upload a different one" : "Upload new certificate"}
        </Button>
      }
    >
      <Stack spacing={1.5}>
        {current ? (
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={{ xs: 1, sm: 2 }}
            alignItems={{ sm: "center" }}
          >
            <Box
              sx={{
                width: 44,
                height: 44,
                borderRadius: 2,
                display: { xs: "none", sm: "grid" },
                placeItems: "center",
                bgcolor: `${state.color}.main`,
                color: "#fff",
                flexShrink: 0,
              }}
            >
              <VerifiedUserOutlinedIcon />
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Stack
                direction="row"
                spacing={1}
                alignItems="center"
                flexWrap="wrap"
                useFlexGap
              >
                <Typography sx={{ fontWeight: 700, fontSize: "1.1rem" }}>
                  {current.state === "expired" ? "Expired" : "Expires"}{" "}
                  {fmtDay(current.expiration_date)}
                </Typography>
                <Chip size="small" label={state.label} color={state.color} />
              </Stack>
              <Typography
                variant="body2"
                sx={{ color: "text.secondary", overflowWrap: "anywhere" }}
              >
                {current.state === "expiring"
                  ? `${current.days_left === 0 ? "Expires today" : `${current.days_left} day${current.days_left === 1 ? "" : "s"} left`}. Send us your renewed certificate. · `
                  : ""}
                {current.file_name}
              </Typography>
            </Box>
            <ActionButton
              icon={<VisibilityOutlinedIcon />}
              onError={onError}
              onRun={() => openFile(`coi/${current.id}`)}
              sx={{ alignSelf: { xs: "flex-start", sm: "center" } }}
            >
              View
            </ActionButton>
          </Stack>
        ) : (
          <Alert severity="warning">
            We don't have an insurance certificate on file for you. Upload yours
            to keep getting work orders.
          </Alert>
        )}
        {current?.state === "expired" && !pending && (
          <Alert severity="error">
            Your certificate has expired. Upload your renewed one so we can keep
            sending you work.
          </Alert>
        )}

        {pending && (
          <Alert
            severity="info"
            icon={<HourglassEmptyOutlinedIcon />}
            action={
              <Stack direction={{ xs: "column", sm: "row" }} spacing={0.5}>
                <ActionButton
                  color="inherit"
                  onError={onError}
                  onRun={() => openFile(`coi-submission/${pending.id}`)}
                >
                  View
                </ActionButton>
                <Button
                  color="inherit"
                  size="small"
                  onClick={withdraw}
                  disabled={withdrawing}
                  sx={{ whiteSpace: "nowrap" }}
                >
                  Take back
                </Button>
              </Stack>
            }
          >
            <strong>Waiting for our review:</strong> the certificate{" "}
            {pending.uploaded_by
              ? `${pending.uploaded_by} uploaded`
              : "uploaded"}{" "}
            on {fmtDay(pending.uploaded_at)}, expiring{" "}
            {fmtDay(pending.expiration_date)}. We'll email when it's accepted.
          </Alert>
        )}
        {rejected && (
          <Alert severity="warning">
            <strong>
              We couldn't accept the certificate uploaded on{" "}
              {fmtDay(rejected.uploaded_at)}.
            </strong>
            {rejected.reason && (
              <Box
                component="span"
                sx={{ display: "block", mt: 0.5, whiteSpace: "pre-wrap" }}
              >
                {rejected.reason}
              </Box>
            )}
            <Box component="span" sx={{ display: "block", mt: 0.5 }}>
              Please upload a corrected one.
            </Box>
          </Alert>
        )}
      </Stack>

      <CoiUploadDialog
        open={uploading}
        replacing={Boolean(pending)}
        maxMb={coi.max_mb}
        onClose={() => setUploading(false)}
        onUploaded={(data) => {
          setUploading(false);
          onChange(data);
        }}
      />
    </Section>
  );
}

function Agreements({ rows, onError }) {
  return (
    <Section
      title="Tax and payment paperwork"
      subtitle="What we need on file to send you work and pay you."
    >
      {rows.map((a) => (
        <Row
          key={a.type}
          title={a.label}
          status={a.status}
          detail={
            a.status === "waiting"
              ? `Sent ${fmtDay(a.date_sent)}. ${a.help}`
              : a.status === "signed"
                ? `Signed ${fmtDay(a.date_completed)}`
                : a.status === "preparing"
                  ? "We're getting this ready to send."
                  : a.help
          }
        >
          {a.sign_id && (
            <ActionButton
              variant="contained"
              icon={<DrawOutlinedIcon />}
              onError={onError}
              onRun={() => openToSign("agreement", a.sign_id)}
            >
              Sign now
            </ActionButton>
          )}
          {a.download_id && (
            <ActionButton
              icon={<FileDownloadOutlinedIcon />}
              onError={onError}
              onRun={() =>
                openFile(`agreement/${a.download_id}`, { download: true })
              }
            >
              {a.status === "waiting" ? "Signed copy" : "Download"}
            </ActionButton>
          )}
        </Row>
      ))}
    </Section>
  );
}

function WorkOrderAgreements({ rows, onError }) {
  return (
    <Section
      title="Work order agreements"
      subtitle="Agreements for individual work orders, with the rates for that job."
    >
      {rows.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          None yet.
        </Typography>
      ) : (
        rows.map((w) => (
          <Row
            key={w.id}
            title={
              w.can_open ? (
                <Link
                  component={RouterLink}
                  to={`/work-orders/${w.work_order_id}`}
                  underline="hover"
                  sx={{ fontWeight: 600 }}
                >
                  {w.work_order_number}
                </Link>
              ) : (
                w.work_order_number
              )
            }
            status={w.status}
            detail={
              w.status === "signed"
                ? `Signed ${fmtDay(w.date_completed)}`
                : `Sent ${fmtDay(w.date_sent)}`
            }
          >
            {w.can_sign && (
              <ActionButton
                variant="contained"
                icon={<DrawOutlinedIcon />}
                onError={onError}
                onRun={() => openToSign("work-order", w.id)}
              >
                Sign now
              </ActionButton>
            )}
            {w.can_download && !w.can_sign && (
              <ActionButton
                icon={<FileDownloadOutlinedIcon />}
                onError={onError}
                onRun={() => openFile(`work-order/${w.id}`, { download: true })}
              >
                Download
              </ActionButton>
            )}
          </Row>
        ))
      )}
    </Section>
  );
}

function Notices({ rows, onError }) {
  return (
    <Section
      title="Notices from NFC"
      subtitle="Formal notices we've sent your company."
    >
      {rows.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          You don't have any notices from us.
        </Typography>
      ) : (
        rows.map((n) => (
          <Row
            key={n.id}
            title={n.label}
            status={n.status}
            detail={
              n.status === "signed"
                ? `Sent ${fmtDay(n.date_sent)} · signed ${fmtDay(n.date_completed)}`
                : `Sent ${fmtDay(n.date_sent)}`
            }
          >
            {n.can_sign && (
              <ActionButton
                variant="contained"
                icon={<DrawOutlinedIcon />}
                onError={onError}
                onRun={() => openToSign("notice", n.id)}
              >
                Read and sign
              </ActionButton>
            )}
            {n.can_download && (
              <ActionButton
                icon={<FileDownloadOutlinedIcon />}
                onError={onError}
                onRun={() => openFile(`notice/${n.id}`, { download: true })}
              >
                Download
              </ActionButton>
            )}
          </Row>
        ))
      )}
    </Section>
  );
}

/** What needs doing, for the banner at the top. */
function todo(d) {
  const items = [];
  const c = d.coi;
  if (c.rejected) items.push("Upload a corrected insurance certificate");
  else if (!c.pending && (!c.current || c.current.state !== "valid")) {
    items.push(
      !c.current
        ? "Upload your insurance certificate"
        : c.current.state === "expired"
          ? "Your insurance certificate has expired"
          : "Your insurance certificate expires soon",
    );
  }
  const sign = [
    ...d.agreements.filter((a) => a.sign_id).map((a) => `the ${a.label}`),
    ...d.work_orders
      .filter((w) => w.can_sign)
      .map((w) => `the agreement for ${w.work_order_number}`),
    ...d.notices
      .filter((n) => n.can_sign)
      .map((n) => `the ${n.label.toLowerCase()}`),
  ];
  if (sign.length)
    items.push(
      `Sign ${sign.length === 1 ? sign[0] : `${sign.slice(0, -1).join(", ")} and ${sign.at(-1)}`}`,
    );
  return items;
}

export default function DocumentsPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");

  const load = useCallback(async () => {
    try {
      const { data: d } = await api.get("/documents");
      setData(d);
      setError("");
    } catch (e) {
      setError(errorMessage(e, "Couldn't load your documents."));
    }
  }, []);

  useEffect(() => {
    load();
    // Coming back from signing in PandaDoc: pick up the new status.
    const onFocus = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onFocus);
    return () => document.removeEventListener("visibilitychange", onFocus);
  }, [load]);

  const items = data ? todo(data) : [];

  return (
    <Box sx={{ maxWidth: 900 }}>
      <PageHeader
        title="Documents"
        subtitle="Your insurance, tax and agreement paperwork with NFC."
      />
      {error && !data ? (
        <Alert severity="error" action={<Button onClick={load}>Retry</Button>}>
          {error}
        </Alert>
      ) : !data ? (
        <Stack spacing={2}>
          <Skeleton variant="rounded" height={150} />
          <Skeleton variant="rounded" height={220} />
        </Stack>
      ) : (
        <Stack spacing={2}>
          {items.length > 0 ? (
            <Alert severity="warning">
              <strong>
                {items.length === 1
                  ? "One thing needs your attention"
                  : `${items.length} things need your attention`}
              </strong>
              <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                {items.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </Box>
            </Alert>
          ) : (
            <Alert severity="success">
              You're all set. Everything we need is signed and on file.
            </Alert>
          )}
          {actionError && (
            <Alert severity="error" onClose={() => setActionError("")}>
              {actionError}
            </Alert>
          )}
          <Coi coi={data.coi} onChange={setData} onError={setActionError} />
          <Agreements rows={data.agreements} onError={setActionError} />
          <WorkOrderAgreements
            rows={data.work_orders}
            onError={setActionError}
          />
          <Notices rows={data.notices} onError={setActionError} />
        </Stack>
      )}
    </Box>
  );
}
