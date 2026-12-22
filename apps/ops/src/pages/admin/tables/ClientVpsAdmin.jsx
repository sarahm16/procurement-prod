// pages/admin/tables/ClientVpsAdmin.jsx — Admin → Client VPs.
//
// Pick the VP for each of a client's service lines, plus a default VP for any
// line without one. Exhibits go out from PandaDoc with that VP as "Sender".
// Changes save as soon as you pick someone, and land in the client's
// activity log.
import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Typography from "@mui/material/Typography";
import Button from "@mui/material/Button";
import PlaylistAddCheckIcon from "@mui/icons-material/PlaylistAddCheck";
import MasterDetailManager from "../components/MasterDetailManager";
import VpPicker from "./VpPicker";
import BulkAssignVpDialog from "./BulkAssignVpDialog";
import useAuthenticatedUser from "../../../*/hooks/useAuthenticatedUser";

const keyOf = (clientId, lineId) => `${clientId}:${lineId}`;
const errorOf = (e, fallback) => e?.response?.data?.error ?? fallback;

function ClientVpsAdmin() {
  const { user } = useAuthenticatedUser();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [clients, setClients] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [vps, setVps] = useState({ default_vp: null, assignments: [] });
  const [saving, setSaving] = useState(null); // "default" | "client:line"
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    Promise.all([axios.get("/api/client-vps"), axios.get("/api/clients"), axios.get("/api/employees")])
      .then(([v, c, e]) => {
        setVps(v.data);
        setClients(c.data ?? []);
        setEmployees((e.data ?? []).slice().sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")));
      })
      .catch((e) => setLoadError(errorOf(e, "Couldn't load client VPs.")))
      .finally(() => setLoading(false));
  }, []);

  const byLine = useMemo(() => new Map(vps.assignments.map((a) => [keyOf(a.client_id, a.service_line_id), a.vp])), [vps]);

  const save = async (key, url, employee) => {
    setSaving(key);
    setSaved(null);
    setError("");
    try {
      const { data } = await axios.put(url, { employee_id: employee?.id ?? null, user_id: user?.id });
      setVps(data);
      setSaved(key);
      setTimeout(() => setSaved((s) => (s === key ? null : s)), 1500);
    } catch (e) {
      setError(errorOf(e, "Couldn't save that. Try again."));
    } finally {
      setSaving(null);
    }
  };

  const defaultName = vps.default_vp && !vps.default_vp.terminated ? vps.default_vp.name : null;

  const renderDetail = (client) => {
    const lines = client?.service_lines ?? [];
    return (
      <Box sx={{ border: (t) => `1px solid ${t.palette.divider}`, borderRadius: 2, overflow: "hidden", display: "flex", flexDirection: "column", minHeight: 0 }}>
        <Box sx={{ px: 2, py: 1.25, borderBottom: (t) => `1px solid ${t.palette.divider}` }}>
          <Typography sx={{ fontWeight: 700, fontSize: "0.95rem" }}>{client.client}</Typography>
          <Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
            VP per service line. Leave one empty to use the default{defaultName ? ` (${defaultName})` : ""}.
          </Typography>
        </Box>
        <Box sx={{ overflow: "auto" }}>
          {lines.length === 0 ? (
            <Typography sx={{ p: 2, fontSize: "0.82rem", color: "text.disabled" }}>This client has no service lines.</Typography>
          ) : (
            lines.map((line) => {
              const key = keyOf(client.id, line.id);
              const vp = byLine.get(key) ?? null;
              return (
                <Box
                  key={line.id}
                  sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, px: 2, py: 1, borderBottom: (t) => `1px solid ${t.palette.divider}` }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: "0.85rem", fontWeight: 600 }}>{line.name}</Typography>
                    {(!vp || vp.terminated) && (
                      <Typography sx={{ fontSize: "0.72rem", color: defaultName && !vp ? "text.secondary" : "warning.main" }}>
                        {vp?.terminated ? `${vp.name} has left. ` : ""}
                        {defaultName ? `Uses the default: ${defaultName}` : "No VP and no default set"}
                      </Typography>
                    )}
                  </Box>
                  <VpPicker
                    employees={employees}
                    value={vp}
                    placeholder={defaultName ? `Default: ${defaultName}` : "Pick a VP"}
                    saving={saving === key}
                    saved={saved === key}
                    onChange={(e) => save(key, `/api/client-vps/${client.id}/${line.id}`, e)}
                  />
                </Box>
              );
            })
          )}
        </Box>
      </Box>
    );
  };

  return (
    <Box sx={{ height: "100%", minHeight: 0, display: "flex", flexDirection: "column", gap: 1.5 }}>
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 2 }}>
        <Box sx={{ flex: 1 }}>
          <Typography sx={{ fontFamily: '"Barlow Condensed", sans-serif', fontWeight: 700, fontSize: "1.1rem" }}>Client VPs</Typography>
          <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>
            Exhibits for a client's service line go out from PandaDoc with this VP as the Sender.
          </Typography>
        </Box>
        <Button
          size="small"
          variant="outlined"
          startIcon={<PlaylistAddCheckIcon />}
          disabled={loading || clients.length === 0}
          onClick={() => setBulkOpen(true)}
        >
          Bulk assign
        </Button>
      </Box>
      {notice && (
        <Alert severity="success" onClose={() => setNotice("")}>
          {notice}
        </Alert>
      )}

      {loadError && <Alert severity="error">{loadError}</Alert>}
      {error && (
        <Alert severity="error" onClose={() => setError("")}>
          {error}
        </Alert>
      )}

      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 2,
          px: 2,
          py: 1.5,
          border: (t) => `1px solid ${t.palette.divider}`,
          borderRadius: 2,
        }}
      >
        <Box>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Typography sx={{ fontSize: "0.9rem", fontWeight: 700 }}>Default VP</Typography>
            {!loading && !defaultName && <Chip size="small" color="warning" variant="outlined" label="Not set" sx={{ height: 20, fontSize: "0.68rem" }} />}
          </Box>
          <Typography sx={{ fontSize: "0.75rem", color: "text.secondary" }}>
            Used for any client service line without its own VP.
          </Typography>
        </Box>
        <VpPicker
          employees={employees}
          value={vps.default_vp}
          placeholder="Pick the default VP"
          saving={saving === "default"}
          saved={saved === "default"}
          onChange={(e) => save("default", "/api/client-vps/default", e)}
        />
      </Box>

      <Box sx={{ flex: 1, minHeight: 0 }}>
        <MasterDetailManager
          items={clients}
          loading={loading}
          title="Clients"
          getItemLabel={(c) => c.client}
          // How many of its lines have their own VP
          getItemCount={(c) => (c.service_lines ?? []).filter((l) => byLine.has(keyOf(c.id, l.id))).length}
          renderDetail={renderDetail}
          emptyMessage="Select a client to set its VPs."
        />
      </Box>

      <BulkAssignVpDialog
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        clients={clients}
        employees={employees}
        byLine={byLine}
        defaultName={defaultName}
        userId={user?.id}
        onSaved={(data) => {
          const { changed, ...rest } = data;
          setVps(rest);
          setBulkOpen(false);
          setNotice(changed ? `Updated ${changed} client service line${changed === 1 ? "" : "s"}.` : "Nothing to change: those lines already had that VP.");
        }}
      />
    </Box>
  );
}

export default ClientVpsAdmin;
