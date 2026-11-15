/**
 * Admin Audit Log Viewer & Compliance Export — V1-802 (Phase 9 / Sprint 8)
 *
 * Implements:
 * - Append-only, immutable audit trail inspection for platform compliance
 * - Searchable by actor, role, action, and affected entity
 * - 1-click CSV export for statutory CDSCO / State Drugs Control inspections
 * - JSON payload inspector for audit metadata
 */

import { useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  FileText,
  Download,
  Search,
  ShieldCheck,
  RefreshCw,
  Eye,
  XCircle,
} from "lucide-react";
import { getAuditLogs, type AuditLogItem } from "@/api/admin";

export function AdminAuditLogsPage(): ReactElement {
  const [actorRole, setActorRole] = useState<string>("");
  const [actionFilter, setActionFilter] = useState<string>("");
  const [entityType, setEntityType] = useState<string>("");
  const [entityIdSearch, setEntityIdSearch] = useState<string>("");
  const [page, setPage] = useState<number>(1);
  const [inspectLog, setInspectLog] = useState<AuditLogItem | null>(null);

  // 1. Fetch Audit Logs
  const {
    data: auditData,
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: [
      "adminAuditLogs",
      actorRole,
      actionFilter,
      entityType,
      entityIdSearch,
      page,
    ],
    queryFn: () =>
      getAuditLogs({
        actorRole: actorRole || undefined,
        action: actionFilter.trim() || undefined,
        entityType: entityType || undefined,
        entityId: entityIdSearch.trim() || undefined,
        page,
        limit: 25,
      }),
  });

  const logs = auditData?.data ?? [];
  const meta = auditData?.meta ?? {
    total: 0,
    page: 1,
    limit: 25,
    totalPages: 1,
  };

  // 2. Trigger CSV Export Download
  const handleExportCsv = () => {
    const params = new URLSearchParams();
    if (actorRole) params.set("actorRole", actorRole);
    if (actionFilter) params.set("action", actionFilter.trim());
    if (entityType) params.set("entityType", entityType);
    if (entityIdSearch) params.set("entityId", entityIdSearch.trim());

    const url = `/api/v1/audit/export?${params.toString()}`;
    window.open(url, "_blank");
  };

  const getRoleBadge = (role: string) => {
    switch (role) {
      case "admin":
        return "bg-rose-500/10 text-rose-600 border-rose-500/20";
      case "pharmacist":
        return "bg-purple-500/10 text-purple-600 border-purple-500/20";
      case "pharmacy_staff":
        return "bg-blue-500/10 text-blue-600 border-blue-500/20";
      case "system":
        return "bg-amber-500/10 text-amber-600 border-amber-500/20";
      default:
        return "bg-emerald-500/10 text-emerald-600 border-emerald-500/20";
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5 animate-fade-in text-foreground sm:space-y-6">
      {/* 1. Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-primary mb-1">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <span>Statutory Compliance & Forensic Audit (V1-802)</span>
          </div>
          <h1 className="text-2xl font-bold font-heading">
            Platform Immutable Audit Log Viewer
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Append-only verification log tracking all pharmacist clinical
            reviews, order actions, webhooks, and administrative overrides.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3.5 py-1.5 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-bold flex items-center gap-2 transition-all shadow-sm"
          >
            <Download size={14} />
            <span>Export Compliance CSV</span>
          </button>
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="p-1.5 rounded-xl border border-border bg-card hover:bg-muted text-muted-foreground transition-all"
            title="Refresh logs"
          >
            <RefreshCw
              className={`h-4 w-4 ${isFetching ? "animate-spin text-primary" : ""}`}
            />
          </button>
        </div>
      </div>

      {/* 2. Filters Bar */}
      <div className="p-4 rounded-2xl border border-border bg-card space-y-3 shadow-sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {/* Actor Role Filter */}
          <div>
            <label className="block text-muted-foreground font-semibold mb-1">
              Actor Role
            </label>
            <select
              value={actorRole}
              onChange={(e) => {
                setActorRole(e.target.value);
                setPage(1);
              }}
              className="w-full p-2 rounded-xl border border-border bg-card text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="">All Roles</option>
              <option value="pharmacist">Pharmacist (Clinical)</option>
              <option value="admin">Platform Admin</option>
              <option value="system">System / Background Job</option>
              <option value="pharmacy_staff">Pharmacy Staff</option>
              <option value="customer">Customer</option>
            </select>
          </div>

          {/* Action Filter */}
          <div>
            <label className="block text-muted-foreground font-semibold mb-1">
              Action Type
            </label>
            <input
              type="text"
              placeholder="e.g. prescription.review or order.update"
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setPage(1);
              }}
              className="w-full p-2 rounded-xl border border-border bg-card text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {/* Entity Type */}
          <div>
            <label className="block text-muted-foreground font-semibold mb-1">
              Entity Type
            </label>
            <select
              value={entityType}
              onChange={(e) => {
                setEntityType(e.target.value);
                setPage(1);
              }}
              className="w-full p-2 rounded-xl border border-border bg-card text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="">All Entities</option>
              <option value="order">Order</option>
              <option value="prescription">Prescription</option>
              <option value="payment">Payment</option>
              <option value="pharmacy">Pharmacy</option>
              <option value="medicine">Medicine</option>
              <option value="user">User</option>
            </select>
          </div>

          {/* Entity ID Search */}
          <div>
            <label className="block text-muted-foreground font-semibold mb-1">
              Entity / ID Search
            </label>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search Entity ID…"
                value={entityIdSearch}
                onChange={(e) => {
                  setEntityIdSearch(e.target.value);
                  setPage(1);
                }}
                className="w-full pl-8 pr-2.5 p-2 rounded-xl border border-border bg-card text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 3. Audit Logs Table */}
      <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-muted-foreground font-semibold">
                <th className="py-3 px-4">Timestamp (IST)</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Affected Entity</th>
                <th className="py-3 px-4">IP Address</th>
                <th className="py-3 px-4 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-12 text-center text-muted-foreground"
                  >
                    <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2 text-primary" />
                    <span>Loading audit records…</span>
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-12 text-center text-muted-foreground"
                  >
                    <FileText className="h-6 w-6 text-muted-foreground mx-auto mb-2" />
                    <p className="font-semibold text-foreground">
                      No audit entries found
                    </p>
                    <p className="text-[11px] mt-1">
                      Adjust filters or query parameters.
                    </p>
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr
                    key={log._id}
                    className="hover:bg-muted/30 transition-colors"
                  >
                    {/* Timestamp */}
                    <td className="py-3.5 px-4">
                      <div className="font-mono text-foreground">
                        {new Date(log.createdAt).toLocaleDateString("en-IN", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </div>
                      <div className="text-[11px] text-muted-foreground font-mono">
                        {new Date(log.createdAt).toLocaleTimeString("en-IN")}
                      </div>
                    </td>

                    {/* Actor */}
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border uppercase ${getRoleBadge(
                          log.actorRole,
                        )}`}
                      >
                        {log.actorRole}
                      </span>
                      <div className="text-[11px] text-muted-foreground font-mono mt-0.5 truncate max-w-[140px]">
                        {log.actorId}
                      </div>
                    </td>

                    {/* Action */}
                    <td className="py-3.5 px-4 font-mono font-semibold text-foreground">
                      {log.action}
                    </td>

                    {/* Affected Entity */}
                    <td className="py-3.5 px-4">
                      <span className="font-semibold text-foreground capitalize">
                        {log.entityType}
                      </span>
                      <div className="text-[11px] text-muted-foreground font-mono truncate max-w-[140px]">
                        {log.entityId}
                      </div>
                    </td>

                    {/* IP */}
                    <td className="py-3.5 px-4 font-mono text-muted-foreground">
                      {log.ipAddress || "Internal"}
                    </td>

                    {/* Details Inspector Button */}
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setInspectLog(log)}
                        className="px-2.5 py-1 rounded-lg border border-border hover:bg-muted text-[11px] font-semibold text-foreground transition-all flex items-center gap-1 ml-auto"
                      >
                        <Eye size={12} />
                        <span>Inspect</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        <div className="p-3 border-t border-border bg-muted/20 flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Total Entries:{" "}
            <strong className="text-foreground">{meta.total}</strong> (Page{" "}
            {meta.page} of {meta.totalPages})
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded-lg border border-border bg-card text-foreground disabled:opacity-50 hover:bg-muted"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= meta.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-2.5 py-1 rounded-lg border border-border bg-card text-foreground disabled:opacity-50 hover:bg-muted"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* 4. JSON Payload Details Inspector Modal */}
      {inspectLog && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-card border border-border rounded-2xl max-w-xl w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between border-b border-border pb-3">
              <div>
                <h2 className="font-heading font-bold text-base text-foreground">
                  Audit Entry Details
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5 font-mono">
                  {inspectLog._id} • {inspectLog.action}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectLog(null)}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground"
              >
                <XCircle size={18} />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2 text-muted-foreground">
                <div>
                  <span className="block font-semibold">Actor:</span>
                  <span className="font-mono text-foreground">
                    {inspectLog.actorId} ({inspectLog.actorRole})
                  </span>
                </div>
                <div>
                  <span className="block font-semibold">Entity:</span>
                  <span className="font-mono text-foreground">
                    {inspectLog.entityType} ({inspectLog.entityId})
                  </span>
                </div>
              </div>

              <div>
                <span className="block font-semibold text-muted-foreground mb-1">
                  Metadata / Payload:
                </span>
                <pre className="p-3 rounded-xl bg-muted/50 border border-border font-mono text-[11px] overflow-x-auto text-foreground max-h-60">
                  {JSON.stringify(inspectLog.details || {}, null, 2)}
                </pre>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setInspectLog(null)}
                className="px-4 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90"
              >
                Close Inspector
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
