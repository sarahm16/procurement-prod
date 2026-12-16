// src/pages/WorkOrder/equipment/BarcodeScannerModal.jsx — the old portal's
// scanner, kept the same so crews recognize it. Uses the phone's back camera;
// the first barcode it reads is passed to onScan and the scanner closes.
// "Type it instead" covers a sticker the camera can't read.
//
// Needs the same package as the old app:  npm install react-qr-barcode-scanner
import { useState } from "react";
import { Alert, Box, Button, IconButton, Modal, Paper, Stack, TextField, Typography } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import QrCodeScannerIcon from "@mui/icons-material/QrCodeScanner";
import CameraAltOutlinedIcon from "@mui/icons-material/CameraAltOutlined";
import KeyboardOutlinedIcon from "@mui/icons-material/KeyboardOutlined";
import BarcodeScanner from "react-qr-barcode-scanner";

const Corner = ({ sx }) => (
  <Box sx={{ position: "absolute", width: 40, height: 40, borderColor: "primary.light", ...sx }} />
);

export default function BarcodeScannerModal({ open, onClose, onScan, title = "Scan equipment barcode" }) {
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");
  const [cameraError, setCameraError] = useState("");
  // Stop the camera before closing; some phones freeze the camera otherwise.
  const [stop, setStop] = useState(false);

  const close = () => {
    setStop(true);
    setTimeout(() => {
      setStop(false);
      onClose();
    }, 0);
  };
  const finish = (code) => {
    const v = String(code ?? "").trim();
    if (!v) return;
    setTyping(false);
    setTyped("");
    onScan(v);
    close();
  };

  return (
    <Modal open={open} onClose={close}>
      <Box sx={{ width: "100vw", height: "100dvh", bgcolor: "background.paper", display: "flex", flexDirection: "column" }}>
        <Paper elevation={3} sx={{ p: 2, borderRadius: 0, display: "flex", alignItems: "center", gap: 1.5, zIndex: 10 }}>
          <QrCodeScannerIcon color="primary" sx={{ fontSize: 28 }} />
          <Typography variant="h6" sx={{ fontWeight: 700, flex: 1 }}>
            {title}
          </Typography>
          <IconButton onClick={close} edge="end" aria-label="Close">
            <CloseIcon />
          </IconButton>
        </Paper>

        {typing ? (
          <Box sx={{ p: 2 }}>
            <TextField
              fullWidth
              autoFocus
              label="Barcode"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && finish(typed)}
              slotProps={{ htmlInput: { maxLength: 50, autoCapitalize: "characters" } }}
            />
            <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
              <Button fullWidth size="large" onClick={() => setTyping(false)}>
                Back to camera
              </Button>
              <Button fullWidth size="large" variant="contained" disabled={!typed.trim()} onClick={() => finish(typed)}>
                Continue
              </Button>
            </Stack>
          </Box>
        ) : (
          <>
            <Box sx={{ p: 2 }}>
              <Alert severity="info" icon={<CameraAltOutlinedIcon />}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  Position the barcode within the frame
                </Typography>
                <Typography variant="caption" sx={{ display: "block" }}>
                  • Make sure it's well lit and in focus
                </Typography>
                <Typography variant="caption" sx={{ display: "block" }}>
                  • Hold your phone steady; it scans on its own
                </Typography>
              </Alert>
              {cameraError && (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  {cameraError}
                </Alert>
              )}
            </Box>
            <Box sx={{ flex: 1, position: "relative", bgcolor: "black", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
              {open && (
                <BarcodeScanner
                  facingMode="environment"
                  stopStream={stop}
                  onUpdate={(err, result) => result && finish(result.getText?.() ?? result.text)}
                  onError={() => setCameraError("The camera didn't start. Allow camera access for this site, or type the barcode instead.")}
                />
              )}
              <Box
                sx={{
                  position: "absolute",
                  width: "80%",
                  maxWidth: 400,
                  aspectRatio: "3/2",
                  border: 3,
                  borderColor: "primary.main",
                  borderRadius: 2,
                  pointerEvents: "none",
                  boxShadow: "0 0 0 9999px rgba(0,0,0,0.5)",
                }}
              >
                <Corner sx={{ top: -2, left: -2, borderTop: 6, borderLeft: 6, borderRadius: "8px 0 0 0" }} />
                <Corner sx={{ top: -2, right: -2, borderTop: 6, borderRight: 6, borderRadius: "0 8px 0 0" }} />
                <Corner sx={{ bottom: -2, left: -2, borderBottom: 6, borderLeft: 6, borderRadius: "0 0 0 8px" }} />
                <Corner sx={{ bottom: -2, right: -2, borderBottom: 6, borderRight: 6, borderRadius: "0 0 8px 0" }} />
              </Box>
              <Button
                variant="contained"
                color="inherit"
                startIcon={<KeyboardOutlinedIcon />}
                onClick={() => setTyping(true)}
                // Always white on the camera view, so dark text in both modes.
                sx={{ position: "absolute", bottom: 32, bgcolor: "rgba(255,255,255,0.95)", color: "#1f2937", "&:hover": { bgcolor: "#fff" } }}
              >
                Type it instead
              </Button>
            </Box>
          </>
        )}
      </Box>
    </Modal>
  );
}
