// src/pages/WorkOrder/MessagesPanel.jsx — "Notes & Communication": the
// conversation with NFC about one work order, laid out like the old portal
// (write a note at the top, newest notes first below it).
//
// Our team is emailed when you send one; you're emailed when they reply.
// Checks for new notes every 30 seconds while the page is open.
import { useCallback, useEffect, useState } from "react";
import { Alert, Box, Button, CircularProgress, Paper, Stack, TextField, Typography } from "@mui/material";
import { errorMessage } from "@sarlacc/portal";
import api from "../../api";
import { fmtWhen } from "../WorkOrders/workOrderFormat";

const POLL_MS = 30000;

export default function MessagesPanel({ workOrderId, refreshKey = 0 }) {
  const [messages, setMessages] = useState(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const base = `/work-orders/${workOrderId}/messages`;

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(base);
      setMessages(data);
      setError("");
    } catch (e) {
      setError(errorMessage(e, "Couldn't load notes."));
    }
  }, [base]);

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), POLL_MS);
    return () => clearInterval(t);
  }, [load, refreshKey]);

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

  const newestFirst = messages ? [...messages].reverse() : null;

  return (
    <Stack spacing={2}>
      <Paper variant="outlined" sx={{ p: 2, bgcolor: "action.hover", borderStyle: "solid" }}>
        <Typography variant="body2" sx={{ fontWeight: 700, mb: 1 }}>
          Add a note
        </Typography>
        <TextField
          fullWidth
          multiline
          minRows={3}
          maxRows={8}
          placeholder="Ask a question or share an update…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
          }}
          sx={{ bgcolor: "background.paper" }}
          slotProps={{ htmlInput: { maxLength: 2000, "aria-label": "Note" } }}
        />
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mt: 1, gap: 1 }}>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            Our team is emailed when you send a note.
          </Typography>
          <Button variant="contained" onClick={send} disabled={sending || !text.trim()} sx={{ whiteSpace: "nowrap", flexShrink: 0 }} startIcon={sending ? <CircularProgress size={16} color="inherit" /> : null}>
            Send note
          </Button>
        </Box>
        {error && messages && (
          <Alert severity="error" sx={{ mt: 1 }} onClose={() => setError("")}>
            {error}
          </Alert>
        )}
      </Paper>

      {!newestFirst ? (
        error ? (
          <Alert severity="error">{error}</Alert>
        ) : (
          <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
            <CircularProgress size={24} />
          </Box>
        )
      ) : newestFirst.length === 0 ? (
        <Alert severity="info">No notes yet. Use the form above to start the conversation with our team.</Alert>
      ) : (
        <Stack spacing={1.25} sx={{ maxHeight: 620, overflowY: "auto", pr: 0.5 }}>
          {newestFirst.map((m) => {
            const ours = m.author?.kind === "nfc";
            return (
              <Box
                key={m.id}
                sx={{
                  p: 1.5,
                  borderRadius: 1.5,
                  border: 1,
                  borderColor: "divider",
                  borderLeft: 4,
                  borderLeftColor: ours ? "primary.main" : m.mine ? "secondary.main" : "divider",
                  bgcolor: "background.paper",
                }}
              >
                <Box sx={{ display: "flex", alignItems: "baseline", gap: 1, flexWrap: "wrap", mb: 0.5 }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    {m.mine ? "You" : m.author?.name ?? "Someone"}
                  </Typography>
                  {ours && (
                    <Typography variant="caption" sx={{ color: "primary.main", fontWeight: 700 }}>
                      NFC
                    </Typography>
                  )}
                  <Typography variant="caption" sx={{ color: "text.secondary", ml: "auto" }}>
                    {fmtWhen(m.created_at)}
                  </Typography>
                </Box>
                <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {m.content}
                </Typography>
              </Box>
            );
          })}
        </Stack>
      )}
    </Stack>
  );
}
