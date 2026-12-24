"use client";

import React, { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertTriangle,
  CalendarClock,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers/app-provider";
import {
  cleanupTestSales,
  exportFullBackupJson,
  fetchSales,
  resetDemoState,
  updateSettings,
} from "@/lib/repository";
import {
  downloadWeeklySalesReportCsv,
  getLastWeeklyDownloadAt,
  isWeeklyAutoDownloadEnabled,
  setWeeklyAutoDownloadEnabled,
} from "@/lib/weekly-report";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { formatPKTDateTime } from "@/lib/timezone";
import { settingsSchema } from "@/lib/validators";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, Textarea } from "@/components/ui/primitives";

export default function SettingsPage() {
  const { settings, demoMode, refreshData } = useApp();
  const [saving, setSaving] = useState(false);

  // Weekly auto-report state
  const [autoWeekly, setAutoWeekly] = useState(true);
  const [lastWeeklyAt, setLastWeeklyAt] = useState<string | null>(null);
  const [downloadingWeekly, setDownloadingWeekly] = useState(false);

  // Change password state
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  // Cleanup test orders state
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupMode, setCleanupMode] = useState<"restore_stock" | "clear_only">("restore_stock");
  const [cleanupConfirmText, setCleanupConfirmText] = useState("");
  const [cleaning, setCleaning] = useState(false);

  useEffect(() => {
    setAutoWeekly(isWeeklyAutoDownloadEnabled());
    setLastWeeklyAt(getLastWeeklyDownloadAt());
  }, []);

  const form = useForm({
    resolver: zodResolver(settingsSchema),
    defaultValues: {
      shop_name: settings.shop_name,
      shop_tagline: settings.shop_tagline,
      address: settings.address,
      phone: settings.phone,
      receipt_paper_width: settings.receipt_paper_width,
      receipt_footer: settings.receipt_footer,
      currency_code: settings.currency_code,
      currency_symbol: settings.currency_symbol,
      default_low_stock_threshold: settings.default_low_stock_threshold,
      allow_cashier_discount: settings.allow_cashier_discount,
      max_cashier_discount_pct: settings.max_cashier_discount_pct,
      allow_cashier_credit_sale: settings.allow_cashier_credit_sale,
      allow_negative_stock: settings.allow_negative_stock,
      tax_enabled: settings.tax_enabled,
      tax_rate_pct: settings.tax_rate_pct,
    },
  });

  useEffect(() => {
    form.reset({
      shop_name: settings.shop_name,
      shop_tagline: settings.shop_tagline,
      address: settings.address,
      phone: settings.phone,
      receipt_paper_width: settings.receipt_paper_width,
      receipt_footer: settings.receipt_footer,
      currency_code: settings.currency_code,
      currency_symbol: settings.currency_symbol,
      default_low_stock_threshold: settings.default_low_stock_threshold,
      allow_cashier_discount: settings.allow_cashier_discount,
      max_cashier_discount_pct: settings.max_cashier_discount_pct,
      allow_cashier_credit_sale: settings.allow_cashier_credit_sale,
      allow_negative_stock: settings.allow_negative_stock,
      tax_enabled: settings.tax_enabled,
      tax_rate_pct: settings.tax_rate_pct,
    });
  }, [settings, form]);

  const onSave = async (values: {
    shop_name: string;
    shop_tagline: string;
    address: string;
    phone: string;
    receipt_paper_width: number;
    receipt_footer: string;
    currency_code: string;
    currency_symbol: string;
    default_low_stock_threshold: number;
    allow_cashier_discount: boolean;
    max_cashier_discount_pct: number;
    allow_cashier_credit_sale: boolean;
    allow_negative_stock: boolean;
    tax_enabled: boolean;
    tax_rate_pct: number;
  }) => {
    setSaving(true);
    try {
      await updateSettings({
        ...values,
        allow_cashier_discount: true,
        max_cashier_discount_pct: 100,
        allow_cashier_credit_sale: true,
        receipt_paper_width: values.receipt_paper_width === 58 ? 58 : 80,
      });
      await refreshData();
      toast.success("Settings saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAutoWeekly = (checked: boolean) => {
    setAutoWeekly(checked);
    setWeeklyAutoDownloadEnabled(checked);
    toast.success(
      checked
        ? "Weekly automatic report download turned ON."
        : "Weekly automatic report download turned OFF."
    );
  };

  const handleDownloadWeeklyNow = async () => {
    setDownloadingWeekly(true);
    try {
      const sales = await fetchSales(1000);
      const count = downloadWeeklySalesReportCsv(sales, {
        onlyIfHasSales: false,
        markTimestamp: true,
      });
      setLastWeeklyAt(getLastWeeklyDownloadAt());
      toast.success(
        count > 0
          ? `Downloaded weekly report (${count} orders) to Downloads folder.`
          : "Downloaded weekly report (0 orders in the last 7 days)."
      );
    } catch {
      toast.error("Failed to download weekly report.");
    } finally {
      setDownloadingWeekly(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured()) {
      toast.info("Connect Supabase Auth to change your account password.");
      return;
    }
    if (newPassword.length < 8) {
      toast.error("New password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("Passwords do not match.");
      return;
    }
    setChangingPassword(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        toast.error(error.message);
        return;
      }
      setNewPassword("");
      setConfirmPassword("");
      toast.success("Password updated successfully!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update password.");
    } finally {
      setChangingPassword(false);
    }
  };

  const handleCleanupOrders = async () => {
    if (cleanupConfirmText.trim().toUpperCase() !== "DELETE") {
      toast.error("Type DELETE to confirm cleanup.");
      return;
    }
    setCleaning(true);
    try {
      const res = await cleanupTestSales(cleanupMode);
      await refreshData();
      setCleanupOpen(false);
      setCleanupConfirmText("");
      toast.success(
        `Cleaned up ${res.deleted_sales} test order${res.deleted_sales === 1 ? "" : "s"}${
          cleanupMode === "restore_stock" ? " and restored stock counts." : "."
        }`
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to clean up test orders. Make sure migration 006 is applied in Supabase."
      );
    } finally {
      setCleaning(false);
    }
  };

  const handleBackup = async () => {
    try {
      const json = await exportFullBackupJson();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `butt-auto-oil-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("JSON backup downloaded.");
    } catch {
      toast.error("Failed to generate backup.");
    }
  };

  const handleResetDemo = async () => {
    resetDemoState();
    await refreshData();
    toast.success("Demo database reset to starter catalog.");
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-brand-navy">Shop Settings</h1>
        <p className="text-sm text-muted-foreground">
          Configure receipt branding, automatic weekly reports, password, backups, and test-order cleanup.
        </p>
      </div>

      <form onSubmit={form.handleSubmit(onSave)} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Shop Identity &amp; Receipt Branding</CardTitle>
            <CardDescription>Displayed on 58mm and 80mm thermal receipts and barcode sheets.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Shop Name</Label>
              <Input {...form.register("shop_name")} />
            </div>
            <div className="space-y-1.5">
              <Label>Phone Number</Label>
              <Input {...form.register("phone")} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Address</Label>
              <Input {...form.register("address")} />
            </div>
            <div className="space-y-1.5">
              <Label>Receipt Paper Width</Label>
              <Select {...form.register("receipt_paper_width")}>
                <option value={80}>80mm Standard Thermal</option>
                <option value={58}>58mm Compact Thermal</option>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label>Currency Code</Label>
                <Input {...form.register("currency_code")} />
              </div>
              <div className="space-y-1.5">
                <Label>Symbol</Label>
                <Input {...form.register("currency_symbol")} />
              </div>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Receipt Footer Message</Label>
              <Textarea {...form.register("receipt_footer")} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Inventory, Tax &amp; Checkout Rules</CardTitle>
            <CardDescription>Enforced during POS checkout and inventory updates.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Default Low-Stock Threshold</Label>
                <Input type="number" {...form.register("default_low_stock_threshold")} />
              </div>
              <div className="space-y-1.5">
                <Label>Tax Rate (%)</Label>
                <Input type="number" step="0.1" {...form.register("tax_rate_pct")} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-sm">
              <label className="flex items-center gap-2 rounded-md border p-3 cursor-pointer">
                <input type="checkbox" {...form.register("allow_negative_stock")} />
                <span>Allow selling below zero stock</span>
              </label>
              <label className="flex items-center gap-2 rounded-md border p-3 cursor-pointer">
                <input type="checkbox" {...form.register("tax_enabled")} />
                <span>Enable sales tax calculation</span>
              </label>
            </div>
          </CardContent>
        </Card>

        <div className="flex justify-end">
          <Button type="submit" variant="accent" size="lg" disabled={saving}>
            <Save className="h-4 w-4" />
            {saving ? "Saving..." : "Save Settings"}
          </Button>
        </div>
      </form>

      {/* Automatic Weekly Report Download */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-brand-amber-dark" />
            Automatic Weekly Report Download
          </CardTitle>
          <CardDescription>
            Automatically saves the last 7 days&apos; sales &amp; profit CSV directly into your browser&apos;s{" "}
            <strong>Downloads</strong> folder once every 7 days when the app is opened.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="flex items-center gap-2 rounded-md border p-3 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={autoWeekly}
              onChange={(e) => handleToggleAutoWeekly(e.target.checked)}
            />
            <span>
              <strong>Auto-download weekly CSV report</strong> every 7 days
            </span>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
            <span>
              Last downloaded:{" "}
              <strong>{lastWeeklyAt ? formatPKTDateTime(lastWeeklyAt) : "Not yet"}</strong>
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={downloadingWeekly}
              onClick={handleDownloadWeeklyNow}
            >
              <Download className="h-4 w-4" />
              {downloadingWeekly ? "Preparing..." : "Download Weekly Report Now"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Change Password */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-brand-navy" />
            Change Password
          </CardTitle>
          <CardDescription>
            {isSupabaseConfigured()
              ? "Update your Admin login password securely."
              : "Password changes activate automatically once Supabase Auth is connected."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleChangePassword} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="new-password">New Password</Label>
              <div className="relative">
                <Input
                  id="new-password"
                  type={showPasswords ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPasswords((v) => !v)}
                  className="absolute right-2.5 top-2.5 text-slate-500 hover:text-slate-800"
                  aria-label="Toggle password visibility"
                >
                  {showPasswords ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-password">Confirm New Password</Label>
              <Input
                id="confirm-password"
                type={showPasswords ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Re-enter new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <Button type="submit" variant="default" disabled={changingPassword}>
                <KeyRound className="h-4 w-4" />
                {changingPassword ? "Updating..." : "Update Password"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Backup & Export */}
      <Card>
        <CardHeader>
          <CardTitle>Backup &amp; Export</CardTitle>
          <CardDescription>Download a full JSON snapshot of products, sales, ledgers, and settings.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button variant="outline" onClick={handleBackup}>
            <Download className="h-4 w-4" />
            Export JSON Backup
          </Button>
          {demoMode && (
            <Button variant="outline" onClick={handleResetDemo}>
              <RotateCcw className="h-4 w-4" />
              Reset Local Demo Data
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Danger Zone — Clean Up Test Orders */}
      <Card className="border-red-200 bg-red-50/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-red-700">
            <AlertTriangle className="h-5 w-5" />
            Clean Up Test Orders
          </CardTitle>
          <CardDescription className="text-red-900/80">
            Remove all test sales, receipts, and payment records while keeping your{" "}
            <strong>products, prices, customers, suppliers, and shop settings</strong> intact.
            Always download a backup first!
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              setCleanupConfirmText("");
              setCleanupMode("restore_stock");
              setCleanupOpen(true);
            }}
          >
            <Trash2 className="h-4 w-4" />
            Clean Up Test Orders
          </Button>
        </CardContent>
      </Card>

      {/* Double-Confirmation Cleanup Dialog */}
      <Dialog open={cleanupOpen} onOpenChange={setCleanupOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive">Clean Up All Test Orders?</DialogTitle>
            <DialogDescription>
              This permanently removes all sales, receipts, and sale payment records and resets receipt numbering back to <strong>0001</strong>. Products, suppliers, customers, and settings are NOT deleted.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2 text-sm">
              <label className="flex items-start gap-2 rounded-md border bg-slate-50 p-3 cursor-pointer">
                <input
                  type="radio"
                  name="cleanup-mode"
                  checked={cleanupMode === "restore_stock"}
                  onChange={() => setCleanupMode("restore_stock")}
                  className="mt-1"
                />
                <span>
                  <strong>Restore stock back to products (Recommended)</strong>
                  <span className="block text-xs text-muted-foreground">
                    Adds quantities from deleted test orders back to inventory and reverses test credit balances.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 rounded-md border bg-slate-50 p-3 cursor-pointer">
                <input
                  type="radio"
                  name="cleanup-mode"
                  checked={cleanupMode === "clear_only"}
                  onChange={() => setCleanupMode("clear_only")}
                  className="mt-1"
                />
                <span>
                  <strong>Delete orders only, keep current stock</strong>
                  <span className="block text-xs text-muted-foreground">
                    Use if you already adjusted your real physical stock counts.
                  </span>
                </span>
              </label>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cleanup-confirm">
                Type <span className="font-mono font-bold text-destructive">DELETE</span> to confirm
              </Label>
              <Input
                id="cleanup-confirm"
                value={cleanupConfirmText}
                onChange={(e) => setCleanupConfirmText(e.target.value)}
                placeholder="DELETE"
                className="font-mono uppercase"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setCleanupOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={cleaning || cleanupConfirmText.trim().toUpperCase() !== "DELETE"}
              onClick={handleCleanupOrders}
            >
              {cleaning ? "Cleaning..." : "Yes, Clean Up Orders"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
