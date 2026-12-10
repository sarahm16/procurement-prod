// workorder-details/tabs/AccountingTab/QuickBooksDocCards.jsx
//
// The Client Invoice and Vendor Bill(s) cards on the Accounting tab, and the
// hook that loads them. Opening the tab checks QuickBooks for payments (at
// most every 10 minutes per document) and moves the finance status along:
// invoice + every bill in QuickBooks → Invoiced / Billed; invoice paid →
// Client Paid.
import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import axios from "axios";
import { Alert, Box, Button, Link, Skeleton, Typography } from "@mui/material";
import ReceiptLongOutlinedIcon from "@mui/icons-material/ReceiptLongOutlined";
import RequestQuoteOutlinedIcon from "@mui/icons-material/RequestQuoteOutlined";
import SectionCard from "../../../../components/SectionCard";
import useAuthenticatedUser from "../../../../*/hooks/useAuthenticatedUser";
import BillDialog from "./BillDialog";
import InvoiceDialog from "./InvoiceDialog";
import { Blocked, DocSummary, LinkExisting, apiError, money } from "./quickbooksShared";

/**
 * GET /api/workorders/:id/accounting. onStatusMoved runs when opening the
 * tab (or creating something) moved the finance status, so the page can
 * refresh its status.
 */
export function useAccounting(workOrderId, { onStatusMoved } = {}) {
  const { user } = useAuthenticatedUser();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!workOrderId || !user?.id) return;
    try {
      const { data: d } = await axios.get(`/api/workorders/${workOrderId}/accounting`, { params: { user_id: user.id } });
      setData(d);
      setError("");
      if (d.status_moved) onStatusMoved?.(d.status_moved);
    } catch (e) {
      setError(apiError(e, "Couldn't load the invoice and bills"));
    }
  }, [workOrderId, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load();
  }, [load]);

  /** After a create, link or unlink: show the new state and refresh the page. */
  const update = useCallback(
    (d) => {
      setData(d);
      onStatusMoved?.();
    },
    [onStatusMoved],
  );
  /** After a change made through another work order (a child's bill). */
  const refreshAll = useCallback(async () => {
    await load();
    onStatusMoved?.();
  }, [load, onStatusMoved]);
  return { data, error, reload: load, update, refreshAll, user };
}

const financeOnly = "Accounting starts once the work order is sent to finance.";

export function InvoiceCard({ accounting, phase, parent, client }) {
  const { data, error, update, user } = accounting;
  const [open, setOpen] = useState(false);
  const inFinance = phase === "finance";

  // A child is invoiced on its parent.
  if (parent) {
    return (
      <SectionCard title="Client Invoice" icon={<ReceiptLongOutlinedIcon />}>
        <Typography sx={{ fontSize: "0.85rem", color: "text.secondary", mb: data?.invoice ? 1.5 : 0 }}>
          The client is invoiced once for the whole job, on the parent{" "}
          <Link component={RouterLink} to={`/workorders/${parent.id}`}>
            {parent.work_order_number}
          </Link>
          .
        </Typography>
        {data?.invoice && <DocSummary doc={data.invoice} label="Invoice" locked />}
      </SectionCard>
    );
  }

  const invoice = data?.invoice;
  const out = invoice && Math.abs(invoice.total - data.current_client_total) >= 0.01;
  return (
    <SectionCard title="Client Invoice" icon={<ReceiptLongOutlinedIcon />}>
      {error ? (
        <Alert severity="error">{error}</Alert>
      ) : !data ? (
        <Skeleton variant="rounded" height={64} />
      ) : invoice ? (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.25 }}>
          <DocSummary
            doc={invoice}
            label="Invoice"
            onUnlink={async () =>
              update((await axios.delete(`/api/workorders/${data.invoice_on}/accounting/invoice`, { data: { user_id: user?.id } })).data)
            }
          />
          {out && (
            <Alert severity="warning">
              The client price changed after this invoice: it's {money(data.current_client_total)} now, the invoice is{" "}
              {money(invoice.total)}. Update the invoice in QuickBooks if it should change.
            </Alert>
          )}
        </Box>
      ) : (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
            <Button
              size="small"
              variant="contained"
              startIcon={<ReceiptLongOutlinedIcon />}
              disabled={!inFinance}
              onClick={() => setOpen(true)}
            >
              Verify &amp; Create Invoice
            </Button>
            <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>
              {money(data.current_client_total)} to {client ?? "the client"}
            </Typography>
          </Box>
          <Blocked text={inFinance ? null : financeOnly} />
          <LinkExisting
            label="invoice"
            disabled={!inFinance}
            onLink={async (link) =>
              update((await axios.post(`/api/workorders/${data.invoice_on}/accounting/invoice/link`, { link, user_id: user?.id })).data)
            }
          />
        </Box>
      )}
      {data && (
        <InvoiceDialog
          open={open}
          onClose={() => setOpen(false)}
          workOrderId={data.invoice_on}
          onCreated={update}
        />
      )}
    </SectionCard>
  );
}

export function BillsCard({ accounting, phase }) {
  // A bill lives on the work order with the vendor (a child, on a job), so
  // after a change this page reloads its own view rather than using the reply.
  const { data, error, refreshAll, user } = accounting;
  const [billing, setBilling] = useState(null); // the bill row being created
  const bills = data?.bills ?? [];
  const inFinance = phase === "finance";

  return (
    <SectionCard
      title={bills.length > 1 ? "Vendor Bills" : "Vendor Bill"}
      icon={<RequestQuoteOutlinedIcon />}
      count={bills.length > 1 ? bills.length : null}
      disablePadding
    >
      {error ? (
        <Alert severity="error" sx={{ m: 2 }}>
          {error}
        </Alert>
      ) : !data ? (
        <Skeleton variant="rounded" height={64} sx={{ m: 2 }} />
      ) : bills.length === 0 ? (
        <Typography sx={{ fontSize: "0.85rem", color: "text.secondary", p: 2 }}>No vendor on this work order.</Typography>
      ) : (
        bills.map((b, i) => (
          <Box
            key={b.work_order_id}
            sx={{ px: 2, py: 1.5, borderTop: i ? 1 : 0, borderColor: "divider", display: "flex", flexDirection: "column", gap: 1.25 }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: "0.86rem", fontWeight: 600 }} noWrap>
                  {b.vendor?.company ?? "No vendor"}
                </Typography>
                {bills.length > 1 && (
                  <Typography sx={{ fontSize: "0.74rem", color: "text.secondary" }}>{b.work_order_number}</Typography>
                )}
              </Box>
              {!b.doc && (
                <>
                  <Typography sx={{ fontSize: "0.88rem", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                    {money(b.amount)}
                  </Typography>
                  <Button size="small" variant="contained" disabled={!inFinance} onClick={() => setBilling(b)}>
                    Verify &amp; Create Bill
                  </Button>
                </>
              )}
            </Box>
            {b.doc ? (
              <DocSummary
                doc={b.doc}
                label="Bill"
                onUnlink={async () => {
                  await axios.delete(`/api/workorders/${b.work_order_id}/accounting/bill`, { data: { user_id: user?.id } });
                  await refreshAll();
                }}
              />
            ) : (
              <>
                <Blocked text={inFinance ? null : financeOnly} />
                <LinkExisting
                  label="bill"
                  disabled={!inFinance}
                  onLink={async (link) => {
                    await axios.post(`/api/workorders/${b.work_order_id}/accounting/bill/link`, { link, user_id: user?.id });
                    await refreshAll();
                  }}
                />
              </>
            )}
          </Box>
        ))
      )}
      {billing && (
        <BillDialog
          open
          onClose={() => setBilling(null)}
          workOrderId={billing.work_order_id}
          workOrderNumber={bills.length > 1 ? billing.work_order_number : null}
          onCreated={refreshAll}
        />
      )}
    </SectionCard>
  );
}
