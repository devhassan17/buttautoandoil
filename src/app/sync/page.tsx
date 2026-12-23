"use client";

import React from "react";
import {
  AlertTriangle,
  Database,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useApp } from "@/components/providers/app-provider";
import { formatPKR } from "@/lib/money";
import { formatPKTDateTime } from "@/lib/timezone";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function SyncQueuePage() {
  const {
    connectionState,
    offlineQueue,
    lastCatalogSync,
    settings,
    products,
    syncOfflineQueue,
    refreshData,
    dismissQueuedSale,
  } = useApp();
  const sym = settings.currency_symbol;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-brand-navy">
            Offline Queue & Synchronization
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage IndexedDB cached products and queued offline POS transactions.
          </p>
        </div>

        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void refreshData()}>
            <Database className="h-4 w-4" />
            Refresh Cache
          </Button>
          <Button
            variant="accent"
            onClick={() => void syncOfflineQueue()}
            disabled={connectionState === "syncing" || offlineQueue.length === 0}
          >
            <RefreshCw className={`h-4 w-4 ${connectionState === "syncing" ? "animate-spin" : ""}`} />
            Sync Now ({offlineQueue.length})
          </Button>
        </div>
      </div>

      {/* Status Summary */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase">Connection</CardDescription>
            <CardTitle className="flex items-center gap-2 text-lg capitalize">
              {connectionState === "offline" ? (
                <>
                  <WifiOff className="h-5 w-5 text-amber-600" /> Offline Mode
                </>
              ) : connectionState === "sync_error" ? (
                <>
                  <AlertTriangle className="h-5 w-5 text-destructive" /> Sync Review Needed
                </>
              ) : (
                <>
                  <Wifi className="h-5 w-5 text-emerald-600" /> {connectionState}
                </>
              )}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase">Cached Catalog</CardDescription>
            <CardTitle className="text-lg">{products.length} products in IndexedDB</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Last sync: {lastCatalogSync ? formatPKTDateTime(lastCatalogSync) : "Not synced yet"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase">Queued Sales</CardDescription>
            <CardTitle className="text-lg tabular-nums">{offlineQueue.length}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Preserved across page reloads & restarts
          </CardContent>
        </Card>
      </div>

      {/* Multi-device warning */}
      <Card className="border-amber-200 bg-amber-50/80">
        <CardContent className="flex items-start gap-3 p-4 text-xs text-amber-950">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">Important Offline Inventory Warning</p>
            <p className="leading-relaxed">
              Two computers/phones operating offline at the same time <strong>cannot share live inventory counts</strong>. When connectivity returns, every queued sale uses a unique server-side idempotency key so it can only apply once. If stock or prices changed while offline, the sale is flagged as <strong>Conflict</strong> below instead of being silently discarded.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Queue List */}
      <Card>
        <CardHeader>
          <CardTitle>Pending & Flagged Offline Transactions</CardTitle>
        </CardHeader>
        <CardContent>
          {offlineQueue.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              All transactions are synchronized. No pending offline sales.
            </p>
          ) : (
            <div className="space-y-3">
              {offlineQueue.map((item) => (
                <div key={item.idempotency_key} className="rounded-lg border p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs font-bold text-brand-navy">
                        {item.idempotency_key}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Queued {formatPKTDateTime(item.created_at)} · {item.payload.items.length} item(s) · Est.{" "}
                        <strong>{formatPKR(item.payload.estimated_total_paisa, { symbol: sym })}</strong>
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={
                          item.status === "conflict" || item.status === "failed"
                            ? "destructive"
                            : "warning"
                        }
                        className="capitalize"
                      >
                        {item.status}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void dismissQueuedSale(item.idempotency_key)}
                        className="text-destructive"
                        title="Dismiss after manual reconciliation"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  {item.last_error && (
                    <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">
                      {item.last_error}
                    </p>
                  )}

                  {item.conflicts && item.conflicts.length > 0 && (
                    <ul className="list-disc pl-5 text-xs text-red-800 space-y-0.5">
                      {item.conflicts.map((c, i) => (
                        <li key={i}>{c.message}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

