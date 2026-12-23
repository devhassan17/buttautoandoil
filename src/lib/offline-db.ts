import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type {
  AppSettings,
  Customer,
  OfflineSalePayload,
  Product,
  QueuedOfflineSale,
} from "@/types/database";

const DB_NAME = "butt_auto_oil_pos";
const DB_VERSION = 1;

interface PosDB extends DBSchema {
  products: {
    key: string;
    value: Product;
    indexes: {
      "by-internal-barcode": string;
      "by-sku": string;
    };
  };
  customers: {
    key: string;
    value: Customer;
  };
  offline_queue: {
    key: string;
    value: QueuedOfflineSale;
    indexes: {
      "by-status": string;
    };
  };
  meta: {
    key: string;
    value: {
      key: string;
      value: unknown;
      updated_at: string;
    };
  };
}

let dbPromise: Promise<IDBPDatabase<PosDB>> | null = null;

function getDb(): Promise<IDBPDatabase<PosDB>> | null {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return null;
  }
  if (!dbPromise) {
    dbPromise = openDB<PosDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("products")) {
          const store = db.createObjectStore("products", { keyPath: "id" });
          store.createIndex("by-internal-barcode", "internal_barcode", { unique: false });
          store.createIndex("by-sku", "sku", { unique: false });
        }
        if (!db.objectStoreNames.contains("customers")) {
          db.createObjectStore("customers", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("offline_queue")) {
          const q = db.createObjectStore("offline_queue", { keyPath: "idempotency_key" });
          q.createIndex("by-status", "status", { unique: false });
        }
        if (!db.objectStoreNames.contains("meta")) {
          db.createObjectStore("meta", { keyPath: "key" });
        }
      },
    });
  }
  return dbPromise;
}

export async function cacheProducts(products: Product[]): Promise<void> {
  const dbp = getDb();
  if (!dbp) return;
  const db = await dbp;
  const tx = db.transaction(["products", "meta"], "readwrite");
  await tx.objectStore("products").clear();
  for (const product of products) {
    if (product.is_active) {
      await tx.objectStore("products").put(product);
    }
  }
  await tx.objectStore("meta").put({
    key: "products_synced_at",
    value: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  await tx.done;
}

export async function getCachedProducts(): Promise<Product[]> {
  const dbp = getDb();
  if (!dbp) return [];
  const db = await dbp;
  return db.getAll("products");
}

export async function getLastCatalogSyncTime(): Promise<string | null> {
  const dbp = getDb();
  if (!dbp) return null;
  const db = await dbp;
  const row = await db.get("meta", "products_synced_at");
  return typeof row?.value === "string" ? row.value : null;
}

export async function cacheCustomers(customers: Customer[]): Promise<void> {
  const dbp = getDb();
  if (!dbp) return;
  const db = await dbp;
  const tx = db.transaction("customers", "readwrite");
  await tx.objectStore("customers").clear();
  for (const c of customers) {
    await tx.objectStore("customers").put(c);
  }
  await tx.done;
}

export async function getCachedCustomers(): Promise<Customer[]> {
  const dbp = getDb();
  if (!dbp) return [];
  const db = await dbp;
  return db.getAll("customers");
}

export async function cacheSettings(settings: AppSettings): Promise<void> {
  const dbp = getDb();
  if (!dbp) return;
  const db = await dbp;
  await db.put("meta", {
    key: "app_settings",
    value: settings,
    updated_at: new Date().toISOString(),
  });
}

export async function getCachedSettings(): Promise<AppSettings | null> {
  const dbp = getDb();
  if (!dbp) return null;
  const db = await dbp;
  const row = await db.get("meta", "app_settings");
  return (row?.value as AppSettings) ?? null;
}

export async function enqueueOfflineSale(payload: OfflineSalePayload): Promise<QueuedOfflineSale> {
  const dbp = getDb();
  const now = new Date().toISOString();
  const record: QueuedOfflineSale = {
    idempotency_key: payload.idempotency_key,
    payload: { ...payload, source: "offline_sync" },
    status: "pending",
    attempts: 0,
    last_error: null,
    conflicts: null,
    created_at: now,
    updated_at: now,
  };
  if (!dbp) return record;
  const db = await dbp;
  // Use put so retrying same idempotency_key never creates duplicates in queue
  await db.put("offline_queue", record);
  return record;
}

export async function getOfflineQueue(): Promise<QueuedOfflineSale[]> {
  const dbp = getDb();
  if (!dbp) return [];
  const db = await dbp;
  const items = await db.getAll("offline_queue");
  return items.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function updateQueuedSale(
  idempotencyKey: string,
  patch: Partial<Pick<QueuedOfflineSale, "status" | "attempts" | "last_error" | "conflicts">>
): Promise<void> {
  const dbp = getDb();
  if (!dbp) return;
  const db = await dbp;
  const existing = await db.get("offline_queue", idempotencyKey);
  if (!existing) return;
  await db.put("offline_queue", {
    ...existing,
    ...patch,
    updated_at: new Date().toISOString(),
  });
}

export async function removeQueuedSale(idempotencyKey: string): Promise<void> {
  const dbp = getDb();
  if (!dbp) return;
  const db = await dbp;
  await db.delete("offline_queue", idempotencyKey);
}

