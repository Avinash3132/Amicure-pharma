import { useState, useEffect } from "react";
import { NavLink } from "react-router-dom";
import { ClipboardCheck, MessageSquare, Inbox, FileInput } from "lucide-react";
import { clinicalContract } from "@amicure/shared";
import { Empty, Loading, PageHeading, ErrorNotice } from "./components";
import { Reviews } from "./clinical/Reviews";
import { Handoffs } from "./clinical/Handoffs";
import { useClinicalStatus } from "./clinical/api";
import "./clinical.css";
export const clinicalTabs = [
  { path: "/prescription-review", label: "Review queue", icon: ClipboardCheck },
  { path: "/handoffs", label: "Handoffs", icon: Inbox },
  { path: "/patient-chats", label: "Patient chats", icon: MessageSquare },
  {
    path: "/prescriptions/incoming",
    label: "Incoming e-prescriptions",
    icon: FileInput,
  },
];
export function Clinical({ path }: { path: string }) {
  const [online, setOnline] = useState(navigator.onLine);
  const [epoch, reset] = useState(0);
  useEffect(() => {
    const reconnect = () => {
      setOnline(navigator.onLine);
      reset((n) => n + 1);
    };
    const visibility = () => {
      if (document.hidden) reset((n) => n + 1);
    };
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", reconnect);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", reconnect);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  const status = useClinicalStatus(online);
  const active = clinicalTabs.find((t) => t.path === path)!;
  return (
    <section className="clinical">
      <PageHeading
        eyebrow="CLINICAL WORKSPACE"
        title={active.label}
        description={
          path === "/prescription-review"
            ? "Check each interpretation against its original before deciding."
            : path === "/handoffs"
              ? "Accept a request to open its patient conversation."
              : path === "/patient-chats"
                ? "Continue conversations assigned to you."
                : "Review provider-issued documents and their provenance."
        }
      />
      <nav className="clinical-tabs" aria-label="Clinical workflows">
        {clinicalTabs.map((t) => (
          <NavLink key={t.path} to={t.path} end>
            <t.icon size={16} />
            {t.label}
          </NavLink>
        ))}
      </nav>
      {!online ? (
        <Empty
          title="Connection unavailable"
          detail="Reconnect and reopen the task to verify its current assignment."
        />
      ) : status.isError ? (
        <ErrorNotice error={status.error} retry={() => void status.refetch()} />
      ) : !status.data ? (
        <Loading />
      ) : !status.data.available ||
        status.data.contract !== clinicalContract ? (
        <Empty
          title="Clinical integration unavailable"
          detail="The configured shared clinical service is unavailable for this pharmacy. Use Prescription review for existing V2 orders."
        />
      ) : (
        <div key={path + epoch}>
          <div className="clinical-banner">
            <strong>Development demo</strong> Synthetic cases only. Decisions do
            not affect pharmacy orders.
          </div>
          {path === "/prescription-review" ||
          path === "/prescriptions/incoming" ? (
            <Reviews incoming={path.endsWith("incoming")} />
          ) : (
            <Handoffs chats={path === "/patient-chats"} />
          )}
        </div>
      )}
    </section>
  );
}
