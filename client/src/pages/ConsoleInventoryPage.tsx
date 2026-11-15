/**
 * ConsoleInventoryPage — V1-305
 *
 * Pharmacy console inventory management:
 * - Searchable medicine inventory table
 * - Stock filter tabs (All, In Stock, Low Stock, Out of Stock)
 * - Metric cards (Total SKUs, In Stock, Low Stock, Reserved Units)
 * - Inline/modal edit for on-hand quantity and price
 * - Invariant guard: Setting onHandQty < reservedQty is blocked with an explanation
 * - Verification timestamping (lastVerifiedAt)
 * - Plain safety surface per section 4 rules (NO React Bits / Aura)
 */

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Package,
  Search,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Lock,
  Edit2,
  Check,
  RefreshCw,
  Plus,
  X,
  AlertCircle,
  Clock,
  ShieldAlert,
} from "lucide-react";
import {
  getInventory,
  updateInventoryItem,
  verifyInventoryItem,
  addMedicineToInventory,
  type InventoryItem,
} from "@/api/inventory";
import { searchMedicines, type Medicine } from "@/api/medicines";

type StockFilter = "all" | "in_stock" | "low_stock" | "out_of_stock";

function getErrorMessage(err: unknown, defaultMsg: string): string {
  if (err && typeof err === "object") {
    const errorObj = err as {
      response?: { data?: { error?: { message?: string } } };
      message?: string;
    };
    return (
      errorObj.response?.data?.error?.message ?? errorObj.message ?? defaultMsg
    );
  }
  return defaultMsg;
}

export function ConsoleInventoryPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StockFilter>("all");

  // Edit Modal State
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [editOnHandQty, setEditOnHandQty] = useState<number>(0);
  const [editPrice, setEditPrice] = useState<number>(0);
  const [editError, setEditError] = useState<string | null>(null);

  // Add Item Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [selectedCatalogMed, setSelectedCatalogMed] = useState<Medicine | null>(
    null,
  );
  const [addQty, setAddQty] = useState<number>(10);
  const [addPrice, setAddPrice] = useState<number>(50);
  const [addError, setAddError] = useState<string | null>(null);

  // Success Toast state
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // ── Queries ───────────────────────────────────────────────────────────────
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["inventory", search, statusFilter],
    queryFn: () =>
      getInventory({ search: search || undefined, status: statusFilter }),
  });

  const { data: catalogData, isLoading: isCatalogLoading } = useQuery({
    queryKey: ["medicines-catalog", catalogSearch],
    queryFn: () => searchMedicines({ q: catalogSearch, limit: 10 }),
    enabled: isAddModalOpen && catalogSearch.length >= 2,
  });

  const items = data?.data || [];

  // ── Metrics Calculation ───────────────────────────────────────────────────
  const totalSkus = items.length;
  const inStockCount = items.filter((i) => i.availableQty > 5).length;
  const lowStockCount = items.filter(
    (i) => i.availableQty > 0 && i.availableQty <= 5,
  ).length;
  const outOfStockCount = items.filter((i) => i.availableQty === 0).length;
  const totalReserved = items.reduce((sum, i) => sum + i.reservedQty, 0);

  // ── Mutations ─────────────────────────────────────────────────────────────
  const updateMutation = useMutation({
    mutationFn: ({
      medicineId,
      pharmacyId,
      onHandQty,
      price,
    }: {
      medicineId: string;
      pharmacyId: string;
      onHandQty: number;
      price: number;
    }) => updateInventoryItem(medicineId, { onHandQty, price }, pharmacyId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      setEditingItem(null);
      showToast("Stock updated successfully");
    },
    onError: (err: unknown) => {
      setEditError(getErrorMessage(err, "Failed to update stock"));
    },
  });

  const verifyMutation = useMutation({
    mutationFn: (item: InventoryItem) =>
      verifyInventoryItem(item.medicineId, item.pharmacyId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      showToast("Physical stock verified and timestamped");
    },
    onError: (err: unknown) => {
      showToast(
        `Verification failed: ${getErrorMessage(err, "Verification failed")}`,
      );
    },
  });

  const addMutation = useMutation({
    mutationFn: (payload: {
      medicineId: string;
      onHandQty: number;
      price: number;
    }) => addMedicineToInventory(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      setIsAddModalOpen(false);
      setSelectedCatalogMed(null);
      setCatalogSearch("");
      showToast("Medicine added to stock successfully");
    },
    onError: (err: unknown) => {
      setAddError(getErrorMessage(err, "Failed to add medicine"));
    },
  });

  // ── Edit Handlers ─────────────────────────────────────────────────────────
  const handleOpenEdit = (item: InventoryItem) => {
    setEditingItem(item);
    setEditOnHandQty(item.onHandQty);
    setEditPrice(item.price);
    setEditError(null);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;

    // Frontend Invariant Check
    if (editOnHandQty < editingItem.reservedQty) {
      setEditError(
        `Cannot set on-hand stock (${editOnHandQty}) below currently reserved stock (${editingItem.reservedQty}). Pending orders hold this quantity.`,
      );
      return;
    }

    if (editPrice <= 0) {
      setEditError("Selling price must be greater than zero.");
      return;
    }

    updateMutation.mutate({
      medicineId: editingItem.medicineId,
      pharmacyId: editingItem.pharmacyId,
      onHandQty: editOnHandQty,
      price: editPrice,
    });
  };

  const handleAddMedicineSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCatalogMed) {
      setAddError("Please select a medicine from the catalog search");
      return;
    }

    if (addQty < 0 || addPrice <= 0) {
      setAddError("Quantity must be >= 0 and price must be > 0");
      return;
    }

    addMutation.mutate({
      medicineId: selectedCatalogMed._id,
      onHandQty: addQty,
      price: addPrice,
    });
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Toast notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 bg-primary text-primary-foreground rounded-card shadow-lg border border-primary/20 text-sm font-medium animate-fade-in"
        >
          <CheckCircle2 size={18} aria-hidden="true" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-foreground">
            Pharmacy Inventory
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage physical stock levels, selling prices, and reservations for
            your assigned pharmacy
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => refetch()}
            className="btn-outline flex items-center gap-1.5 text-xs py-2 px-3"
            aria-label="Refresh inventory"
          >
            <RefreshCw size={14} className={isLoading ? "animate-spin" : ""} />
            Refresh
          </button>
          <button
            onClick={() => setIsAddModalOpen(true)}
            className="btn-primary flex items-center gap-1.5 text-xs py-2 px-3"
          >
            <Plus size={15} />
            Add Medicine
          </button>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-4 rounded-card border border-border bg-surface flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
            <Package size={20} />
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Total SKUs</p>
            <p className="font-heading text-xl font-bold text-foreground tabular-nums">
              {totalSkus}
            </p>
          </div>
        </div>

        <div className="p-4 rounded-card border border-border bg-surface flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-secondary/10 flex items-center justify-center text-secondary">
            <CheckCircle2 size={20} />
          </div>
          <div>
            <p className="text-xs text-muted-foreground">In Stock</p>
            <p className="font-heading text-xl font-bold text-foreground tabular-nums">
              {inStockCount}
            </p>
          </div>
        </div>

        <div className="p-4 rounded-card border border-border bg-surface flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 flex items-center justify-center text-amber-600 dark:text-amber-400">
            <AlertTriangle size={20} />
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Low Stock (≤ 5)</p>
            <p className="font-heading text-xl font-bold text-foreground tabular-nums">
              {lowStockCount}
            </p>
          </div>
        </div>

        <div className="p-4 rounded-card border border-border bg-surface flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-500/10 flex items-center justify-center text-blue-600 dark:text-blue-400">
            <Lock size={20} />
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Active Reserved</p>
            <p className="font-heading text-xl font-bold text-foreground tabular-nums">
              {totalReserved}
            </p>
          </div>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3 rounded-card border border-border bg-surface">
        {/* Search */}
        <div className="relative flex-1 max-w-md">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search medicine by trade or generic name…"
            className="w-full pl-9 pr-3 py-2 text-sm bg-background border border-border rounded-input text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {(
            [
              { id: "all", label: `All Items (${totalSkus})` },
              { id: "in_stock", label: `In Stock (${inStockCount})` },
              { id: "low_stock", label: `Low Stock (${lowStockCount})` },
              {
                id: "out_of_stock",
                label: `Out of Stock (${outOfStockCount})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === tab.id
                  ? "bg-primary text-primary-foreground"
                  : "bg-surface text-muted-foreground hover:bg-muted/40 hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Inventory Table */}
      <div className="rounded-card border border-border bg-surface overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/20 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                <th className="py-3 px-4">Medicine</th>
                <th className="py-3 px-3 text-right">Physical On-Hand</th>
                <th className="py-3 px-3 text-right">Reserved (Hold)</th>
                <th className="py-3 px-3 text-right">Available</th>
                <th className="py-3 px-3 text-right">Unit Price</th>
                <th className="py-3 px-4">Last Verified</th>
                <th className="py-3 px-4 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading && (
                <tr>
                  <td
                    colSpan={7}
                    className="py-12 text-center text-muted-foreground"
                  >
                    <div className="flex flex-col items-center gap-2">
                      <RefreshCw
                        size={24}
                        className="animate-spin text-primary"
                      />
                      <p className="text-xs">Loading pharmacy inventory…</p>
                    </div>
                  </td>
                </tr>
              )}

              {isError && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-danger">
                    <AlertCircle
                      size={24}
                      className="mx-auto mb-2 text-danger"
                    />
                    <p className="font-medium text-sm">
                      Failed to load inventory
                    </p>
                    <button
                      onClick={() => refetch()}
                      className="btn-outline text-xs mt-3 py-1 px-3"
                    >
                      Try Again
                    </button>
                  </td>
                </tr>
              )}

              {!isLoading && !isError && items.length === 0 && (
                <tr>
                  <td
                    colSpan={7}
                    className="py-12 text-center text-muted-foreground"
                  >
                    <Package size={32} className="mx-auto mb-2 opacity-40" />
                    <p className="font-medium text-foreground text-sm">
                      No inventory items found
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {search
                        ? "No items matching your search filter."
                        : "Click 'Add Medicine' to stock your catalog."}
                    </p>
                  </td>
                </tr>
              )}

              {!isLoading &&
                items.map((item) => (
                  <tr
                    key={item._id}
                    className="hover:bg-muted/10 transition-colors"
                  >
                    {/* Medicine Name & Details */}
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-foreground">
                        {item.medicine.name}
                      </div>
                      <div className="text-xs text-muted-foreground flex items-center gap-2 mt-0.5">
                        {item.medicine.genericName && (
                          <span>{item.medicine.genericName}</span>
                        )}
                        {item.medicine.packSize && (
                          <span className="bg-muted/60 px-1.5 py-0.5 rounded text-[11px]">
                            {item.medicine.packSize}
                          </span>
                        )}
                        {item.medicine.rxRequired && (
                          <span className="flex items-center gap-0.5 text-danger font-semibold text-[10px] bg-danger/10 px-1 py-0.5 rounded">
                            <ShieldAlert size={10} /> Rx
                          </span>
                        )}
                      </div>
                    </td>

                    {/* On-Hand Qty */}
                    <td className="py-3.5 px-3 text-right font-medium tabular-nums text-foreground">
                      {item.onHandQty}
                    </td>

                    {/* Reserved Qty */}
                    <td className="py-3.5 px-3 text-right">
                      {item.reservedQty > 0 ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-700 dark:text-blue-300 tabular-nums">
                          <Lock size={11} /> {item.reservedQty}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground/60 tabular-nums">
                          0
                        </span>
                      )}
                    </td>

                    {/* Available Qty */}
                    <td className="py-3.5 px-3 text-right">
                      {item.availableQty > 5 ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-secondary/15 text-secondary tabular-nums">
                          <CheckCircle2 size={11} /> {item.availableQty}
                        </span>
                      ) : item.availableQty > 0 ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 tabular-nums">
                          <AlertTriangle size={11} /> {item.availableQty}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-danger/15 text-danger tabular-nums">
                          <XCircle size={11} /> 0
                        </span>
                      )}
                    </td>

                    {/* Price */}
                    <td className="py-3.5 px-3 text-right font-semibold text-foreground tabular-nums">
                      ₹{item.price.toFixed(2)}
                    </td>

                    {/* Last Verified */}
                    <td className="py-3.5 px-4 text-xs text-muted-foreground">
                      {item.lastVerifiedAt ? (
                        <span className="flex items-center gap-1">
                          <Clock
                            size={12}
                            className="text-muted-foreground/70"
                          />
                          {new Date(item.lastVerifiedAt).toLocaleDateString(
                            "en-IN",
                            {
                              day: "2-digit",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            },
                          )}
                        </span>
                      ) : (
                        <span className="text-muted-foreground/50 italic">
                          Unverified
                        </span>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="py-3.5 px-4 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          onClick={() => handleOpenEdit(item)}
                          className="p-1.5 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                          title="Edit stock & price"
                          aria-label={`Edit ${item.medicine.name}`}
                        >
                          <Edit2 size={15} />
                        </button>
                        <button
                          onClick={() => verifyMutation.mutate(item)}
                          disabled={verifyMutation.isPending}
                          className="p-1.5 rounded-lg text-muted-foreground hover:text-secondary hover:bg-secondary/10 transition-colors disabled:opacity-50"
                          title="Verify physical stock"
                          aria-label={`Verify ${item.medicine.name}`}
                        >
                          <Check size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Edit Stock Modal ────────────────────────────────────────────── */}
      {editingItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-stock-title"
        >
          <div className="w-full max-w-md bg-surface border border-border rounded-card p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h2
                id="edit-stock-title"
                className="font-heading text-lg font-bold text-foreground"
              >
                Update Inventory
              </h2>
              <button
                onClick={() => setEditingItem(null)}
                className="text-muted-foreground hover:text-foreground p-1 rounded-lg"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="mt-4 space-y-4">
              <div>
                <p className="text-xs text-muted-foreground">Medicine</p>
                <p className="font-semibold text-foreground text-sm">
                  {editingItem.medicine.name}
                </p>
                {editingItem.medicine.genericName && (
                  <p className="text-xs text-muted-foreground">
                    {editingItem.medicine.genericName}
                  </p>
                )}
              </div>

              {/* Reserved notice */}
              <div className="p-3 bg-blue-500/10 border border-blue-500/20 rounded-card flex items-start gap-2.5">
                <Lock
                  size={16}
                  className="text-blue-600 dark:text-blue-400 shrink-0 mt-0.5"
                />
                <div className="text-xs">
                  <span className="font-semibold text-blue-700 dark:text-blue-300">
                    Currently Reserved: {editingItem.reservedQty} units
                  </span>
                  <p className="text-muted-foreground mt-0.5">
                    Physical on-hand quantity cannot be set below this reserved
                    amount to avoid overselling.
                  </p>
                </div>
              </div>

              {/* On-hand input */}
              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Physical On-Hand Quantity
                </label>
                <input
                  type="number"
                  min={0}
                  value={editOnHandQty}
                  onChange={(e) => {
                    const val = parseInt(e.target.value, 10) || 0;
                    setEditOnHandQty(val);
                    if (val < editingItem.reservedQty) {
                      setEditError(
                        `Cannot set on-hand stock below currently reserved amount of ${editingItem.reservedQty} units.`,
                      );
                    } else {
                      setEditError(null);
                    }
                  }}
                  className={`w-full px-3 py-2 bg-background border rounded-input text-foreground tabular-nums text-sm focus:outline-none focus:ring-2 ${
                    editOnHandQty < editingItem.reservedQty
                      ? "border-danger focus:ring-danger/30"
                      : "border-border focus:ring-primary/30"
                  }`}
                  required
                />
              </div>

              {/* Price input */}
              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Unit Selling Price (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={1}
                  value={editPrice}
                  onChange={(e) =>
                    setEditPrice(parseFloat(e.target.value) || 0)
                  }
                  className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground tabular-nums text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                  required
                />
              </div>

              {/* Error Alert */}
              {editError && (
                <div className="p-3 bg-danger/10 border border-danger/20 rounded-card text-xs text-danger flex items-start gap-2">
                  <AlertCircle size={15} className="shrink-0 mt-0.5" />
                  <span>{editError}</span>
                </div>
              )}

              {/* Modal Actions */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="btn-outline text-xs py-2 px-4"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    updateMutation.isPending ||
                    editOnHandQty < editingItem.reservedQty
                  }
                  className="btn-primary text-xs py-2 px-4 disabled:opacity-50"
                >
                  {updateMutation.isPending ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Add Medicine Modal ─────────────────────────────────────────── */}
      {isAddModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-stock-title"
        >
          <div className="w-full max-w-lg bg-surface border border-border rounded-card p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h2
                id="add-stock-title"
                className="font-heading text-lg font-bold text-foreground"
              >
                Add Medicine to Stock
              </h2>
              <button
                onClick={() => {
                  setIsAddModalOpen(false);
                  setSelectedCatalogMed(null);
                }}
                className="text-muted-foreground hover:text-foreground p-1 rounded-lg"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleAddMedicineSubmit} className="mt-4 space-y-4">
              {/* Search catalog */}
              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Search Medicine Catalog
                </label>
                <div className="relative">
                  <Search
                    size={15}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                  />
                  <input
                    type="search"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder="Type at least 2 letters (e.g. Paracetamol, Crocin)…"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-background border border-border rounded-input text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>

                {/* Catalog results dropdown */}
                {isCatalogLoading && (
                  <p className="text-xs text-muted-foreground mt-2">
                    Searching catalog…
                  </p>
                )}
                {catalogData &&
                  catalogData.data &&
                  catalogData.data.length > 0 &&
                  !selectedCatalogMed && (
                    <div className="mt-2 max-h-48 overflow-y-auto border border-border rounded-card divide-y divide-border bg-background">
                      {catalogData.data.map((med) => (
                        <button
                          type="button"
                          key={med._id}
                          onClick={() => {
                            setSelectedCatalogMed(med);
                            if (med.sellingPrice) setAddPrice(med.sellingPrice);
                            else if (med.mrp) setAddPrice(med.mrp);
                          }}
                          className="w-full text-left p-2.5 hover:bg-muted/30 transition-colors flex items-center justify-between"
                        >
                          <div>
                            <p className="text-xs font-semibold text-foreground">
                              {med.name}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {med.genericName || med.packSize}
                            </p>
                          </div>
                          <span className="text-xs text-primary font-medium">
                            Select
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
              </div>

              {/* Selected medicine preview */}
              {selectedCatalogMed && (
                <div className="p-3 bg-primary/10 border border-primary/20 rounded-card flex items-center justify-between">
                  <div>
                    <span className="text-xs text-muted-foreground">
                      Selected SKU:
                    </span>
                    <p className="text-sm font-bold text-foreground">
                      {selectedCatalogMed.name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {selectedCatalogMed.genericName} •{" "}
                      {selectedCatalogMed.packSize || "Standard pack"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedCatalogMed(null)}
                    className="text-xs text-danger font-medium hover:underline"
                  >
                    Change
                  </button>
                </div>
              )}

              {/* Initial Qty */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    Initial On-Hand Stock
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={addQty}
                    onChange={(e) =>
                      setAddQty(parseInt(e.target.value, 10) || 0)
                    }
                    className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground text-sm tabular-nums"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    Unit Selling Price (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={1}
                    value={addPrice}
                    onChange={(e) =>
                      setAddPrice(parseFloat(e.target.value) || 0)
                    }
                    className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground text-sm tabular-nums"
                    required
                  />
                </div>
              </div>

              {addError && (
                <div className="p-3 bg-danger/10 border border-danger/20 rounded-card text-xs text-danger flex items-start gap-2">
                  <AlertCircle size={15} className="shrink-0 mt-0.5" />
                  <span>{addError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="btn-outline text-xs py-2 px-4"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addMutation.isPending || !selectedCatalogMed}
                  className="btn-primary text-xs py-2 px-4 disabled:opacity-50"
                >
                  {addMutation.isPending ? "Adding…" : "Add to Stock"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
