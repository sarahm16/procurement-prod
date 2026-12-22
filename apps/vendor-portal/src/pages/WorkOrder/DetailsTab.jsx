// src/pages/WorkOrder/DetailsTab.jsx — the site, scope, what you're paid, and
// where the visit stands.
import { Alert, Box, Button, Chip, Link, Paper, Stack, Table, TableBody, TableCell, TableRow, Typography } from "@mui/material";
import DirectionsOutlinedIcon from "@mui/icons-material/DirectionsOutlined";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import { fmtDate, fullAddress, isOverdue, statusColor } from "../WorkOrders/workOrderHelpers";
import { money } from "./workOrderView";
import NteRequestsSection from "./NteRequestsSection";

export const Section = ({ title, action, children }) => (
  <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
    {title && (
      <Box sx={{ display: "flex", alignItems: "center", mb: 1 }}>
        <Typography sx={{ fontWeight: 700, flex: 1 }}>{title}</Typography>
        {action}
      </Box>
    )}
    {children}
  </Paper>
);

const Fact = ({ label, children }) => (
  <Box sx={{ minWidth: 0 }}>
    <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
      {label}
    </Typography>
    <Box sx={{ fontWeight: 600 }}>{children}</Box>
  </Box>
);

function Pay({ wo }) {
  // Approved NTE increases come through as their own lines.
  const increases = (wo.services ?? []).filter((s) => s.increase);
  if (wo.rates) {
    return (
      <Section title="Your rates">
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 1 }}>
          You're paid per {wo.rates[0]?.unit ?? "unit"} completed, at these rates.
        </Typography>
        <Table size="small">
          <TableBody>
            {wo.rates.map((r) => (
              <TableRow key={r.label} sx={{ "&:last-child td": { border: 0 } }}>
                <TableCell sx={{ pl: 0 }}>{r.label}</TableCell>
                <TableCell align="right" sx={{ pr: 0, fontWeight: 600, color: r.rate == null ? "text.secondary" : undefined }}>
                  {r.rate == null ? "Not set yet" : `${money(r.rate)} / ${r.unit}`}
                </TableCell>
              </TableRow>
            ))}
            {increases.map((s) => (
              <TableRow key={`inc-${s.id}`} sx={{ "&:last-child td": { border: 0 } }}>
                <TableCell sx={{ pl: 0 }}>{s.name}</TableCell>
                <TableCell align="right" sx={{ pr: 0, fontWeight: 600 }}>
                  + {money(s.price)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>
    );
  }
  if (!wo.services?.length) return null;
  return (
    <Section title="Your price">
      <Table size="small">
        <TableBody>
          {wo.services.map((s) => (
            <TableRow key={s.id}>
              <TableCell sx={{ pl: 0 }}>{s.name}</TableCell>
              <TableCell align="right" sx={{ pr: 0, fontWeight: 600 }}>
                {s.price == null ? "—" : money(s.price)}
              </TableCell>
            </TableRow>
          ))}
          <TableRow sx={{ "& td": { border: 0, fontWeight: 700 } }}>
            <TableCell sx={{ pl: 0 }}>Total</TableCell>
            <TableCell align="right" sx={{ pr: 0 }}>
              {wo.total == null ? "—" : money(wo.total)}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </Section>
  );
}

export default function DetailsTab({ wo, goTo }) {
  const address = fullAddress(wo.site);
  const late = isOverdue(wo);
  const v = wo.visit;
  return (
    <Stack spacing={2}>
      {wo.reopened && (
        <Alert severity="error">
          <strong>Reopened.</strong> We sent this work order back. Check Messages for what's needed, then check out again when it's done.
        </Alert>
      )}
      {v.locked && wo.status !== "Cancelled" && (
        <Alert severity="success">This work order is complete and with our accounting team.</Alert>
      )}
      {wo.status === "Cancelled" && <Alert severity="warning">This work order was cancelled.</Alert>}

      <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(4, auto)" }, justifyContent: "start", columnGap: 4, rowGap: 2 }}>
        <Fact label="Status">
          <Chip size="small" label={wo.status} color={statusColor(wo.status)} />
        </Fact>
        <Fact label="Complete no later than">
          <Box component="span" sx={{ color: late ? "error.main" : undefined }}>
            {fmtDate(wo.due_date)}
            {late ? " · past due" : ""}
          </Box>
        </Fact>
        {wo.start_date && <Fact label="Start">{fmtDate(wo.start_date)}</Fact>}
        {wo.type && <Fact label="Type">{wo.type}</Fact>}
      </Paper>

      {!v.locked && !v.checked_out && (
        <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
          <Typography sx={{ flex: 1, minWidth: 200 }}>
            {v.checked_in_at
              ? `You checked in ${new Date(v.checked_in_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}. Add your photos and check out when you're done.`
              : "When you get to the site, check in."}
          </Typography>
          <Button variant="contained" size="large" onClick={() => goTo(v.checked_in_at ? "checkout" : "checkin")}>
            {v.checked_in_at ? "Go to Check Out" : "Check In"}
          </Button>
        </Paper>
      )}

      <Section title="Site">
        <Typography sx={{ fontWeight: 600 }}>{[wo.site?.client, wo.site?.name].filter(Boolean).join(" · ")}</Typography>
        {address && (
          <Typography sx={{ color: "text.secondary", display: "flex", gap: 0.5, alignItems: "flex-start", mt: 0.25 }}>
            <PlaceOutlinedIcon sx={{ fontSize: 18, mt: "2px" }} />
            {address}
          </Typography>
        )}
        {address && (
          <Button
            component={Link}
            href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`}
            target="_blank"
            rel="noopener noreferrer"
            startIcon={<DirectionsOutlinedIcon />}
            variant="outlined"
            sx={{ mt: 1.5 }}
          >
            Directions
          </Button>
        )}
      </Section>

      <Section title="Scope of work">
        <Typography sx={{ whiteSpace: "pre-wrap", color: wo.scope_of_work ? "text.primary" : "text.secondary" }}>
          {wo.scope_of_work || "No scope of work yet."}
        </Typography>
      </Section>

      {wo.program?.equipment_type && (
        <Section
          title={`${wo.program.equipment_type}s`}
          action={
            <Button size="small" onClick={() => goTo("equipment")}>
              Go to Equipment
            </Button>
          }
        >
          <Typography>
            {wo.program.units_done} of {wo.program.units} units done.
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
            Fill in each unit's form and photos on the Equipment tab. Every unit has to be done before you can check out.
          </Typography>
        </Section>
      )}

      <Pay wo={wo} />
      <NteRequestsSection wo={wo} />
    </Stack>
  );
}
