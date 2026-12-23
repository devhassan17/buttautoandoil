"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  Barcode,
  Boxes,
  CloudOff,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  RefreshCw,
  Settings,
  ShoppingCart,
  Truck,
  Users,
  Wifi,
  WifiOff,
  AlertTriangle,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers/app-provider";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { formatPKTDate } from "@/lib/timezone";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  ownerOnly?: boolean;
  highlight?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/pos", label: "POS Checkout", icon: ShoppingCart, highlight: true },
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/products", label: "Products", icon: Package },
  { href: "/barcodes", label: "Barcode Labels", icon: Barcode },
  { href: "/inventory", label: "Inventory & Stock", icon: Boxes, ownerOnly: true },
  { href: "/customers", label: "Customers & Credit", icon: Users },
  { href: "/suppliers", label: "Suppliers", icon: Truck, ownerOnly: true },
  { href: "/reports", label: "Reports & Profit", icon: BarChart3, ownerOnly: true },
  { href: "/sync", label: "Offline Queue", icon: RefreshCw },
  { href: "/settings", label: "Settings", icon: Settings, ownerOnly: true },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    profile,
    settings,
    demoMode,
    connectionState,
    offlineQueue,
    setLocalDemoRole,
  } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [todayLabel, setTodayLabel] = useState("");

  useEffect(() => {
    setTodayLabel(formatPKTDate(new Date()));
  }, []);

  if (pathname === "/login") {
    return <>{children}</>;
  }

  const role = profile?.role ?? "cashier";
  const visibleNav = NAV_ITEMS.filter((item) => !item.ownerOnly || role === "owner");
  const pendingCount = offlineQueue.length;

  const handleLogout = async () => {
    if (isSupabaseConfigured()) {
      const supabase = createClient();
      await supabase.auth.signOut();
      toast.success("Signed out.");
      router.push("/login");
    } else {
      router.push("/login");
    }
  };

  const statusBadge = () => {
    switch (connectionState) {
      case "syncing":
        return (
          <Link href="/sync">
            <Badge variant="accent" className="gap-1.5 cursor-pointer">
              <RefreshCw className="h-3 w-3 animate-spin" />
              Syncing...
            </Badge>
          </Link>
        );
      case "offline":
        return (
          <Link href="/sync">
            <Badge variant="warning" className="gap-1.5 cursor-pointer">
              <WifiOff className="h-3 w-3" />
              Offline{pendingCount > 0 ? ` (${pendingCount})` : ""}
            </Badge>
          </Link>
        );
      case "sync_error":
        return (
          <Link href="/sync">
            <Badge variant="destructive" className="gap-1.5 cursor-pointer">
              <AlertTriangle className="h-3 w-3" />
              Sync Issue ({pendingCount})
            </Badge>
          </Link>
        );
      default:
        return (
          <Link href="/sync">
            <Badge variant="success" className="gap-1.5 cursor-pointer">
              <Wifi className="h-3 w-3" />
              Online{pendingCount > 0 ? ` · ${pendingCount} queued` : ""}
            </Badge>
          </Link>
        );
    }
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col bg-brand-navy text-slate-200">
      {/* Brand Lockup */}
      <div className="flex h-16 items-center gap-3 border-b border-slate-800 px-3.5">
        <div className="flex h-11 w-12 shrink-0 items-center justify-center rounded-lg bg-white p-1 shadow-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icons/logo.png"
            alt={settings.shop_name}
            className="h-full w-full object-contain"
          />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-bold tracking-tight text-white">
            {settings.shop_name}
          </p>
          <p className="truncate text-[11px] text-slate-400">Lahore · PKR POS</p>
        </div>
        <button
          onClick={() => setMobileOpen(false)}
          className="ml-auto rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Main navigation">
        {visibleNav.map((item) => {
          const isActive =
            item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                item.highlight && !isActive && "bg-brand-amber/15 text-amber-300 hover:bg-brand-amber/25",
                item.highlight && isActive && "bg-brand-amber text-white shadow-sm",
                !item.highlight && isActive && "bg-slate-800 text-white",
                !item.highlight && !isActive && "text-slate-300 hover:bg-slate-800/70 hover:text-white"
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
              {item.href === "/sync" && pendingCount > 0 && (
                <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-slate-950">
                  {pendingCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* Demo mode role switcher (clearly labeled; hidden when Supabase Auth is active) */}
      {demoMode && (
        <div className="mx-3 mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
            <CloudOff className="h-3.5 w-3.5" />
            Local Demo Mode
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-300">
            Connect Supabase env vars for live multi-device auth & DB.
          </p>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setLocalDemoRole("owner")}
              className={cn(
                "rounded px-2 py-1 text-[11px] font-semibold transition",
                role === "owner"
                  ? "bg-brand-amber text-white"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              )}
            >
              Owner
            </button>
            <button
              type="button"
              onClick={() => setLocalDemoRole("cashier")}
              className={cn(
                "rounded px-2 py-1 text-[11px] font-semibold transition",
                role === "cashier"
                  ? "bg-brand-amber text-white"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              )}
            >
              Cashier
            </button>
          </div>
        </div>
      )}

      {/* User & Sign Out */}
      <div className="border-t border-slate-800 p-3">
        <div className="mb-2 flex items-center justify-between px-2">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-white">
              {profile?.full_name ?? "Loading..."}
            </p>
            <p className="text-[11px] capitalize text-slate-400">
              {role === "owner" ? "Owner / Admin" : "Cashier"}
            </p>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={handleLogout}
          className="w-full justify-start text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </Button>
      </div>
    </div>
  );

  return (
    <div className="app-shell flex min-h-screen bg-background">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden w-60 shrink-0 lg:block">
        <div className="sticky top-0 h-screen">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[85vw]">{renderSidebarContent()}</aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Bar */}
        <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-white px-4 shadow-sm">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="flex min-w-0 items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/icons/logo.png"
              alt={settings.shop_name}
              className="h-7 w-auto shrink-0 object-contain lg:hidden"
            />
            <span className="truncate text-sm font-bold text-brand-navy">
              {settings.shop_name}
            </span>
            <span className="hidden text-xs text-slate-400 sm:inline">·</span>
            <span className="hidden text-xs text-slate-500 sm:inline">
              {todayLabel || "Lahore (PKT)"}
            </span>
          </div>

          <div className="ml-auto flex items-center gap-2.5">
            {statusBadge()}
            <div className="hidden items-center gap-2 border-l pl-2.5 text-right md:flex">
              <div>
                <p className="text-xs font-semibold leading-none text-brand-navy">
                  {profile?.full_name ?? "Staff"}
                </p>
                <p className="mt-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                  {role === "owner" ? "Owner" : "Cashier"}
                </p>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}

