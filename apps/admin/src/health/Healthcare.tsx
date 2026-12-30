import { useState } from "react";
import { type HealthCapability } from "@amicure/shared";
import { PageHeading, Empty } from "../components";
import { Overview, Jobs } from "./Overview";
import { Verification } from "./Verification";
import { KnowledgePage } from "./Knowledge";
import { Privacy, Services } from "./Controls";
import { Resource } from "./common";
import "./health.css";
const tabs: { label: string; caps: HealthCapability[] }[] = [
  { label: "Overview", caps: ["operations"] },
  { label: "OCR jobs", caps: ["operations"] },
  { label: "Professionals", caps: ["verify"] },
  {
    label: "Knowledge",
    caps: ["knowledge.write", "knowledge.review", "knowledge.publish"],
  },
  { label: "Privacy", caps: ["privacy"] },
  { label: "Services", caps: ["rollout", "operations"] },
];
export function Healthcare() {
  const [selection, select] = useState("");
  return (
    <section className="health">
      <PageHeading
        eyebrow="PRIVATE ADMINISTRATION"
        title="Healthcare operations"
        description="Clinical service queues, professional credentials and rollout controls."
      />
      <Resource<{
        capabilities: HealthCapability[];
        mode: string;
        contract: string;
      }> path="/status">
        {(status) => {
          const allowed = tabs.filter((t) =>
            t.caps.some((c) => status.capabilities.includes(c)),
          );
          const active =
            allowed.find((t) => t.label === selection)?.label ??
            allowed[0]?.label;
          if (status.mode === "disabled" || !active)
            return (
              <Empty
                title="Healthcare operations unavailable"
                detail="This workspace requires an enabled environment and an assigned healthcare capability."
              />
            );
          return (
            <>
              {status.mode === "development-demo" && (
                <div className="health-banner">
                  Development environment · Synthetic data
                </div>
              )}
              <nav aria-label="Healthcare sections" className="health-tabs">
                {allowed.map((t) => (
                  <button
                    aria-pressed={active === t.label}
                    key={t.label}
                    onClick={() => select(t.label)}
                  >
                    {t.label}
                  </button>
                ))}
              </nav>
              {active === "Overview" ? (
                <Overview />
              ) : active === "OCR jobs" ? (
                <Jobs />
              ) : active === "Professionals" ? (
                <Verification />
              ) : active === "Knowledge" ? (
                <KnowledgePage caps={status.capabilities} />
              ) : active === "Privacy" ? (
                <Privacy />
              ) : (
                <Services
                  rollout={status.capabilities.includes("rollout")}
                  mode={status.mode}
                />
              )}
            </>
          );
        }}
      </Resource>
    </section>
  );
}
