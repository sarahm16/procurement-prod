// src/pages/WorkOrder/MessagesPanel.jsx — the conversation with NFC about
// one work order. Our team is emailed when you post; you're emailed when
// they reply. Checks for new messages every 30 seconds while the page is open.
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Box, Button, CircularProgress, Paper, Stack, TextField, Typography } from "@mui/material";
import SendIcon from "@mui/icons-material/Send";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";
import { fmtWhen } from "../WorkOrders/workOrderFormat";

const POLL_MS = 30000;

export default function MessagesPanel({ workOrderId }) {
  const [messages, setMessages] = useState(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const list = useRef(null);
  const base = `/work-orders/${workOrderId}/messages`;

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(base);
      setMessages(data);
      setError("");
    } catch (e) {
      setError(errorMessage(e, "Couldn't load messages."));
    }
  }, [base]);

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), POLL_MS);
    return () => clearInterval(t);
  }, [load]);
  // Keep the newest message in view (inside the panel, not the page).
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages?.length]);

  const send = async () => {
    const content = text.trim();
    if (!content) return;
    setSending(true);
    setError("");
    try {
      const { data } = await api.post(base, { content });
      setMessages((m) => [...(m ?? []), data]);
      setText("");
    } catch (e) {
      setError(errorMessage(e, "Couldn't send. Try again."));
    } finally {
      setSending(false);
    }
  };

  return (
    <Paper variant="outlined" sx={{ display: "flex", flexDirection: "column" }}>
      <Box sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: "divider" }}>
        <Typography sx={{ fontWeight: 700 }}>Messages with NFC</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          Questions or changes? Our team is emailed when you write.
        </Typography>
      </Box>
      <Box ref={list} sx={{ p: 2, overflowY: "auto", minHeight: 160, maxHeight: { xs: 420, md: 460 } }}>
        {!messages ? (
          error ? (
            <Alert severity="error">{error}</Alert>
          ) : (
            <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
              <CircularProgress size={24} />
            </Box>
          )
        ) : messages.length === 0 ? (
          <Typography variant="body2" sx={{ color: "text.secondary", textAlign: "center", py: 4 }}>
            No messages yet.
          </Typography>
        ) : (
          <Stack spacing={1.5}>
            {messages.map((m) => (
              <Box key={m.id} sx={{ alignSelf: m.mine ? "flex-end" : "flex-start", maxWidth: "88%" }}>
                <Typography
                  variant="caption"
                  sx={{ color: "text.secondary", display: "block", textAlign: m.mine ? "right" : "left", px: 0.5 }}
                >
                  {m.mine ? "You" : m.author?.kind === "nfc" ? `${m.author.name} · NFC` : m.author?.name} · {fmtWhen(m.created_at)}
                </Typography>
                <Box
                  sx={{
                    px: 1.75,
                    py: 1.1,
                    borderRadius: 2,
                    whiteSpace: "pre-wrap",
                    overflowWrap: "anywhere",
                    bgcolor: m.mine ? "primary.main" : "action.hover",
                    color: m.mine ? "primary.contrastText" : "text.primary",
                  }}
                >
                  {m.content}
                </Box>
              </Box>
            ))}
          </Stack>
        )}
      </Box>
      <Box sx={{ p: 1.5, borderTop: 1, borderColor: "divider", display: "flex", gap: 1, alignItems: "flex-end" }}>
        <TextField
          fullWidth
          multiline
          maxRows={5}
          size="small"
          placeholder="Write a message…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
          }}
          slotProps={{ htmlInput: { maxLength: 2000, "aria-label": "Message" } }}
        />
        <Button variant="contained" onClick={send} disabled={sending || !text.trim()} sx={{ minWidth: 0, px: 2, height: 40 }} aria-label="Send">
          {sending ? <CircularProgress size={18} color="inherit" /> : <SendIcon fontSize="small" />}
        </Button>
      </Box>
      {error && messages && (
        <Alert severity="error" sx={{ m: 1.5, mt: 0 }} onClose={() => setError("")}>
          {error}
        </Alert>
      )}
    </Paper>
  );
}
