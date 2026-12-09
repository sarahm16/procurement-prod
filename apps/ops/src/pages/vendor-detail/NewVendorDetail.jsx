// Libraries
import { useParams } from "react-router-dom";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import axios from "axios";

// Local Components
import DetailPageHeader from "../../components/DetailPageLayout/DetailPageHeader";
import DetailPageLayout from "../../components/DetailPageLayout/DetailPageLayout";

// Tabs
import VendorDetailsTab from "./tabs/DetailsTab/VendorDetailsTab";
import ActivityLog from "../../components/DetailPageLayout/ActivityLog";
import VendorDocumentationTab from "./tabs/Documentation/VendorDocumentationTab";
import SitesTab from "./tabs/SitesTab/SitesTab";
import VendorTextTab from "./tabs/TextsTab/VendorTextsTab";

// Local Functions
import { sendEmailFromHTML } from "../../*/api/microsoftApi";
import { useVendorStatuses } from "../../*/hooks/useVendorStatuses";
import useAuthenticatedUser from "../../*/hooks/useAuthenticatedUser";
import {
  useVendorNotes,
  useVendorDetails,
  useVendorActions,
  useVendorActivity,
  VendorDetailProvider,
} from "./VendorDetailProvider";
import WorkOrdersTab from "./tabs/WorkOrdersTab/WorkOrdersTab";

function VendorDetail() {
  const { id } = useParams();
  return (
    <VendorDetailProvider id={id}>
      <VendorDetailLayout id={id} />
    </VendorDetailProvider>
  );
}

function VendorDetailLayout({ id }) {
  // Get the vendor details from the vendor context
  const notes = useVendorNotes();
  const details = useVendorDetails();
  const activity = useVendorActivity();
  const { updateStatus, addNote } = useVendorActions();

  // Hooks
  const { data: vendorStatuses = [] } = useVendorStatuses();
  const { user } = useAuthenticatedUser();

  return (
    <>
      <title>{details?.company || ""}</title>{" "}
      <DetailPageLayout
        header={
          <DetailPageHeader
            title={details.company}
            subtitle={`Details for Vendor ${details.company}`}
            status={details?.status}
            statusOptions={vendorStatuses}
            onStatusChange={updateStatus}
            breadcrumbs={[
              { label: "Vendors", href: "/vendors" },
              { label: `${details.company}` },
            ]}
            meta={[]}
            address={`${details.mailing_address ?? ""}, ${details.mailing_city ?? ""}, ${details.mailing_state ?? ""} ${details.mailing_zipcode ?? ""}`}
            onBack={() => console.log("Back button clicked")}
            actions={[]}
          />
        }
        tabs={[
          {
            label: "Details",
            //   content: <></>,
            content: <VendorDetailsTab />,
          },
          {
            label: "Documents",
            content: <VendorDocumentationTab vendorId={id} />,
          },
          {
            label: "Sites",
            content: <SitesTab vendorId={id} />,
          },
          {
            label: "Work Orders",
            content: <WorkOrdersTab vendorId={id} />,
          },
          {
            label: "Text Requests",
            content: <VendorTextTab vendorId={id} />,
          },
          {
            label: "Activity",
            content: (
              <ActivityLog
                entries={activity}
                fieldLabels={{ status_id: "Status" }}
                valueFormatters={{
                  status_id: (value) => {
                    const status = vendorStatuses.find(
                      (s) => s.id === Number(value),
                    );
                    return status ? status.name : value;
                  },
                }}
              />
            ),
          },
        ]}
        notes={notes}
        notesLoading={false}
        onAddNote={addNote}
        currentUser="Sarah Carter"
        entityName={details.company}
      />
    </>
  );
}

export default VendorDetail;
