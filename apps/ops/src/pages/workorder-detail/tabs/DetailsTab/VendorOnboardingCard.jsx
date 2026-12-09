// workorder-details/tabs/DetailsTab/VendorOnboardingCard.jsx
import {
  Box,
  Typography,
  Button,
  LinearProgress,
  useTheme,
  alpha,
} from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import ChecklistIcon from "@mui/icons-material/Checklist";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";

import { useWorkOrderDetails } from "../../WorkOrderDetailProvider";
import SectionCard from "../../../../components/SectionCard";
import useVendorOnboarding from "./useVendorOnboarding";

export default function VendorOnboardingCard({ onOpenDocuments }) {
  const theme = useTheme();
  const details = useWorkOrderDetails();
  const vendor = details?.vendor ?? null;

  // Vendor Assigned · Vendor Price (or program rates) Set · Work Order MSA
  // Signed · COI Verified · W9 Verified. The Assigned Vendor card's Release
  // button uses the same checklist.
  const { items, completed, total } = useVendorOnboarding();
  const pct = total > 0 ? (completed / total) * 100 : 0;

  return (
    <SectionCard
      title="Vendor Onboarding"
      icon={<ChecklistIcon />}
      actions={
        onOpenDocuments &&
        vendor && (
          <Button
            size="small"
            startIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />}
            onClick={onOpenDocuments}
            sx={{ fontSize: "0.75rem", py: 0.25 }}
          >
            Documents
          </Button>
        )
      }
    >
      {!vendor ? (
        <Typography sx={{ fontSize: "0.82rem", color: "text.disabled" }}>
          Assign a vendor to begin onboarding.
        </Typography>
      ) : (
        <>
          {/* Progress */}
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              mb: 0.75,
            }}
          >
            <Typography
              sx={{
                fontSize: "0.72rem",
                fontWeight: 600,
                color: "text.secondary",
                textTransform: "uppercase",
                letterSpacing: "0.05em",
              }}
            >
              Onboarding Progress
            </Typography>
            <Typography
              sx={{
                fontSize: "0.78rem",
                fontWeight: 700,
                color: "primary.main",
              }}
            >
              {completed}/{total} complete
            </Typography>
          </Box>
          <LinearProgress
            variant="determinate"
            value={pct}
            sx={{
              height: 8,
              borderRadius: 4,
              mb: 2,
              backgroundColor: alpha(theme.palette.primary.main, 0.12),
            }}
          />

          {/* Checklist */}
          <Box sx={{ display: "flex", flexDirection: "column", gap: 1.25 }}>
            {items.map((item) => (
              <Box
                key={item.key}
                sx={{ display: "flex", alignItems: "center", gap: 1.25 }}
              >
                {item.complete ? (
                  <CheckCircleIcon
                    sx={{ fontSize: 20, color: "success.main" }}
                  />
                ) : (
                  <RadioButtonUncheckedIcon
                    sx={{ fontSize: 20, color: "text.disabled" }}
                  />
                )}
                <Typography
                  sx={{
                    fontSize: "0.85rem",
                    color: item.complete ? "text.primary" : "text.secondary",
                    fontWeight: item.complete ? 500 : 400,
                  }}
                >
                  {item.label}
                </Typography>
                {item.detail && (
                  <Typography
                    sx={{ fontSize: "0.75rem", color: "text.disabled" }}
                  >
                    {item.detail}
                  </Typography>
                )}
              </Box>
            ))}
          </Box>
        </>
      )}
    </SectionCard>
  );
}
