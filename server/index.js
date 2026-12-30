import dotenv from "dotenv";

dotenv.config();

import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
// import path from "path";
// import { fileURLToPath } from "url";

// app service object id (principal id): 665ddbea-342d-4a6c-ba90-86d7b9769cb9

// Routes
import clientsRouter from "./routes/clients.js";
import webhooksRouter from "./routes/webhooks/index.js";
import serviceLinesRouter from "./routes/serviceLines.js";
import tradesRouter from "./routes/trades.js";
import softwaresRouter from "./routes/softwares.js";
import vendorStatusesRouter from "./routes/vendorStatuses.js";
import vendorsRouter from "./routes/vendors.js";
import rolesRouter from "./routes/roles.js";
import employeesRouter from "./routes/employees.js";
import notesRouter from "./routes/notes.js";
import contactRolesRouter from "./routes/contactRoles.js";
import serviceTypesRouter from "./routes/serviceTypes.js";
import contractsRouter from "./routes/contracts.js";
import sitesRouter from "./routes/sites.js";
import internalRolesRouter from "./routes/internalRoles.js";
import roleEntityTypesRouter from "./routes/roleEntityTypes.js";
import roleAssignmentsRouter from "./routes/roleAssignments.js";
import pandadocRouter from "./routes/pandadoc.js";
import workordersRouter from "./routes/workorders.js";
import sourcingRouter from "./routes/sourcing.js";
import handoffRulesRouter from "./routes/handoffRules.js";
import portalAuthRouter from "./routes/portal/auth.js";
import clientPortalAuthRouter from "./routes/clientPortal/auth.js";
import quickbooksRouter from "./routes/quickbooks.js";
import textRequestRouter from "./routes/textRequest.js";
import dashboardRouter from "./routes/dashboard.js";
import reportsRouter from "./routes/reports.js";
import programWorkOrdersRouter from "./routes/programWorkOrders.js";
import vendorPortalUsersRouter from "./routes/vendorPortalUsers.js";
import portalWorkOrdersRouter from "./routes/portal/workOrders.js";
import portalWorkOrderMessagesRouter from "./routes/portal/workOrderMessages.js";
import portalWorkOrderUnitsRouter from "./routes/portal/workOrderUnits.js";
import portalDocumentsRouter from "./routes/portal/documents.js";
import portalSupportRouter from "./routes/portal/support.js";
import portalWorkOrderNteRouter from "./routes/portal/workOrderNte.js";
import clientVpRoutes from "./routes/clientVpRoutes.js";
import clientPortalWorkOrdersRouter from "./routes/clientPortal/workOrders.js";
import clientPortalWorkOrderMessagesRouter from "./routes/clientPortal/workOrderMessages.js";
import clientPortalUsersRouter from "./routes/clientPortalUsers.js";
import clientPortalWorkOrderNteRouter from "./routes/clientPortal/workOrderNte.js";
import clientPortalSitesRouter from "./routes/clientPortal/sites.js";
import clientPortalUsersSelfServiceRouter from "./routes/clientPortal/users.js";

import prisma from "./db.js";

// const __filename = fileURLToPath(import.meta.url);
// const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;

// main app file — mounted once, and NOTE the ordering
app.use("/api/webhooks", webhooksRouter); // raw-body routes

if (process.env.NODE_ENV !== "production") {
  app.use(cors({ origin: "http://localhost:5174" || "http://localhost:5175" }));
}

app.use(express.json());
app.use(cookieParser());

// app.set("trust proxy", 1); // only if the server runs behind Azure App Service,
//                            // a load balancer or a reverse proxy; see notes

app.get("/", (req, res) => {
  res.send("Hello World!");
});

app.use("/api/clients", clientsRouter(prisma));
app.use("/api/softwares", softwaresRouter(prisma));
app.use("/api/serviceLines", serviceLinesRouter(prisma));
app.use("/api/trades", tradesRouter(prisma));
app.use("/api/vendorStatuses", vendorStatusesRouter(prisma));
app.use("/api/vendors", vendorsRouter(prisma));
app.use("/api/roles", rolesRouter(prisma));
app.use("/api/employees", employeesRouter(prisma));
app.use("/api/notes", notesRouter(prisma));
app.use("/api/contactRoles", contactRolesRouter(prisma));
app.use("/api/service-types", serviceTypesRouter(prisma));
app.use("/api/contracts", contractsRouter(prisma));
app.use("/api/sites", sitesRouter(prisma));
app.use("/api/internalRoles", internalRolesRouter(prisma));
app.use("/api/roleEntityTypes", roleEntityTypesRouter(prisma));
app.use("/api/roleAssignments", roleAssignmentsRouter(prisma));
app.use("/api/workorders", workordersRouter(prisma));
app.use("/api/pandadoc", pandadocRouter);
app.use("/api/sourcing", sourcingRouter(prisma));
app.use("/api/handoff-rules", handoffRulesRouter(prisma));
app.use("/api/portal/auth", portalAuthRouter(prisma));
app.use("/api/client-portal/users", clientPortalUsersSelfServiceRouter(prisma));

app.use("/api/client-portal/auth", clientPortalAuthRouter(prisma));
app.use(
  "/api/client-portal/work-orders/:id/nte-requests",
  clientPortalWorkOrderNteRouter(prisma),
);

app.use(
  "/api/client-portal/work-orders/:id/messages",
  clientPortalWorkOrderMessagesRouter(prisma),
);
app.use("/api/client-portal/sites", clientPortalSitesRouter(prisma));

app.use("/api/client-portal/work-orders", clientPortalWorkOrdersRouter(prisma));

app.use("/api/quickbooks", quickbooksRouter(prisma));
app.use("/api/text-request", textRequestRouter(prisma));
app.use("/api/dashboard", dashboardRouter(prisma));
app.use("/api/reports", reportsRouter(prisma));
app.use(
  "/api/portal/work-orders/:id/nte-requests",
  portalWorkOrderNteRouter(prisma),
);

app.use("/api/program-work-orders", programWorkOrdersRouter(prisma));
app.use("/api/vendors/:vendorId/portal-users", vendorPortalUsersRouter(prisma));
app.use(
  "/api/portal/work-orders/:id/units",
  portalWorkOrderUnitsRouter(prisma),
);
app.use(
  "/api/portal/work-orders/:id/messages",
  portalWorkOrderMessagesRouter(prisma),
);

app.use("/api/portal/work-orders", portalWorkOrdersRouter(prisma));
app.use("/api/portal/documents", portalDocumentsRouter(prisma));
app.use("/api/portal/support", portalSupportRouter(prisma));
app.use("/api/client-vps", clientVpRoutes(prisma));
app.use("/api/clients/:clientId/portal-users", clientPortalUsersRouter(prisma));

// Catch-all LAST — hands everything else to React Router
// app.get("/*splat", (req, res) => {
//   res.sendFile(path.join(__dirname, "../apps/ops/dist/index.html"));
// });

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
