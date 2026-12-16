// src/App.jsx — the vendor portal's pages.
//
//   /sign-in      public
//   /                  work orders
//   /work-orders/:id   one work order (the link in release and message emails)
//   /documents
//   /team         vendor admins only
//   anything else → /
import { Navigate, Route, Routes } from "react-router-dom";
import { PortalLayout, RequireAuth, SignInPage } from "@sarlacc/portal";
import { PORTAL } from "./config";
import VendorHelp from "./components/help/VendorHelp";
import { useColorMode } from "./theme/ThemeProvider";
import DocumentsPage from "./pages/Documents/DocumentsPage";
import TeamPage from "./pages/Team/TeamPage";
import WorkOrdersPage from "./pages/WorkOrders/WorkOrdersPage";
import WorkOrderPage from "./pages/WorkOrder/WorkOrderPage";

// "Help & support" opens the vendor message form (components/help/VendorHelp).
// Added here rather than in config.js, which api.js also reads.
const LAYOUT = { ...PORTAL, help: { ...PORTAL.help, Component: VendorHelp } };

export default function App() {
  const { mode, toggleColorMode } = useColorMode();
  const colorMode = { mode, toggle: toggleColorMode };
  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage config={PORTAL} />} />
      <Route element={<RequireAuth />}>
        <Route element={<PortalLayout config={LAYOUT} colorMode={colorMode} />}>
          <Route index element={<WorkOrdersPage />} />
          <Route path="work-orders/:id" element={<WorkOrderPage />} />
          <Route path="documents" element={<DocumentsPage />} />
          <Route path="team" element={<TeamPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
