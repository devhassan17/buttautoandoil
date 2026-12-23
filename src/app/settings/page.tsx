"use client";

import React, { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Download, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers/app-provider";
import {
  exportFullBackupJson,
  resetDemoState,
  updateSettings,
} from "@/lib/repository";
import { settingsSchema } from "@/lib/validators";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, Textarea } from "@/components/ui/primitives";

export default function SettingsPage() {
  const { settings, profile, demoMode, refreshData } = useApp();
  const isOwner = (profile?.role ?? "cashier") === "owner";
  const [saving, setSaving] = useState(false);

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

  if (!isOwner) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <h2 className="text-lg font-semibold text-brand-navy">Owner Access Required</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Only the Owner/Admin can change shop settings and cashier permissions.
          </p>
        </CardContent>
      </Card>
    );
  }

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
          Configure receipt branding, cashier permissions, stock thresholds, and backups.
        </p>
      </div>

      <form onSubmit={form.handleSubmit(onSave)} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Shop Identity & Receipt Branding</CardTitle>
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
            <CardTitle>Cashier Permissions & Inventory Rules</CardTitle>
            <CardDescription>Enforced on the server/database during checkout RPC.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Default Low-Stock Threshold</Label>
                <Input type="number" {...form.register("default_low_stock_threshold")} />
              </div>
              <div className="space-y-1.5">
                <Label>Max Cashier Discount (%)</Label>
                <Input type="number" step="0.5" {...form.register("max_cashier_discount_pct")} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-sm">
              <label className="flex items-center gap-2 rounded-md border p-3 cursor-pointer">
                <input type="checkbox" {...form.register("allow_cashier_discount")} />
                <span>Allow cashiers to apply discounts</span>
              </label>
              <label className="flex items-center gap-2 rounded-md border p-3 cursor-pointer">
                <input type="checkbox" {...form.register("allow_cashier_credit_sale")} />
                <span>Allow cashiers to process credit sales</span>
              </label>
              <label className="flex items-center gap-2 rounded-md border p-3 cursor-pointer">
                <input type="checkbox" {...form.register("allow_negative_stock")} />
                <span>Allow selling below zero stock</span>
              </label>
              <label className="flex items-center gap-2 rounded-md border p-3 cursor-pointer">
                <input type="checkbox" {...form.register("tax_enabled")} />
                <span>Enable sales tax calculation</span>
              </label>
            </div>

            <div className="max-w-xs space-y-1.5">
              <Label>Tax Rate (%)</Label>
              <Input type="number" step="0.1" {...form.register("tax_rate_pct")} />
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

      <Card>
        <CardHeader>
          <CardTitle>Backup & Export</CardTitle>
          <CardDescription>Download a full JSON snapshot of products, sales, ledgers, and settings.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button variant="outline" onClick={handleBackup}>
            <Download className="h-4 w-4" />
            Export JSON Backup
          </Button>
          {demoMode && (
            <Button variant="destructive" onClick={handleResetDemo}>
              <RotateCcw className="h-4 w-4" />
              Reset Local Demo Data
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

