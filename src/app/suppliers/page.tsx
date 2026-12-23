"use client";

import React, { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CreditCard, Truck, Plus } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers/app-provider";
import { recordSupplierPayment, upsertSupplier } from "@/lib/repository";
import { formatPKR, paisaToInputString, pkrToPaisa } from "@/lib/money";
import { supplierSchema } from "@/lib/validators";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/primitives";
import type { Supplier } from "@/types/database";

export default function SuppliersPage() {
  const { suppliers, settings, profile, refreshData } = useApp();
  const isOwner = (profile?.role ?? "cashier") === "owner";
  const sym = settings.currency_symbol;

  const [addOpen, setAddOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<Supplier | null>(null);
  const [payAmountPkr, setPayAmountPkr] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const form = useForm({
    resolver: zodResolver(supplierSchema),
    defaultValues: { name: "", contact_person: "", phone: "", address: "", notes: "" },
  });

  if (!isOwner) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <h2 className="text-lg font-semibold text-brand-navy">Owner Access Required</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Supplier records and payables are restricted to the Owner/Admin.
          </p>
        </CardContent>
      </Card>
    );
  }

  const totalPayables = suppliers.reduce((sum, s) => sum + Math.max(0, s.payable_balance_paisa), 0);

  const onSaveSupplier = async (values: {
    name: string;
    contact_person?: string;
    phone?: string;
    address?: string;
    notes?: string;
  }) => {
    setSaving(true);
    try {
      await upsertSupplier({
        name: values.name,
        contact_person: values.contact_person?.trim() || null,
        phone: values.phone?.trim() || null,
        address: values.address?.trim() || null,
        notes: values.notes?.trim() || null,
      });
      await refreshData();
      toast.success("Supplier added.");
      setAddOpen(false);
      form.reset();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save supplier.");
    } finally {
      setSaving(false);
    }
  };

  const handlePaySupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    const amtPaisa = pkrToPaisa(payAmountPkr);
    if (amtPaisa <= 0) return toast.error("Enter a valid payment amount.");
    setSaving(true);
    try {
      await recordSupplierPayment({
        supplier_id: payTarget.id,
        amount_paisa: amtPaisa,
        notes: payNotes.trim() || null,
      });
      await refreshData();
      toast.success("Supplier payment recorded.");
      setPayTarget(null);
      setPayAmountPkr("");
      setPayNotes("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Payment failed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-brand-navy">Suppliers & Distributors</h1>
          <p className="text-sm text-muted-foreground">
            Total payables:{" "}
            <strong className="text-brand-navy tabular-nums">
              {formatPKR(totalPayables, { symbol: sym })}
            </strong>
          </p>
        </div>
        <Button variant="accent" onClick={() => setAddOpen(true)}>
          <Plus className="h-4 w-4" />
          Add Supplier
        </Button>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Supplier</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Address</TableHead>
                <TableHead className="text-right">Payable Balance</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {suppliers.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <p className="flex items-center gap-2 font-semibold text-brand-navy">
                      <Truck className="h-4 w-4 text-slate-400" />
                      {s.name}
                    </p>
                    {s.notes && <p className="text-xs text-muted-foreground pl-6">{s.notes}</p>}
                  </TableCell>
                  <TableCell className="text-xs">
                    <p className="font-medium">{s.contact_person ?? "—"}</p>
                    <p className="font-mono text-muted-foreground">{s.phone ?? ""}</p>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{s.address ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {s.payable_balance_paisa > 0 ? (
                      <Badge variant="warning">
                        {formatPKR(s.payable_balance_paisa, { symbol: sym })}
                      </Badge>
                    ) : (
                      <Badge variant="success">Settled</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {s.payable_balance_paisa > 0 && (
                      <Button
                        variant="accent"
                        size="sm"
                        onClick={() => {
                          setPayTarget(s);
                          setPayAmountPkr(paisaToInputString(s.payable_balance_paisa));
                        }}
                      >
                        <CreditCard className="h-3.5 w-3.5" />
                        Pay Supplier
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Supplier / Distributor</DialogTitle>
            <DialogDescription>Keep oil and filter distributor contacts & payables organized.</DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit(onSaveSupplier)} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Supplier Name *</Label>
              <Input {...form.register("name")} placeholder="Castrol Distributor Lahore" />
            </div>
            <div className="space-y-1.5">
              <Label>Contact Person</Label>
              <Input {...form.register("contact_person")} />
            </div>
            <div className="space-y-1.5">
              <Label>Phone</Label>
              <Input {...form.register("phone")} placeholder="+92 321 0000000" />
            </div>
            <div className="space-y-1.5">
              <Label>Address</Label>
              <Input {...form.register("address")} placeholder="Badami Bagh / McLeod Road, Lahore" />
            </div>
            <div className="space-y-1.5">
              <Label>Notes</Label>
              <Input {...form.register("notes")} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={saving}>
                Save Supplier
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!payTarget} onOpenChange={(o) => !o && setPayTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Supplier Payment</DialogTitle>
            <DialogDescription>
              {payTarget?.name} — Payable:{" "}
              <strong>
                {payTarget ? formatPKR(payTarget.payable_balance_paisa, { symbol: sym }) : ""}
              </strong>
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handlePaySupplier} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Amount Paid ({sym}) *</Label>
              <Input
                type="number"
                step="0.01"
                value={payAmountPkr}
                onChange={(e) => setPayAmountPkr(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Reference / Notes</Label>
              <Input value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Bank transfer ref..." />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={saving}>
                Confirm Payment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

