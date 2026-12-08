// workorder-details/tabs/DetailsTab/AssignedVendorCard.jsx
import axios from "axios";
import { useEffect, useState } from "react";
import {
  Alert,
  Box,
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

const initials = (name) =>
  (name ?? "")
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";

function AssignedVendorCard() {
  const details = useWorkOrderDetails();
  const { updateDetails, sendMSA } = useWorkOrderActions();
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

  // Local vendor object so assign/remove reflect immediately.
  const [vendor, setVendor] = useState(details?.vendor ?? null);

  // MSA comes from details (set on load and after a successful send).
  const msa = details?.msa ?? null;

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

  const onAssign = async () => {
    if (!selectedVendor) return;
    await updateDetails({ vendor_id: selectedVendor.id });
    setVendor(selectedVendor);
    setSelectedVendor(null);
    setReplacing(false);
    setMsaError("");
  };

  const onRemove = async () => {
    await updateDetails({ vendor_id: null });
    setVendor(null);
    setMsaError("");
  };

  const startReplace = () => {
    setSelectedVendor(vendor ?? null);
    setReplacing(true);
  };

  const cancelReplace = () => {
    setSelectedVendor(null);
    setReplacing(false);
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
    </SectionCard>
  );
}

export default AssignedVendorCard;
