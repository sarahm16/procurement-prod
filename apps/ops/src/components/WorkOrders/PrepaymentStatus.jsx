// components/WorkOrders/PrepaymentStatus.jsx
//
// Whether the client pays before the work starts (WorkOrders.prepayment_status):
//   None             grey outline (the default; most work orders)
//   Deposit pending  amber: waiting on the client's deposit
//   Prepaid          green: paid up front
//
// Three exports:
//
//   <PrepaymentStatus workOrderId={id} />
//       The colored chip with a menu to change it. Loads and saves its own
//       value, so it can sit anywhere: the work order header, the Accounting
//       tab. `label` adds "Prepayment" in front; `hideNone` shows nothing
//       until it's set (handy in a busy header).
//
//   <PrepaymentChip value="prepaid" />
//       Display only, for the work orders grid. Renders nothing for "none".
//
//   prepaymentColumn
//       A ready DataGrid column for the work orders list.
//
// Two copies on one page (header and Accounting tab) stay in step: a change
// in one tells the other.
import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import {
  Box,
  Chip,
  CircularProgress,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Skeleton,
  Snackbar,
  Alert,
  Tooltip,
  Typography,
} from "@mui/material";
import CheckIcon from "@mui/icons-material/Check";
import HourglassTopIcon from "@mui/icons-material/HourglassTop";
import PaidIcon from "@mui/icons-material/Paid";
import RemoveCircleOutlineIcon from "@mui/icons-material/RemoveCircleOutline";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import useAuthenticatedUser from "../../*/hooks/useAuthenticatedUser";

export const PREPAYMENT_STATUSES = {
  none: {
    label: "None",
    help: "The client is invoiced after the work, as usual",
    color: "default",
    variant: "outlined",
    Icon: RemoveCircleOutlineIcon,
  },
  deposit_pending: {
    label: "Deposit pending",
    help: "Waiting on the client's deposit before the work goes ahead",
    color: "warning",
    variant: "filled",
    Icon: HourglassTopIcon,
  },
  prepaid: {
    label: "Prepaid",
    help: "The client has paid up front",
    color: "success",
    variant: "filled",
    Icon: PaidIcon,
  },
};
export const prepaymentStatusOf = (v) => (PREPAYMENT_STATUSES[v] ? v : "none");

const CHANGED = "prepayment-status-changed";

/** Display-only chip. Nothing for "none" unless `showNone`. */
export function PrepaymentChip({ value, showNone = false, size = "small", sx }) {
  const key = prepaymentStatusOf(value);
  if (key === "none" && !showNone) return null;
  const s = PREPAYMENT_STATUSES[key];
  return (
    <Chip
      size={size}
      color={s.color}
      variant={s.variant}
      icon={<s.Icon />}
      label={s.label}
      sx={{ fontWeight: 600, ...(key === "none" && { color: "text.secondary" }), ...sx }}
    />
  );
}

/** The work orders grid column: sortable and filterable by status. */
export const prepaymentColumn = {
  field: "prepayment_status",
  headerName: "Prepayment",
  width: 160,
  type: "singleSelect",
  valueOptions: Object.entries(PREPAYMENT_STATUSES).map(([value, s]) => ({ value, label: s.label })),
  valueGetter: (value) => prepaymentStatusOf(value),
  renderCell: (params) => (
    <Box sx={{ display: "flex", alignItems: "center", height: "100%" }}>
      <PrepaymentChip value={params.value} />
    </Box>
  ),
};

export default function PrepaymentStatus({ workOrderId, label = false, hideNone = false, size = "small" }) {
  const { user } = useAuthenticatedUser();
  const [status, setStatus] = useState(null);
  const [anchor, setAnchor] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/workorders/${workOrderId}/prepayment-status`;

  const load = useCallback(() => {
    if (!workOrderId) return;
    axios
      .get(url)
      .then((res) => setStatus(prepaymentStatusOf(res.data?.status)))
      .catch(() => setStatus("none"));
  }, [url, workOrderId]);
  useEffect(load, [load]);

  // Keep other copies on the page in step.
  useEffect(() => {
    const onChange = (e) => {
      if (e.detail?.workOrderId === workOrderId) setStatus(e.detail.status);
    };
    window.addEventListener(CHANGED, onChange);
    return () => window.removeEventListener(CHANGED, onChange);
  }, [workOrderId]);

  const choose = async (value) => {
    setAnchor(null);
    if (value === status) return;
    const before = status;
    setStatus(value);
    setSaving(true);
    try {
      const { data } = await axios.patch(url, { status: value, user_id: user?.id });
      window.dispatchEvent(new CustomEvent(CHANGED, { detail: { workOrderId, status: data.status } }));
    } catch (e) {
      setStatus(before);
      setError(e?.response?.data?.error ?? "Couldn't change the prepayment status.");
    } finally {
      setSaving(false);
    }
  };

  if (status == null) return <Skeleton variant="rounded" width={label ? 190 : 110} height={24} />;
  const s = PREPAYMENT_STATUSES[status];

  const chip =
    hideNone && status === "none" ? (
      <Chip
        size={size}
        variant="outlined"
        label="Prepayment"
        icon={<PaidIcon />}
        deleteIcon={<ArrowDropDownIcon />}
        onDelete={(e) => setAnchor(e.currentTarget.closest(".MuiChip-root"))}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ color: "text.secondary", borderStyle: "dashed" }}
      />
    ) : (
      <Tooltip title={`${s.help}. Click to change.`}>
        <Chip
          size={size}
          color={s.color}
          variant={s.variant}
          icon={saving ? <CircularProgress size={14} color="inherit" /> : <s.Icon />}
          deleteIcon={<ArrowDropDownIcon />}
          onDelete={(e) => setAnchor(e.currentTarget.closest(".MuiChip-root"))}
          onClick={(e) => setAnchor(e.currentTarget)}
          disabled={saving}
          label={s.label}
          sx={{ fontWeight: 600, ...(status === "none" && { color: "text.secondary" }) }}
        />
      </Tooltip>
    );

  return (
    <>
      {label ? (
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: 1 }}>
          <Typography variant="body2" sx={{ color: "text.secondary", fontWeight: 500 }}>
            Prepayment
          </Typography>
          {chip}
        </Box>
      ) : (
        chip
      )}
      <Menu
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        transformOrigin={{ vertical: "top", horizontal: "left" }}
      >
        {Object.entries(PREPAYMENT_STATUSES).map(([value, opt]) => (
          <MenuItem key={value} selected={value === status} onClick={() => choose(value)} sx={{ minWidth: 280 }}>
            <ListItemIcon>
              <opt.Icon fontSize="small" color={opt.color === "default" ? "action" : opt.color} />
            </ListItemIcon>
            <ListItemText
              primary={opt.label}
              secondary={
                <Typography component="span" sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
                  {opt.help}
                </Typography>
              }
            />
            {value === status && <CheckIcon fontSize="small" sx={{ ml: 1, color: "text.secondary" }} />}
          </MenuItem>
        ))}
      </Menu>
      <Snackbar open={Boolean(error)} autoHideDuration={5000} onClose={() => setError("")}>
        <Alert severity="error" onClose={() => setError("")}>
          {error}
        </Alert>
      </Snackbar>
    </>
  );
}
