// workorder-details/tabs/DetailsTab/AssignedVendorCard.jsx
import axios from "axios";
import { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Tooltip,
  Typography,
  Button,
  IconButton,
  Avatar,
  Menu,
  MenuItem,
  Link,
  Divider,
  Autocomplete,
  TextField,
  CircularProgress,
} from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import EmailOutlinedIcon from "@mui/icons-material/EmailOutlined";
import PhoneOutlinedIcon from "@mui/icons-material/PhoneOutlined";
import SendIcon from "@mui/icons-material/Send";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import BusinessOutlinedIcon from "@mui/icons-material/BusinessOutlined";
import RocketLaunchOutlinedIcon from "@mui/icons-material/RocketLaunchOutlined";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";

import {
  useLinkedWorkOrders,
  useWorkOrderDetails,
  useWorkOrderActions,
  useWorkOrderServices,
} from "../../WorkOrderDetailProvider";
import SectionCard from "../../../../components/SectionCard";
import {
  useProgramWorkOrder,
  vendorRateProgress,
} from "../../../../components/ProgramWorkOrders/ProgramRates";
import useVendorOnboarding from "./useVendorOnboarding";

const shortDate = (d) =>
  d
    ? new Date(d).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";

const initials = (name) =>
  (name ?? "")
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";

function AssignedVendorCard() {
  const details = useWorkOrderDetails();
  const { updateDetails, sendMSA, releaseToVendor, pullBackFromVendor } =
    useWorkOrderActions();
  const onboarding = useVendorOnboarding();
  const releasedAt = details?.portal_released_at ?? null;
  const services = useWorkOrderServices();
  const { workOrderId } = useLinkedWorkOrders();

  // A program work order's MSA lists the program lines at the vendor's rates
  // on this work order, so it can go once every line has one. A standard
  // work order still needs a client and vendor price on every service.
  const isProgram = Boolean(details?.program_id);
  const { data: program } = useProgramWorkOrder(
    isProgram ? workOrderId : null,
    details?.vendor_id,
  );
  const rates = vendorRateProgress(program);

  const sendMsaDisabled = isProgram
    ? !rates.complete
    : !services?.length ||
      !services.every((s) => s.vendor_price && s.client_price);

  // Why Send MSA is greyed out, shown under it.
  const sendMsaHint = !sendMsaDisabled
    ? null
    : isProgram
      ? program
        ? `Enter ${details?.vendor?.company ?? "the vendor"}'s rates in Scope & Pricing first (${rates.set} of ${rates.total} lines set).`
        : null // still loading
      : "Every service needs a client and vendor price first.";

  const [menuAnchor, setMenuAnchor] = useState(null);
  const [vendors, setVendors] = useState([]);
  const [selectedVendor, setSelectedVendor] = useState(null);
  const [replacing, setReplacing] = useState(false);
  const [sendingMsa, setSendingMsa] = useState(false);
  const [msaError, setMsaError] = useState("");

  // Release to the vendor's portal
  const [releasing, setReleasing] = useState(false);
  const [releaseResult, setReleaseResult] = useState(null); // { severity, text }
  const [pullBackOpen, setPullBackOpen] = useState(false);
  const [pullBackReason, setPullBackReason] = useState("");
  const [pullingBack, setPullingBack] = useState(false);
  const [pullBackError, setPullBackError] = useState("");
  // A vendor change waiting on "it's released, take it back?": { vendor }
  // where vendor is the new vendor object, or null to remove.
  const [pendingChange, setPendingChange] = useState(null);
  const [changeError, setChangeError] = useState("");

  // Local vendor object so assign/remove reflect immediately.
  const [vendor, setVendor] = useState(details?.vendor ?? null);

  // MSA comes from details (set on load and after a successful send). Only
  // the current vendor's counts: after a replacement, the old vendor's MSA
  // doesn't apply and the new one needs their own.
  const msa =
    details?.msa &&
    (details.msa.vendor_id == null || details.msa.vendor_id === vendor?.id)
      ? details.msa
      : null;

  useEffect(() => {
    setVendor(details?.vendor ?? null);
  }, [details?.vendor]);

  const fetchVendors = async () => {
    try {
      const response = await axios.get(`/api/vendors`);
      setVendors(response.data);
    } catch (e) {
      console.error("Error fetching vendors:", e);
    }
  };

  useEffect(() => {
    if (!vendor || replacing) fetchVendors();
  }, [vendor, replacing]);

  const showPicker = !vendor || replacing;

  /**
   * Assign, replace or remove (next = null) the vendor. On a released work
   * order it asks first, since the old vendor loses it from their portal.
   */
  const changeVendor = async (next, { confirmed = false } = {}) => {
    if (releasedAt && !confirmed) {
      setPendingChange({ vendor: next });
      return;
    }
    setChangeError("");
    try {
      await updateDetails(
        { vendor_id: next?.id ?? null },
        confirmed ? { confirm_pull_back: true } : {},
      );
    } catch (err) {
      // Released by someone else since this page loaded: ask now.
      if (err.response?.status === 409 && err.response.data?.needs_pull_back) {
        setPendingChange({ vendor: next });
        return;
      }
      setChangeError(err.response?.data?.error ?? "Couldn't change the vendor");
      return;
    }
    setVendor(next);
    setSelectedVendor(null);
    setReplacing(false);
    setMsaError("");
    setReleaseResult(null);
    setPendingChange(null);
  };

  const onAssign = () => selectedVendor && changeVendor(selectedVendor);
  const onRemove = () => changeVendor(null);

  const startReplace = () => {
    setSelectedVendor(vendor ?? null);
    setReplacing(true);
  };

  const cancelReplace = () => {
    setSelectedVendor(null);
    setReplacing(false);
  };

  const handleRelease = async () => {
    setReleasing(true);
    setReleaseResult(null);
    try {
      const r = await releaseToVendor();
      const company = vendor?.company ?? "the vendor";
      if (r.no_logins) {
        setReleaseResult({
          severity: "warning",
          text: `Released, but nobody at ${company} has a portal login, so no one was emailed. Give them access from the vendor's page.`,
        });
      } else if (r.failed?.length) {
        setReleaseResult({
          severity: "warning",
          text: `Released. The email didn't go out to ${r.failed.join(", ")}${r.emailed.length ? `; it did to ${r.emailed.join(", ")}` : ""}.`,
        });
      } else {
        setReleaseResult({
          severity: "success",
          text: `Released. Emailed ${r.emailed.join(", ")}.`,
        });
      }
    } catch (err) {
      setReleaseResult({
        severity: "error",
        text: err.response?.data?.error ?? "Couldn't release the work order",
      });
    } finally {
      setReleasing(false);
    }
  };

  const handlePullBack = async () => {
    setPullingBack(true);
    setPullBackError("");
    try {
      await pullBackFromVendor(pullBackReason.trim());
      setPullBackOpen(false);
      setPullBackReason("");
      setReleaseResult(null);
    } catch (err) {
      setPullBackError(err.response?.data?.error ?? "Couldn't pull it back");
    } finally {
      setPullingBack(false);
    }
  };

  const handleSendMsa = async () => {
    setSendingMsa(true);
    setMsaError("");
    try {
      await sendMSA();
    } catch (err) {
      // e.g. "This program has no MSA template set"
      setMsaError(err.response?.data?.error ?? "Couldn't send the MSA");
    } finally {
      setSendingMsa(false);
    }
  };

  return (
    <SectionCard
      title="Assigned Vendor"
      icon={<BusinessOutlinedIcon />}
      disablePadding
      actions={
        vendor &&
        !replacing && (
          <IconButton
            size="small"
            onClick={(e) => setMenuAnchor(e.currentTarget)}
            sx={{ p: 0.25 }}
          >
            <MoreVertIcon sx={{ fontSize: 18 }} />
          </IconButton>
        )
      }
    >
      {showPicker ? (
        <Box sx={{ p: 2 }}>
          {!vendor && !replacing && (
            <Box sx={{ textAlign: "center", mb: 2 }}>
              <BusinessOutlinedIcon
                sx={{ fontSize: 32, color: "text.disabled", mb: 1 }}
              />
              <Typography sx={{ fontSize: "0.85rem", color: "text.secondary" }}>
                No vendor assigned to this work order.
              </Typography>
            </Box>
          )}

          {replacing && (
            <Typography
              sx={{ fontSize: "0.85rem", color: "text.secondary", mb: 1.5 }}
            >
              Select a new vendor to replace <strong>{vendor?.company}</strong>.
              {isProgram &&
                " The new vendor starts with no rates on this work order."}
              {releasedAt &&
                ` It's released to ${vendor?.company}; replacing them takes it out of their portal.`}
            </Typography>
          )}

          <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
            <Autocomplete
              size="small"
              value={selectedVendor}
              options={vendors}
              getOptionLabel={(o) => o.company ?? ""}
              sx={{ flex: 1 }}
              onChange={(e, newValue) => setSelectedVendor(newValue)}
              renderInput={(params) => (
                <TextField
                  {...params}
                  size="small"
                  placeholder="Select a Vendor"
                />
              )}
              isOptionEqualToValue={(option, value) => option.id === value.id}
            />
            <Button
              variant="contained"
              size="small"
              onClick={onAssign}
              disabled={!selectedVendor}
              sx={{ flexShrink: 0 }}
            >
              {replacing ? "Replace" : "Assign"}
            </Button>
            {replacing && (
              <Button
                size="small"
                onClick={cancelReplace}
                sx={{ flexShrink: 0, color: "text.secondary" }}
              >
                Cancel
              </Button>
            )}
          </Box>
          {changeError && (
            <Alert severity="error" sx={{ mt: 1.5, fontSize: "0.8rem" }}>
              {changeError}
            </Alert>
          )}
        </Box>
      ) : (
        <Box sx={{ p: 2 }}>
          {/* Vendor identity */}
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 2 }}>
            <Avatar
              sx={{
                bgcolor: "primary.main",
                width: 44,
                height: 44,
                fontSize: "0.9rem",
                fontWeight: 700,
              }}
            >
              {initials(vendor.company)}
            </Avatar>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                <Typography sx={{ fontWeight: 700, fontSize: "0.95rem" }}>
                  {vendor.company}
                </Typography>
                <IconButton
                  size="small"
                  component="a"
                  href={`/vendors/${vendor.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  sx={{ p: 0.25, color: "text.secondary" }}
                >
                  <OpenInNewIcon sx={{ fontSize: 15 }} />
                </IconButton>
              </Box>
              {vendor.primary_contact_name && (
                <Typography
                  sx={{ fontSize: "0.8rem", color: "text.secondary" }}
                >
                  {vendor.primary_contact_name}
                </Typography>
              )}
            </Box>
          </Box>

          {/* Contact rows */}
          <Box
            sx={{ display: "flex", flexDirection: "column", gap: 0.75, mb: 2 }}
          >
            {vendor.email && (
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Box
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    gap: 1,
                    color: "text.secondary",
                  }}
                >
                  <EmailOutlinedIcon sx={{ fontSize: 16 }} />
                  <Typography sx={{ fontSize: "0.8rem" }}>Email</Typography>
                </Box>
                <Typography sx={{ fontSize: "0.82rem", fontWeight: 600 }}>
                  {vendor.email}
                </Typography>
              </Box>
            )}
            {vendor.phone && (
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Box
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    gap: 1,
                    color: "text.secondary",
                  }}
                >
                  <PhoneOutlinedIcon sx={{ fontSize: 16 }} />
                  <Typography sx={{ fontSize: "0.8rem" }}>Phone</Typography>
                </Box>
                <Typography sx={{ fontSize: "0.82rem", fontWeight: 600 }}>
                  {vendor.phone}
                </Typography>
              </Box>
            )}
          </Box>

          <Divider sx={{ mb: 1.5 }} />

          {/* MSA row */}
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Typography sx={{ fontSize: "0.85rem", fontWeight: 700 }}>
              MSA
            </Typography>
            {msa ? (
              <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                <Link
                  href={`https://app.pandadoc.com/a/#/documents/${msa.pandadoc_id}`}
                  target="_blank"
                  rel="noopener"
                  sx={{
                    fontSize: "0.8rem",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 0.25,
                  }}
                >
                  {msa.date_sent
                    ? new Date(msa.date_sent).toLocaleDateString()
                    : "Sent"}{" "}
                  — {msa.status}
                  <OpenInNewIcon sx={{ fontSize: 12 }} />
                </Link>
              </Box>
            ) : (
              <Button
                size="small"
                variant="outlined"
                startIcon={
                  sendingMsa ? (
                    <CircularProgress size={13} color="inherit" />
                  ) : (
                    <SendIcon sx={{ fontSize: 14 }} />
                  )
                }
                onClick={handleSendMsa}
                disabled={sendingMsa || sendMsaDisabled}
                sx={{ fontSize: "0.75rem" }}
              >
                {sendingMsa ? "Sending…" : "Send MSA"}
              </Button>
            )}
          </Box>
          {!msa && sendMsaHint && (
            <Typography
              sx={{ fontSize: "0.75rem", color: "text.secondary", mt: 0.75 }}
            >
              {sendMsaHint}
            </Typography>
          )}
          {msaError && (
            <Alert
              severity="error"
              onClose={() => setMsaError("")}
              sx={{ mt: 1.25, fontSize: "0.8rem" }}
            >
              {msaError}
            </Alert>
          )}

          <Divider sx={{ my: 1.5 }} />

          {/* Vendor portal row: release, or who released it and when */}
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 1,
            }}
          >
            <Typography sx={{ fontSize: "0.85rem", fontWeight: 700 }}>
              Vendor Portal
            </Typography>
            {releasedAt ? (
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                <Tooltip
                  title={
                    details?.portal_released_by
                      ? `Released by ${details.portal_released_by}`
                      : ""
                  }
                >
                  <Box
                    sx={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 0.5,
                      color: "success.main",
                    }}
                  >
                    <CheckCircleIcon sx={{ fontSize: 16 }} />
                    <Typography sx={{ fontSize: "0.8rem", fontWeight: 600 }}>
                      Released {shortDate(releasedAt)}
                    </Typography>
                  </Box>
                </Tooltip>
                <Button
                  size="small"
                  onClick={() => {
                    setPullBackError("");
                    setPullBackOpen(true);
                  }}
                  sx={{ fontSize: "0.72rem", minWidth: 0, color: "text.secondary" }}
                >
                  Pull back
                </Button>
              </Box>
            ) : (
              <Button
                size="small"
                variant="contained"
                disableElevation
                startIcon={
                  releasing ? (
                    <CircularProgress size={13} color="inherit" />
                  ) : (
                    <RocketLaunchOutlinedIcon sx={{ fontSize: 15 }} />
                  )
                }
                onClick={handleRelease}
                disabled={releasing || !onboarding.ready}
                sx={{ fontSize: "0.75rem" }}
              >
                {releasing ? "Releasing…" : "Release to Vendor"}
              </Button>
            )}
          </Box>
          {!releasedAt && !onboarding.ready && !onboarding.loading && (
            <Typography
              sx={{ fontSize: "0.75rem", color: "text.secondary", mt: 0.75 }}
            >
              Finish onboarding first: {onboarding.missing.join(", ")}.
            </Typography>
          )}
          {releasedAt && !releaseResult && (
            <Typography
              sx={{ fontSize: "0.75rem", color: "text.secondary", mt: 0.75 }}
            >
              {vendor.company} can see it in their portal.
            </Typography>
          )}
          {releaseResult && (
            <Alert
              severity={releaseResult.severity}
              onClose={() => setReleaseResult(null)}
              sx={{ mt: 1.25, fontSize: "0.8rem" }}
            >
              {releaseResult.text}
            </Alert>
          )}
        </Box>
      )}

      {/* Actions menu */}
      <Menu
        anchorEl={menuAnchor}
        open={!!menuAnchor}
        onClose={() => setMenuAnchor(null)}
      >
        <MenuItem
          onClick={() => {
            setMenuAnchor(null);
            startReplace();
          }}
          sx={{ fontSize: "0.8rem" }}
        >
          Replace Vendor
        </MenuItem>
        <MenuItem
          onClick={() => {
            setMenuAnchor(null);
            onRemove();
          }}
          sx={{ fontSize: "0.8rem", color: "error.main" }}
        >
          Remove Vendor
        </MenuItem>
      </Menu>

      {/* Pull back: a reason is required and goes in the activity log */}
      <Dialog
        open={pullBackOpen}
        onClose={() => !pullingBack && setPullBackOpen(false)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>Pull back from {vendor?.company}?</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: "0.9rem", mb: 2 }}>
            It disappears from their portal. You can release it again later.
          </Typography>
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={2}
            label="Why?"
            value={pullBackReason}
            onChange={(e) => setPullBackReason(e.target.value)}
            inputProps={{ maxLength: 300 }}
            helperText="Shown in the activity log"
          />
          {pullBackError && (
            <Alert severity="error" sx={{ mt: 1.5 }}>
              {pullBackError}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPullBackOpen(false)} disabled={pullingBack}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="warning"
            onClick={handlePullBack}
            disabled={pullingBack || !pullBackReason.trim()}
          >
            {pullingBack ? "Pulling back…" : "Pull back"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Changing the vendor on a released work order */}
      <Dialog
        open={!!pendingChange}
        onClose={() => setPendingChange(null)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>
          {pendingChange?.vendor ? "Replace" : "Remove"} {vendor?.company}?
        </DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: "0.9rem" }}>
            {details?.work_order_number} is released to {vendor?.company}.{" "}
            {pendingChange?.vendor
              ? `Replacing them with ${pendingChange.vendor.company} takes it out of their portal. Release it to ${pendingChange.vendor.company} once they're onboarded.`
              : "Removing them takes it out of their portal."}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingChange(null)}>Cancel</Button>
          <Button
            variant="contained"
            color="warning"
            onClick={() =>
              changeVendor(pendingChange.vendor, { confirmed: true })
            }
          >
            {pendingChange?.vendor ? "Replace vendor" : "Remove vendor"}
          </Button>
        </DialogActions>
      </Dialog>
    </SectionCard>
  );
}

export default AssignedVendorCard;
