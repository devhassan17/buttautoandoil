"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  cacheCustomers,
  cacheProducts,
  cacheSettings,
  enqueueOfflineSale,
  getCachedCustomers,
  getCachedProducts,
  getCachedSettings,
  getLastCatalogSyncTime,
  getOfflineQueue,
  removeQueuedSale,
  updateQueuedSale,
} from "@/lib/offline-db";
import { completeSale, fetchBootstrap, fetchSales } from "@/lib/repository";
import {
  downloadWeeklySalesReportCsv,
  isWeeklyReportDue,
} from "@/lib/weekly-report";
import { isDemoMode } from "@/lib/supabase/env";
import { createInitialDemoState } from "@/lib/demo-seed";
import type {
  AppSettings,
  Category,
  Customer,
  OfflineSalePayload,
  Product,
  Profile,
  QueuedOfflineSale,
  Supplier,
} from "@/types/database";

export type ConnectionState = "online" | "offline" | "syncing" | "sync_error";

interface AppContextValue {
  loading: boolean;
  demoMode: boolean;
  error: string | null;
  profile: Profile | null;
  settings: AppSettings;
  categories: Category[];
  suppliers: Supplier[];
  products: Product[];
  customers: Customer[];
  connectionState: ConnectionState;
  offlineQueue: QueuedOfflineSale[];
  lastCatalogSync: string | null;
  refreshData: () => Promise<void>;
  syncOfflineQueue: () => Promise<void>;
  queueSaleOffline: (payload: OfflineSalePayload) => Promise<QueuedOfflineSale>;
  dismissQueuedSale: (idempotencyKey: string) => Promise<void>;
}

const DEFAULT_SETTINGS = createInitialDemoState().settings;
const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [demoMode, setDemoMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [categories, setCategories] = useState<Category[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [hasSyncError, setHasSyncError] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<QueuedOfflineSale[]>([]);
  const [lastCatalogSync, setLastCatalogSync] = useState<string | null>(null);
  const syncingRef = useRef(false);

  const loadQueue = useCallback(async () => {
    const q = await getOfflineQueue();
    setOfflineQueue(q);
    setHasSyncError(q.some((item) => item.status === "conflict" || item.status === "failed"));
    const last = await getLastCatalogSyncTime();
    setLastCatalogSync(last);
  }, []);

  const refreshData = useCallback(async () => {
    try {
      setError(null);
      const data = await fetchBootstrap();
      setDemoMode(data.demoMode);
      setProfile(data.profile);
      setSettings(data.settings);
      setCategories(data.categories);
      setSuppliers(data.suppliers);
      setProducts(data.products);
      setCustomers(data.customers);

      // Persist limited POS catalog for offline checkout (never sensitive admin tables)
      await Promise.all([
        cacheProducts(data.products),
        cacheCustomers(data.customers),
        cacheSettings(data.settings),
      ]);
      setLastCatalogSync(new Date().toISOString());
    } catch (err) {
      // Fallback to IndexedDB cache when network drops
      const [cachedProds, cachedCusts, cachedSett] = await Promise.all([
        getCachedProducts(),
        getCachedCustomers(),
        getCachedSettings(),
      ]);
      if (cachedProds.length > 0) {
        setProducts(cachedProds);
        setCustomers(cachedCusts);
        if (cachedSett) setSettings(cachedSett);
        setDemoMode(isDemoMode());
      } else {
        setError(err instanceof Error ? err.message : "Failed to load shop data.");
      }
    } finally {
      setLoading(false);
      await loadQueue();
    }
  }, [loadQueue]);

  const syncOfflineQueue = useCallback(async () => {
    if (syncingRef.current) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      toast.error("Still offline. Queued sales are safely stored in this browser.");
      return;
    }

    const queue = await getOfflineQueue();
    const pending = queue.filter((q) => q.status === "pending" || q.status === "failed");
    if (pending.length === 0) return;

    syncingRef.current = true;
    setIsSyncing(true);
    let syncedCount = 0;
    let conflictCount = 0;
    let failCount = 0;

    try {
      for (const item of pending) {
        await updateQueuedSale(item.idempotency_key, {
          status: "syncing",
          attempts: item.attempts + 1,
        });
        try {
          const res = await completeSale({ ...item.payload, source: "offline_sync" });
          if (res.status === "conflict") {
            conflictCount += 1;
            await updateQueuedSale(item.idempotency_key, {
              status: "conflict",
              conflicts: res.conflicts ?? null,
              last_error: res.message ?? "Stock or price conflict detected.",
            });
          } else {
            syncedCount += 1;
            await removeQueuedSale(item.idempotency_key);
          }
        } catch (err) {
          failCount += 1;
          await updateQueuedSale(item.idempotency_key, {
            status: "failed",
            last_error: err instanceof Error ? err.message : "Sync request failed",
          });
        }
      }

      if (syncedCount > 0) {
        toast.success(`Synced ${syncedCount} offline sale${syncedCount === 1 ? "" : "s"}.`);
      }
      if (conflictCount > 0) {
        toast.warning(
          `${conflictCount} offline sale${conflictCount === 1 ? "" : "s"} flagged for review due to stock/price conflicts.`
        );
      }
      if (failCount > 0) {
        toast.error(
          `${failCount} sale${failCount === 1 ? "" : "s"} failed to sync and remain safely queued.`
        );
      }
      await refreshData();
    } finally {
      syncingRef.current = false;
      setIsSyncing(false);
      await loadQueue();
    }
  }, [loadQueue, refreshData]);

  const queueSaleOffline = useCallback(
    async (payload: OfflineSalePayload) => {
      const record = await enqueueOfflineSale(payload);
      await loadQueue();
      return record;
    },
    [loadQueue]
  );

  const dismissQueuedSale = useCallback(
    async (idempotencyKey: string) => {
      await removeQueuedSale(idempotencyKey);
      await loadQueue();
    },
    [loadQueue]
  );

  // Service Worker registration for PWA shell
  useEffect(() => {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Ignore SW errors in unsupported environments
      });
    }
  }, []);

  // Connectivity listeners
  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOnline(navigator.onLine);

    const handleOnline = () => {
      setIsOnline(true);
      toast.success("Back online — checking pending offline queue...");
      void syncOfflineQueue();
    };
    const handleOffline = () => {
      setIsOnline(false);
      toast.warning("Connection lost — Offline POS mode active.");
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [syncOfflineQueue]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // Automatic weekly CSV report download straight to browser Downloads folder (once every 7 days)
  useEffect(() => {
    if (loading || error || typeof window === "undefined") return;
    if (window.location.pathname === "/login") return;
    if (!isWeeklyReportDue()) return;

    let cancelled = false;
    fetchSales(500)
      .then((rows) => {
        if (cancelled) return;
        const count = downloadWeeklySalesReportCsv(rows, {
          onlyIfHasSales: true,
          markTimestamp: true,
        });
        if (count > 0) {
          toast.success(
            `Weekly report downloaded (${count} orders) to your Downloads folder.`
          );
        }
      })
      .catch(() => {
        // Silent — never interrupt POS checkout if offline
      });

    return () => {
      cancelled = true;
    };
  }, [loading, error]);

  const connectionState: ConnectionState = useMemo(() => {
    if (isSyncing) return "syncing";
    if (!isOnline) return "offline";
    if (hasSyncError) return "sync_error";
    return "online";
  }, [isOnline, isSyncing, hasSyncError]);

  const value: AppContextValue = {
    loading,
    demoMode,
    error,
    profile,
    settings,
    categories,
    suppliers,
    products,
    customers,
    connectionState,
    offlineQueue,
    lastCatalogSync,
    refreshData,
    syncOfflineQueue,
    queueSaleOffline,
    dismissQueuedSale,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}

