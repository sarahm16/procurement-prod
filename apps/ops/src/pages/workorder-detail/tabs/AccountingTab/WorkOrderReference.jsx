// workorder-details/tabs/AccountingTab/WorkOrderReference.jsx
//
// The right side of the invoice and bill dialogs: the work order's scope and
// its attachments (proposals, the vendor's invoice), with a preview, so the
// numbers can be checked without leaving the dialog.
import { useEffect, useState } from "react";
import axios from "axios";
import { Box, Link, MenuItem, Skeleton, TextField, Typography } from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";

const isPdf = (a) => a?.content_type === "application/pdf" || /\.pdf$/i.test(a?.file_name ?? "");
const isImage = (a) => /^image\//.test(a?.content_type ?? "");

export default function WorkOrderReference({ workOrderId }) {
  const [wo, setWo] = useState(null);
  const [pick, setPick] = useState("");

  useEffect(() => {
    let live = true;
    setWo(null);
    axios
      .get(`/api/workorders/${workOrderId}`)
      .then(({ data }) => {
        if (!live) return;
        setWo(data);
        // Start on a PDF if there is one: usually the proposal or vendor invoice.
        const files = data.attachments ?? [];
        setPick(String((files.find(isPdf) ?? files[0])?.id ?? ""));
      })
      .catch(() => live && setWo({ attachments: [] }));
    return () => {
      live = false;
    };
  }, [workOrderId]);

  if (!wo) return <Skeleton variant="rounded" height={260} />;
  const files = wo.attachments ?? [];
  const file = files.find((a) => String(a.id) === pick);

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <Box>
        <Typography sx={{ fontWeight: 700, color: "primary.main", mb: 1 }}>Scope of work</Typography>
        <Box
          sx={{
            p: 1.5,
            bgcolor: "action.hover",
            borderRadius: 1,
            maxHeight: files.length ? 160 : 420,
            overflowY: "auto",
            whiteSpace: "pre-wrap",
            fontSize: "0.85rem",
            lineHeight: 1.55,
            color: wo.scope_of_work ? "text.primary" : "text.secondary",
          }}
        >
          {wo.scope_of_work || "No scope of work."}
        </Box>
      </Box>
      {files.length > 0 && (
        <Box>
          <Typography sx={{ fontWeight: 700, color: "primary.main", mb: 1 }}>Attachments</Typography>
          <TextField select size="small" fullWidth value={pick} onChange={(e) => setPick(e.target.value)} sx={{ mb: 1 }}>
            {files.map((a) => (
              <MenuItem key={a.id} value={String(a.id)}>
                {a.file_name}
              </MenuItem>
            ))}
          </TextField>
          {file && (
            <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1, overflow: "hidden" }}>
              {isPdf(file) ? (
                <Box component="iframe" title={file.file_name} src={file.blob_url} sx={{ width: 1, height: 420, border: 0, display: "block" }} />
              ) : isImage(file) ? (
                <Box component="img" src={file.blob_url} alt={file.file_name} sx={{ width: 1, maxHeight: 420, objectFit: "contain", display: "block" }} />
              ) : (
                <Typography variant="body2" sx={{ p: 2, color: "text.secondary" }}>
                  No preview for this file.
                </Typography>
              )}
              <Box sx={{ px: 1.5, py: 0.75, borderTop: 1, borderColor: "divider" }}>
                <Link href={file.blob_url} target="_blank" rel="noopener noreferrer" sx={{ fontSize: "0.8rem", display: "inline-flex", gap: 0.5, alignItems: "center" }}>
                  Open in a new tab <OpenInNewIcon sx={{ fontSize: 14 }} />
                </Link>
              </Box>
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}
