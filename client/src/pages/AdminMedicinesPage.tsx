/**
 * AdminMedicinesPage — V1-205
 *
 * Admin-only medicine management:
 * - Searchable table of all medicines (including retired)
 * - Create medicine form
 * - Inline edit (PATCH)
 * - Soft-retire action with confirmation
 * - CSV bulk import: paste CSV text → parse → validate → show row error report
 *
 * No animation / AuraBackground on admin surface (per prompt rules).
 * Uses Lucide icons throughout.
 */

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Search,
  Plus,
  Pencil,
  Trash2,
  Upload,
  X,
  Check,
  AlertTriangle,
  ShieldAlert,
  RefreshCw,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  searchMedicines,
  createMedicine,
  updateMedicine,
  retireMedicine,
  importMedicinesFromCsv,
} from "@/api/medicines";
import type { Medicine } from "@/api/medicines";
import { cn } from "@/lib/utils";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseCsvText(csv: string): Record<string, string>[] {
  const lines = csv.trim().split("\n").filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  return lines.slice(1).map((line) => {
    const vals = line.split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = vals[i] ?? "";
    });
    return obj;
  });
}

// ─── Create/Edit form ─────────────────────────────────────────────────────────

interface MedicineFormState {
  name: string;
  genericName: string;
  composition: string;
  packSize: string;
  mrp: string;
  sellingPrice: string;
  rxRequired: boolean;
  ddiCovered: boolean;
  manufacturer: string;
  isTestData: boolean;
}

const emptyForm: MedicineFormState = {
  name: "",
  genericName: "",
  composition: "",
  packSize: "",
  mrp: "",
  sellingPrice: "",
  rxRequired: false,
  ddiCovered: false,
  manufacturer: "",
  isTestData: false,
};

interface MedicineFormProps {
  initial?: Partial<MedicineFormState>;
  onSubmit: (data: MedicineFormState) => void;
  onCancel: () => void;
  isSaving: boolean;
  isEdit?: boolean;
}

function MedicineForm({ initial, onSubmit, onCancel, isSaving, isEdit }: MedicineFormProps) {
  const [form, setForm] = useState<MedicineFormState>({ ...emptyForm, ...initial });

  const set = (key: keyof MedicineFormState) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({
      ...f,
      [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value,
    }));
  };

  const inputClass = cn(
    "w-full px-3 py-2 rounded-button text-sm border border-border bg-background text-foreground",
    "focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary/60 transition-all duration-150"
  );

  return (
    <div className="space-y-3 p-4 rounded-card border border-border bg-surface">
      <h3 className="font-heading text-sm font-semibold text-foreground">
        {isEdit ? "Edit Medicine" : "Create Medicine"}
      </h3>

      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2">
          <label className="block text-xs text-muted-foreground mb-1" htmlFor="med-name">
            Name <span className="text-danger">*</span>
          </label>
          <input
            id="med-name"
            value={form.name}
            onChange={set("name")}
            className={inputClass}
            placeholder="e.g. Paracetamol 500mg Tablet"
          />
        </div>
        <div>
          <label className="block text-xs text-muted-foreground mb-1" htmlFor="med-generic">
            Generic Name
          </label>
          <input
            id="med-generic"
            value={form.genericName}
            onChange={set("genericName")}
            className={inputClass}
            placeholder="e.g. Paracetamol"
          />
        </div>
        <div>
          <label className="block text-xs text-muted-foreground mb-1" htmlFor="med-manufacturer">
            Manufacturer
          </label>
          <input
            id="med-manufacturer"
            value={form.manufacturer}
            onChange={set("manufacturer")}
            className={inputClass}
            placeholder="e.g. Cipla Ltd"
          />
        </div>
        <div>
          <label className="block text-xs text-muted-foreground mb-1" htmlFor="med-pack">
            Pack Size
          </label>
          <input
            id="med-pack"
            value={form.packSize}
            onChange={set("packSize")}
            className={inputClass}
            placeholder="e.g. 10 tablets"
          />
        </div>
        <div>
          <label className="block text-xs text-muted-foreground mb-1" htmlFor="med-composition">
            Composition (semicolons)
          </label>
          <input
            id="med-composition"
            value={form.composition}
            onChange={set("composition")}
            className={inputClass}
            placeholder="e.g. Paracetamol 500mg"
          />
        </div>
        <div>
          <label className="block text-xs text-muted-foreground mb-1" htmlFor="med-mrp">
            MRP (₹)
          </label>
          <input
            id="med-mrp"
            type="number"
            min={0}
            step={0.01}
            value={form.mrp}
            onChange={set("mrp")}
            className={inputClass}
            placeholder="0.00"
          />
        </div>
        <div>
          <label className="block text-xs text-muted-foreground mb-1" htmlFor="med-price">
            Selling Price (₹)
          </label>
          <input
            id="med-price"
            type="number"
            min={0}
            step={0.01}
            value={form.sellingPrice}
            onChange={set("sellingPrice")}
            className={inputClass}
            placeholder="0.00"
          />
        </div>
      </div>

      {/* Flags */}
      <div className="flex items-center gap-4 flex-wrap">
        {(["rxRequired", "ddiCovered", "isTestData"] as const).map((key) => (
          <label
            key={key}
            className="flex items-center gap-1.5 cursor-pointer select-none"
            htmlFor={`med-${key}`}
          >
            <input
              id={`med-${key}`}
              type="checkbox"
              checked={Boolean(form[key])}
              onChange={set(key)}
              className="w-3.5 h-3.5 accent-primary"
            />
            <span className="text-xs text-foreground">
              {key === "rxRequired"
                ? "Rx Required"
                : key === "ddiCovered"
                  ? "DDI Covered"
                  : "Test Data"}
            </span>
          </label>
        ))}
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <button
          onClick={onCancel}
          className="px-3 py-1.5 text-xs rounded-button border border-border text-muted-foreground hover:text-foreground transition-colors"
          id="med-form-cancel"
        >
          Cancel
        </button>
        <button
          onClick={() => onSubmit(form)}
          disabled={isSaving || !form.name.trim()}
          id="med-form-save"
          className={cn(
            "px-3 py-1.5 text-xs rounded-button font-medium bg-primary text-primary-foreground",
            "hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-opacity"
          )}
        >
          {isSaving ? "Saving…" : isEdit ? "Save Changes" : "Create"}
        </button>
      </div>
    </div>
  );
}

// ─── CSV Import Panel ─────────────────────────────────────────────────────────

function CsvImportPanel({ onDone }: { onDone: () => void }) {
  const [csvText, setCsvText] = useState("");
  const [result, setResult] = useState<{
    imported: number;
    skipped: number;
    errors: { row: number; field: string; message: string }[];
  } | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const queryClient = useQueryClient();

  const handleImport = async () => {
    const rows = parseCsvText(csvText);
    if (rows.length === 0) return;
    setIsImporting(true);
    try {
      const res = await importMedicinesFromCsv(rows);
      setResult(res.data);
      if (res.data.imported > 0) {
        void queryClient.invalidateQueries({ queryKey: ["admin-medicines"] });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to import CSV";
      setResult({
        imported: 0,
        skipped: rows.length,
        errors: [{ row: 0, field: "api", message }],
      });
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="p-4 rounded-card border border-border bg-surface space-y-3">
      <h3 className="font-heading text-sm font-semibold text-foreground flex items-center gap-2">
        <Upload size={14} aria-hidden="true" />
        CSV Bulk Import
      </h3>
      <p className="text-xs text-muted-foreground">
        Paste CSV with headers:{" "}
        <code className="text-[10px] bg-muted/30 px-1 py-0.5 rounded">
          name,generic_name,composition,pack_size,mrp,selling_price,rx_required,ddi_covered,manufacturer,is_test_data
        </code>
      </p>
      <textarea
        id="csv-import-textarea"
        value={csvText}
        onChange={(e) => setCsvText(e.target.value)}
        rows={6}
        placeholder={
          "name,generic_name,mrp,rx_required,is_test_data\nParacetamol 500mg,Paracetamol,20,false,true"
        }
        className={cn(
          "w-full px-3 py-2 rounded-button text-xs font-mono border border-border bg-background text-foreground",
          "focus:outline-none focus:ring-2 focus:ring-primary/30 resize-y"
        )}
      />
      <div className="flex justify-end gap-2">
        <button
          onClick={onDone}
          className="px-3 py-1.5 text-xs rounded-button border border-border text-muted-foreground hover:text-foreground"
          id="csv-import-cancel"
        >
          Cancel
        </button>
        <button
          onClick={handleImport}
          disabled={isImporting || !csvText.trim()}
          id="csv-import-submit"
          className="px-3 py-1.5 text-xs rounded-button font-medium bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isImporting ? "Importing…" : "Import"}
        </button>
      </div>

      {result && (
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-xs">
            <span className="flex items-center gap-1 text-green-600 dark:text-green-400 font-medium">
              <Check size={12} /> {result.imported} imported
            </span>
            {result.skipped > 0 && (
              <span className="flex items-center gap-1 text-danger font-medium">
                <X size={12} /> {result.skipped} skipped
              </span>
            )}
          </div>
          {result.errors.length > 0 && (
            <div className="rounded-button border border-danger/30 bg-danger/5 p-2 space-y-1 max-h-36 overflow-y-auto">
              <p className="text-xs font-medium text-danger mb-1">Row errors:</p>
              {result.errors.map((e, i) => (
                <p key={i} className="text-[10px] text-danger/80 font-mono">
                  Row {e.row} [{e.field}]: {e.message}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export function AdminMedicinesPage() {
  const queryClient = useQueryClient();
  const [searchQ, setSearchQ] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [retiringId, setRetiringId] = useState<string | null>(null);
  const [showRetired, setShowRetired] = useState(false);

  // Medicines list
  const { data, isFetching, refetch } = useQuery({
    queryKey: ["admin-medicines", searchQ],
    queryFn: () => searchMedicines({ q: searchQ || undefined, limit: 50 }),
    staleTime: 60_000,
  });

  const allMeds = data?.data ?? [];
  const filtered = showRetired ? allMeds : allMeds.filter((m) => m.status !== "retired");

  // Create mutation
  const createMut = useMutation({
    mutationFn: (f: MedicineFormState) =>
      createMedicine({
        name: f.name,
        genericName: f.genericName || undefined,
        composition: f.composition
          ? f.composition
              .split(";")
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
        packSize: f.packSize || undefined,
        mrp: f.mrp ? parseFloat(f.mrp) : undefined,
        sellingPrice: f.sellingPrice ? parseFloat(f.sellingPrice) : undefined,
        rxRequired: f.rxRequired,
        ddiCovered: f.ddiCovered,
        manufacturer: f.manufacturer || undefined,
        isTestData: f.isTestData,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-medicines"] });
      setShowCreate(false);
    },
  });

  // Update mutation
  const updateMut = useMutation({
    mutationFn: ({ id, f }: { id: string; f: MedicineFormState }) =>
      updateMedicine(id, {
        name: f.name,
        genericName: f.genericName || undefined,
        composition: f.composition
          ? f.composition
              .split(";")
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
        packSize: f.packSize || undefined,
        mrp: f.mrp ? parseFloat(f.mrp) : undefined,
        sellingPrice: f.sellingPrice ? parseFloat(f.sellingPrice) : undefined,
        rxRequired: f.rxRequired,
        ddiCovered: f.ddiCovered,
        manufacturer: f.manufacturer || undefined,
        isTestData: f.isTestData,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-medicines"] });
      setEditingId(null);
    },
  });

  // Retire mutation
  const retireMut = useMutation({
    mutationFn: (id: string) => retireMedicine(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-medicines"] });
      setRetiringId(null);
    },
  });

  const medToFormState = (m: Medicine): MedicineFormState => ({
    name: m.name,
    genericName: m.genericName ?? "",
    composition: (m.composition ?? []).join("; "),
    packSize: m.packSize ?? "",
    mrp: m.mrp?.toString() ?? "",
    sellingPrice: m.sellingPrice?.toString() ?? "",
    rxRequired: m.rxRequired,
    ddiCovered: m.ddiCovered,
    manufacturer: m.manufacturer ?? "",
    isTestData: m.isTestData,
  });

  return (
    <div className="p-4 max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <h1 className="font-heading text-xl font-bold text-foreground">Medicines</h1>
        <div className="flex items-center gap-2">
          <button
            id="admin-refresh-medicines"
            onClick={() => refetch()}
            className="w-8 h-8 flex items-center justify-center rounded-button border border-border text-muted-foreground hover:text-foreground transition-colors"
            aria-label="Refresh medicines list"
          >
            <RefreshCw size={14} className={cn(isFetching && "animate-spin")} aria-hidden="true" />
          </button>
          <button
            id="admin-import-medicines"
            onClick={() => {
              setShowImport(!showImport);
              setShowCreate(false);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-button border border-border text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors"
          >
            <Upload size={12} aria-hidden="true" />
            Import CSV
          </button>
          <button
            id="admin-create-medicine"
            onClick={() => {
              setShowCreate(!showCreate);
              setShowImport(false);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-button font-medium bg-primary text-primary-foreground hover:opacity-90 transition-opacity"
          >
            <Plus size={12} aria-hidden="true" />
            Add Medicine
          </button>
        </div>
      </div>

      {/* Create form */}
      {showCreate && (
        <div className="mb-4">
          <MedicineForm
            onSubmit={(f) => createMut.mutate(f)}
            onCancel={() => setShowCreate(false)}
            isSaving={createMut.isPending}
          />
          {createMut.isError && (
            <p className="text-xs text-danger mt-2">{createMut.error.message}</p>
          )}
        </div>
      )}

      {/* CSV import */}
      {showImport && (
        <div className="mb-4">
          <CsvImportPanel onDone={() => setShowImport(false)} />
        </div>
      )}

      {/* Search + filter */}
      <div className="flex items-center gap-2 mb-3">
        <div className="relative flex-1">
          <Search
            size={14}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
            aria-hidden="true"
          />
          <input
            id="admin-medicine-search"
            type="search"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search by name or generic…"
            className={cn(
              "w-full pl-8 pr-3 py-2 text-sm rounded-button border border-border bg-background text-foreground",
              "focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary/60"
            )}
          />
        </div>
        <button
          id="admin-toggle-retired"
          onClick={() => setShowRetired(!showRetired)}
          className={cn(
            "flex items-center gap-1.5 px-3 py-2 text-xs rounded-button border border-border transition-colors",
            showRetired
              ? "bg-muted text-foreground border-muted-foreground/30"
              : "text-muted-foreground hover:text-foreground"
          )}
          aria-pressed={showRetired}
        >
          {showRetired ? (
            <ChevronUp size={12} aria-hidden="true" />
          ) : (
            <ChevronDown size={12} aria-hidden="true" />
          )}
          {showRetired ? "Hide" : "Show"} Retired
        </button>
      </div>

      {/* Table */}
      <div className="rounded-card border border-border overflow-hidden bg-surface">
        <div className="overflow-x-auto">
          <table className="w-full text-xs" role="grid" aria-label="Medicines table">
            <thead className="bg-muted/30 border-b border-border">
              <tr>
                {["Name", "Generic", "Pack", "MRP", "Status", "Flags", "Actions"].map((h) => (
                  <th
                    key={h}
                    className="px-3 py-2.5 text-left font-semibold text-muted-foreground tracking-wide"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {isFetching && filtered.length === 0 ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    {Array.from({ length: 7 }).map((__, j) => (
                      <td key={j} className="px-3 py-3">
                        <div className="h-3 bg-muted/40 rounded w-full" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground text-xs">
                    No medicines found{searchQ ? ` for "${searchQ}"` : ""}
                  </td>
                </tr>
              ) : (
                filtered.map((m) =>
                  editingId === m._id ? (
                    <tr key={m._id}>
                      <td colSpan={7} className="p-3">
                        <MedicineForm
                          initial={medToFormState(m)}
                          isEdit
                          onSubmit={(f) => updateMut.mutate({ id: m._id, f })}
                          onCancel={() => setEditingId(null)}
                          isSaving={updateMut.isPending}
                        />
                      </td>
                    </tr>
                  ) : (
                    <tr
                      key={m._id}
                      className={cn(
                        "hover:bg-muted/20 transition-colors",
                        m.status === "retired" && "opacity-50"
                      )}
                    >
                      <td className="px-3 py-2.5 font-medium text-foreground max-w-[180px]">
                        <p className="truncate">{m.name}</p>
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground max-w-[120px]">
                        <p className="truncate">{m.genericName ?? "—"}</p>
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">{m.packSize ?? "—"}</td>
                      <td className="px-3 py-2.5 text-foreground tabular-nums">
                        {m.mrp ? `₹${m.mrp.toFixed(2)}` : "—"}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={cn(
                            "inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold",
                            m.status === "active"
                              ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                              : "bg-muted text-muted-foreground"
                          )}
                        >
                          {m.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1">
                          {m.rxRequired && (
                            <span title="Prescription Required">
                              <ShieldAlert size={12} className="text-orange-500" aria-label="Rx" />
                            </span>
                          )}
                          {!m.ddiCovered && (
                            <span title="DDI not covered">
                              <AlertTriangle
                                size={12}
                                className="text-amber-500"
                                aria-label="DDI"
                              />
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          {m.status !== "retired" && (
                            <>
                              <button
                                id={`edit-med-${m._id}`}
                                onClick={() => setEditingId(m._id)}
                                className="w-6 h-6 flex items-center justify-center rounded hover:bg-primary/10 text-muted-foreground hover:text-primary transition-colors"
                                aria-label={`Edit ${m.name}`}
                              >
                                <Pencil size={12} aria-hidden="true" />
                              </button>

                              {retiringId === m._id ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    id={`confirm-retire-${m._id}`}
                                    onClick={() => retireMut.mutate(m._id)}
                                    disabled={retireMut.isPending}
                                    className="w-6 h-6 flex items-center justify-center rounded hover:bg-danger/10 text-danger transition-colors"
                                    aria-label="Confirm retire"
                                  >
                                    <Check size={12} aria-hidden="true" />
                                  </button>
                                  <button
                                    id={`cancel-retire-${m._id}`}
                                    onClick={() => setRetiringId(null)}
                                    className="w-6 h-6 flex items-center justify-center rounded hover:bg-muted text-muted-foreground transition-colors"
                                    aria-label="Cancel retire"
                                  >
                                    <X size={12} aria-hidden="true" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  id={`retire-med-${m._id}`}
                                  onClick={() => setRetiringId(m._id)}
                                  className="w-6 h-6 flex items-center justify-center rounded hover:bg-danger/10 text-muted-foreground hover:text-danger transition-colors"
                                  aria-label={`Retire ${m.name}`}
                                >
                                  <Trash2 size={12} aria-hidden="true" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                )
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Summary */}
      <p className="mt-2 text-xs text-muted-foreground">
        {filtered.length} medicine{filtered.length !== 1 ? "s" : ""} shown
        {!showRetired && allMeds.filter((m) => m.status === "retired").length > 0 && (
          <> · {allMeds.filter((m) => m.status === "retired").length} retired (hidden)</>
        )}
      </p>
    </div>
  );
}
