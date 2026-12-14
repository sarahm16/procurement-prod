// @sarlacc/portal · src/layout/HelpDialog.jsx
//
// "Help & support". Words and contact details come from config.help:
//   { title, body, email?, phone?, Component? }
// Email and phone only show when they're filled in.
//
// A portal can put its own help in the dialog instead: config.help.Component
// is rendered inside the dialog with { onClose }, and draws its own
// DialogTitle / DialogContent / DialogActions (the vendor portal's message
// form does this).
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  Typography,
  useMediaQuery,
} from "@mui/material";
import MailOutlineIcon from "@mui/icons-material/MailOutline";
import PhoneOutlinedIcon from "@mui/icons-material/PhoneOutlined";

export default function HelpDialog({ open, onClose, help = {} }) {
  const phone = useMediaQuery((t) => t.breakpoints.down("sm"));
  if (help.Component) {
    const Custom = help.Component;
    return (
      <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth fullScreen={phone}>
        <Custom onClose={onClose} help={help} />
      </Dialog>
    );
  }
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle
        sx={{
          fontFamily: '"Barlow Condensed", sans-serif',
          fontSize: "1.5rem",
        }}
      >
        {help.title ?? "Help & support"}
      </DialogTitle>
      <DialogContent>
        <Typography sx={{ color: "text.secondary", mb: 2 }}>
          {help.body ?? "Contact your NFC representative for help."}
        </Typography>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.25 }}>
          {help.email && (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <MailOutlineIcon fontSize="small" color="action" />
              <Link href={`mailto:${help.email}`}>{help.email}</Link>
            </Box>
          )}
          {help.phone && (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <PhoneOutlinedIcon fontSize="small" color="action" />
              <Link href={`tel:${help.phone.replace(/[^\d+]/g, "")}`}>
                {help.phone}
              </Link>
            </Box>
          )}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
