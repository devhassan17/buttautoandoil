"use client";

import React, { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CreditCard, Edit3, Plus, Trash2, Truck } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers/app-provider";
import {
  deleteSupplier,
  recordSupplierPayment,
  upsertSupplier,
} from "@/lib/repository";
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
  const { suppliers, settings, refreshData } = useApp();
  const sym = settings.currency_symbol;

  const [addOpen, setAddOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Supplier | null>(null);
  const [payTarget, setPayTarget] = useState<Supplier | null>(null);
  const [payAmountPkr, setPayAmountPkr] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const form = useForm({
    resolver: zodResolver(supplierSchema),
    defaultValues: { name: "", contact_person: "", phone: "", address: "", notes: "" },
  });

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => s.is_active !== false),
    [suppliers]
  );

  const totalPayables = activeSuppliers.reduce((sum, s) => sum + Math.max(0, s.payable_balance_paisa), 0);

  const openAddSupplier = () => {
    setEditingSupplier(null);
    form.reset({ name: "", contact_person: "", phone: "", address: "", notes: "" });
    setAddOpen(true);
  };

  const openEditSupplier = (s: Supplier) => {
    setEditingSupplier(s);
    form.reset({
      name: s.name,
      contact_person: s.contact_person ?? "",
      phone: s.phone ?? "",
      address: s.address ?? "",
      notes: s.notes ?? "",
    });
    setAddOpen(true);
  };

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
        id: editingSupplier?.id,
        name: values.name,
        contact_person: values.contact_person?.trim() || null,
        phone: values.phone?.trim() || null,
        address: values.address?.trim() || null,
        notes: values.notes?.trim() || null,
      });
      await refreshData();
      toast.success(editingSupplier ? "Supplier updated." : "Supplier added.");
      setAddOpen(false);
      setEditingSupplier(null);
      form.reset();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save supplier.");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteSupplier = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      const outcome = await deleteSupplier(deleteTarget.id);
      await refreshData();
      toast.success(
        outcome === "deleted"
          ? `Deleted "${deleteTarget.name}".`
          : `Hidden "${deleteTarget.name}" (past purchase history kept safely).`
      );
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete supplier.");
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
        <Button variant="accent" onClick={openAddSupplier}>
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
              {activeSuppliers.map((s) => (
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
                    <div className="flex justify-end gap-1">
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
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Edit supplier"
                        onClick={() => openEditSupplier(s)}
                      >
                        <Edit3 className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Delete supplier"
                        onClick={() => setDeleteTarget(s)}
                        className="text-slate-500 hover:bg-red-50 hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={addOpen}
        onOpenChange={(open) => {
          setAddOpen(open);
          if (!open) setEditingSupplier(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingSupplier ? "Edit Supplier" : "Add Supplier / Distributor"}</DialogTitle>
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
                {saving ? "Saving..." : editingSupplier ? "Save Changes" : "Save Supplier"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Supplier Confirmation Dialog */}
      <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete Supplier?</DialogTitle>
            <DialogDescription>
              {deleteTarget && deleteTarget.payable_balance_paisa > 0 ? (
                <>
                  You still owe <strong>{deleteTarget.name}</strong>{" "}
                  <strong>{formatPKR(deleteTarget.payable_balance_paisa, { symbol: sym })}</strong>. Record payment first before deleting.
                </>
              ) : (
                <>
                  Remove <strong>{deleteTarget?.name}</strong> from your supplier list? If they have past purchase invoices, they will be safely hidden so your records stay accurate.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={saving || (deleteTarget?.payable_balance_paisa ?? 0) > 0}
              onClick={handleConfirmDeleteSupplier}
            >
              {saving ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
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

