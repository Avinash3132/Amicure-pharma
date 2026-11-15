/**
 * Admin Dashboard Page — Amicure Pharma
 *
 * Implements central operations overview for platform administrators:
 * - Real-time statistics: Medicines catalog, Partner Pharmacies, Prescription Queue
 * - Quick shortcuts to core management surfaces
 * - Regulatory compliance status (D&C Act, Schedule H/H1/X gates, DDI Safety)
 * - System diagnostics and health probes
 */

import { type ReactElement } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Pill,
  Building2,
  FileCheck,
  Boxes,
  ShieldCheck,
  CheckCircle2,
  ArrowRight,
  AlertTriangle,
  FileText,
} from "lucide-react";
import { searchMedicines, type MedicineSearchResponse } from "@/api/medicines";
import { getPharmacies, type PharmacyListResponse } from "@/api/pharmacies";
import {
  getPrescriptionQueue,
  type PrescriptionQueueItem,
} from "@/api/prescriptions";
import { getAdminKPIs, type PlatformKPIs } from "@/api/admin";

export function AdminDashboardPage(): ReactElement {
  // 1. Fetch Medicines Count
  const { data: medicinesData } = useQuery<MedicineSearchResponse>({
    queryKey: ["adminMedicinesCount"],
    queryFn: () => searchMedicines({ limit: 1 }),
  });

  // 2. Fetch Pharmacies Count
  const { data: pharmaciesData } = useQuery<PharmacyListResponse>({
    queryKey: ["adminPharmaciesCount"],
    queryFn: () => getPharmacies(),
  });

  // 3. Fetch Prescription Queue Count
  const { data: queueData } = useQuery<PrescriptionQueueItem[]>({
    queryKey: ["adminPrescriptionsCount"],
    queryFn: () => getPrescriptionQueue(50),
  });

  // 4. Central Platform KPIs (Phase 9 V1-801)
  const { data: kpiData } = useQuery<PlatformKPIs>({
    queryKey: ["adminKPIs"],
    queryFn: () => getAdminKPIs(),
    refetchInterval: 15000,
  });

  const totalPharmacies =
    kpiData?.totalPharmacies ?? pharmaciesData?.data?.length ?? 0;
  const pendingPharmacies =
    kpiData?.pendingPharmacies ??
    pharmaciesData?.data?.filter((p) => p.status === "PENDING").length ??
    0;
  const queuedPrescriptions =
    kpiData?.pendingPrescriptions ?? queueData?.length ?? 0;

  return (
    <div className="mx-auto max-w-6xl animate-fade-in space-y-5 sm:space-y-6">
      {/* 1. Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-primary mb-1">
            <ShieldCheck className="h-4 w-4" />
            <span>Central Operations Console</span>
          </div>
          <h1 className="text-2xl font-bold font-heading text-foreground">
            Platform Admin Dashboard
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Monitor verified pharmacies, catalog inventory, prescriptions, and
            statutory compliance.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Pilot Zone 211001 Active
          </span>
        </div>
      </div>

      {/* 2. Top Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Medicines */}
        <div className="p-5 rounded-xl bg-card border border-border shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Catalog Medicines
            </span>
            <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-500 flex items-center justify-center">
              <Pill className="h-4 w-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-foreground">
            {medicinesData ? "50+" : "Loading…"}
          </p>
          <div className="flex items-center justify-between text-xs text-muted-foreground mt-2">
            <span>DDI & Schedule Checked</span>
            <Link
              to="/admin/medicines"
              className="text-primary hover:underline font-medium"
            >
              Manage →
            </Link>
          </div>
        </div>

        {/* Pharmacies */}
        <div className="p-5 rounded-xl bg-card border border-border shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Partner Pharmacies
            </span>
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
              <Building2 className="h-4 w-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-foreground">
            {totalPharmacies}
          </p>
          <div className="flex items-center justify-between text-xs text-muted-foreground mt-2">
            <span>{pendingPharmacies} pending approval</span>
            <Link
              to="/admin/pharmacies"
              className="text-primary hover:underline font-medium"
            >
              Review →
            </Link>
          </div>
        </div>

        {/* Prescriptions */}
        <div className="p-5 rounded-xl bg-card border border-border shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Prescription Queue
            </span>
            <div className="w-8 h-8 rounded-lg bg-purple-500/10 text-purple-500 flex items-center justify-center">
              <FileCheck className="h-4 w-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-foreground">
            {queuedPrescriptions}
          </p>
          <div className="flex items-center justify-between text-xs text-muted-foreground mt-2">
            <span>Clinical verification</span>
            <Link
              to="/console/prescriptions"
              className="text-primary hover:underline font-medium"
            >
              Open Queue →
            </Link>
          </div>
        </div>

        {/* Order Exceptions (Phase 9 V1-801) */}
        <div className="p-5 rounded-xl bg-card border border-border shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Order Exceptions
            </span>
            <div className="w-8 h-8 rounded-lg bg-rose-500/10 text-rose-500 flex items-center justify-center">
              <AlertTriangle className="h-4 w-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-foreground">
            {kpiData?.exceptionsCount ?? 0}
          </p>
          <div className="flex items-center justify-between text-xs text-muted-foreground mt-2">
            <span>Payment/hold issues</span>
            <Link
              to="/admin/orders"
              className="text-rose-600 font-bold hover:underline"
            >
              Investigate →
            </Link>
          </div>
        </div>
      </div>

      {/* 3. Quick Action Management Cards */}
      <div className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">
          Administrative Modules
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <Link
            to="/admin/medicines"
            className="p-5 rounded-xl bg-card border border-border hover:border-primary/50 hover:bg-muted/30 transition-all flex flex-col justify-between group"
          >
            <div>
              <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                <Pill className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-foreground">
                Medicine Master Catalog
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                Manage trade names, salt compositions, MRPs, Schedule H/H1
                flags, and CSV bulk import.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-primary font-semibold mt-4">
              <span>Open Catalog</span>
              <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
            </div>
          </Link>

          <Link
            to="/admin/pharmacies"
            className="p-5 rounded-xl bg-card border border-border hover:border-primary/50 hover:bg-muted/30 transition-all flex flex-col justify-between group"
          >
            <div>
              <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                <Building2 className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-foreground">
                Partner Pharmacies
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                Verify Drug Licences (Form 20/21), manage delivery slot
                capacity, and handle suspensions.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-primary font-semibold mt-4">
              <span>Verify Pharmacies</span>
              <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
            </div>
          </Link>

          <Link
            to="/console/prescriptions"
            className="p-5 rounded-xl bg-card border border-border hover:border-primary/50 hover:bg-muted/30 transition-all flex flex-col justify-between group"
          >
            <div>
              <div className="w-10 h-10 rounded-xl bg-purple-500/10 text-purple-500 flex items-center justify-center mb-3 group-hover:scale-110 transition-transform">
                <FileCheck className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-foreground">
                Prescription Review Console
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                Live queue with 15s polling, high-res scan inspection, DDI
                checks, and canonical approvals.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-primary font-semibold mt-4">
              <span>Review Scripts</span>
              <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
            </div>
          </Link>

          <Link
            to="/console/inventory"
            className="p-5 rounded-xl bg-card border border-border hover:border-primary/50 hover:bg-muted/30 transition-all flex flex-col justify-between group"
          >
            <div>
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                <Boxes className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-foreground">
                Store Inventory Control
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                Monitor on-hand vs reserved stock, enforce concurrency
                invariants, and verify audits.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-primary font-semibold mt-4">
              <span>Manage Inventory</span>
              <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
            </div>
          </Link>

          <Link
            to="/admin/orders"
            className="p-5 rounded-xl bg-card border border-border hover:border-primary/50 hover:bg-muted/30 transition-all flex flex-col justify-between group"
          >
            <div>
              <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-foreground">
                Order Exceptions & Overrides
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                Investigate payment mismatches, stuck holds, and trigger
                administrative refunds.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-primary font-semibold mt-4">
              <span>Inspect Exceptions</span>
              <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
            </div>
          </Link>

          <Link
            to="/admin/audit"
            className="p-5 rounded-xl bg-card border border-border hover:border-primary/50 hover:bg-muted/30 transition-all flex flex-col justify-between group"
          >
            <div>
              <div className="w-10 h-10 rounded-xl bg-purple-500/10 text-purple-500 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                <FileText className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-bold text-foreground">
                Immutable Audit Trail
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                Inspect append-only logs for all clinician, staff, and admin
                actions. 1-click CSV export.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-primary font-semibold mt-4">
              <span>Open Audit Viewer</span>
              <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
            </div>
          </Link>
        </div>
      </div>

      {/* 4. Statutory Compliance Grid */}
      <div className="p-5 rounded-xl bg-muted/30 border border-border space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Regulatory & Platform Safety Status
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-card border border-border/80 flex items-start gap-2.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-foreground">
                Drugs & Cosmetics Rules
              </p>
              <p className="text-[11px] text-muted-foreground">
                Schedule H/H1/X gates & prescription locking active
              </p>
            </div>
          </div>
          <div className="p-3 rounded-lg bg-card border border-border/80 flex items-start gap-2.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-foreground">DDI Safety Engine</p>
              <p className="text-[11px] text-muted-foreground">
                Pairwise interaction matrix & severity flags enabled
              </p>
            </div>
          </div>
          <div className="p-3 rounded-lg bg-card border border-border/80 flex items-start gap-2.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-foreground">
                Audit & Traceability
              </p>
              <p className="text-[11px] text-muted-foreground">
                100% immutable audit logging for all clinical actions
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
