"use client";

import React, { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { BookOpen, CreditCard, Edit3, Search, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers/app-provider";
import {
  deleteCustomer,
  fetchCustomerLedger,
  recordCustomerPayment,
  upsertCustomer,
} from "@/lib/repository";
import { formatPKR, paisaToInputString, pkrToPaisa } from "@/lib/money";
import { formatPKTDateTime } from "@/lib/timezone";
import { customerSchema } from "@/lib/validators";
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
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/primitives";
import type { Customer, CustomerLedgerEntry, TenderMethod } from "@/types/database";

export default function CustomersPage() {
  const { customers, settings, refreshData } = useApp();
  const sym = settings.currency_symbol;

  const [query, setQuery] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [payTarget, setPayTarget] = useState<Customer | null>(null);
  const [payAmountPkr, setPayAmountPkr] = useState("");
  const [payMethod, setPayMethod] = useState<TenderMethod>("cash");
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [ledgerTarget, setLedgerTarget] = useState<Customer | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<CustomerLedgerEntry[]>([]);
  const [saving, setSaving] = useState(false);

  const form = useForm({
    resolver: zodResolver(customerSchema),
    defaultValues: { name: "", phone: "", notes: "", credit_limit_pkr: "" as string | number | null },
  });

  const activeCustomers = useMemo(
    () => customers.filter((c) => c.is_active !== false),
    [customers]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return activeCustomers;
    return activeCustomers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone?.toLowerCase().includes(q) ?? false)
    );
  }, [activeCustomers, query]);

  const totalReceivables = activeCustomers.reduce((sum, c) => sum + Math.max(0, c.balance_paisa), 0);

  const openAddCustomer = () => {
    setEditingCustomer(null);
    form.reset({ name: "", phone: "", notes: "", credit_limit_pkr: "" });
    setAddOpen(true);
  };

  const openEditCustomer = (c: Customer) => {
    setEditingCustomer(c);
    form.reset({
      name: c.name,
      phone: c.phone ?? "",
      notes: c.notes ?? "",
      credit_limit_pkr:
        c.credit_limit_paisa !== null ? paisaToInputString(c.credit_limit_paisa) : "",
    });
    setAddOpen(true);
  };

  const onSaveCustomer = async (values: {
    name: string;
    phone?: string;
    notes?: string;
    credit_limit_pkr?: string | number | null;
  }) => {
    setSaving(true);
    try {
      await upsertCustomer({
        id: editingCustomer?.id,
        name: values.name,
        phone: values.phone?.trim() || null,
        notes: values.notes?.trim() || null,
        credit_limit_paisa:
          values.credit_limit_pkr === "" || values.credit_limit_pkr == null
            ? null
            : pkrToPaisa(values.credit_limit_pkr),
      });
      await refreshData();
      toast.success(editingCustomer ? "Customer updated." : "Customer added.");
      setAddOpen(false);
      setEditingCustomer(null);
      form.reset();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save customer.");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteCustomer = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      const outcome = await deleteCustomer(deleteTarget.id);
      await refreshData();
      toast.success(
        outcome === "deleted"
          ? `Deleted "${deleteTarget.name}".`
          : `Hidden "${deleteTarget.name}" (past bills kept safely in history).`
      );
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete customer.");
    } finally {
      setSaving(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    const amtPaisa = pkrToPaisa(payAmountPkr);
    if (amtPaisa <= 0) return toast.error("Enter a valid payment amount.");
    setSaving(true);
    try {
      await recordCustomerPayment({
        customer_id: payTarget.id,
        amount_paisa: amtPaisa,
        method: payMethod,
        reference: payRef.trim() || null,
        notes: payNotes.trim() || null,
      });
      await refreshData();
      toast.success("Payment recorded and receivable balance updated.");
      setPayTarget(null);
      setPayAmountPkr("");
      setPayRef("");
      setPayNotes("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Payment failed.");
    } finally {
      setSaving(false);
    }
  };

  const openLedger = async (c: Customer) => {
    setLedgerTarget(c);
    try {
      const rows = await fetchCustomerLedger(c.id);
      setLedgerEntries(rows);
    } catch {
      toast.error("Failed to load customer ledger.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-brand-navy">
            Customers (Udhar)
          </h1>
          <p className="text-sm text-muted-foreground">
            Total outstanding receivables:{" "}
            <strong className="text-brand-navy tabular-nums">
              {formatPKR(totalReceivables, { symbol: sym })}
            </strong>
          </p>
        </div>
        <Button variant="accent" onClick={openAddCustomer}>
          <UserPlus className="h-4 w-4" />
          Add Customer
        </Button>
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search customer name or phone..."
              className="pl-9"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead className="text-right">Credit Limit</TableHead>
                <TableHead className="text-right">Outstanding Balance</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <p className="font-semibold text-brand-navy">{c.name}</p>
                    {c.notes && <p className="text-xs text-muted-foreground">{c.notes}</p>}
                  </TableCell>
                  <TableCell className="text-xs font-mono">{c.phone ?? "—"}</TableCell>
                  <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                    {c.credit_limit_paisa !== null
                      ? formatPKR(c.credit_limit_paisa, { symbol: sym })
                      : "No limit"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {c.balance_paisa > 0 ? (
                      <Badge variant="warning" className="text-xs font-bold">
                        {formatPKR(c.balance_paisa, { symbol: sym })}
                      </Badge>
                    ) : (
                      <Badge variant="success">Settled</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="outline" size="sm" onClick={() => openLedger(c)}>
                        <BookOpen className="h-3.5 w-3.5" />
                        Ledger
                      </Button>
                      {c.balance_paisa > 0 && (
                        <Button
                          variant="accent"
                          size="sm"
                          onClick={() => {
                            setPayTarget(c);
                            setPayAmountPkr(paisaToInputString(c.balance_paisa));
                          }}
                        >
                          <CreditCard className="h-3.5 w-3.5" />
                          Receive Payment
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Edit customer"
                        onClick={() => openEditCustomer(c)}
                      >
                        <Edit3 className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Delete customer"
                        onClick={() => setDeleteTarget(c)}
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

      {/* Add / Edit Customer Dialog */}
      <Dialog
        open={addOpen}
        onOpenChange={(open) => {
          setAddOpen(open);
          if (!open) setEditingCustomer(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingCustomer ? "Edit Customer" : "Add Customer Account"}</DialogTitle>
            <DialogDescription>Track workshop accounts, credit sales, and payments.</DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit(onSaveCustomer)} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Customer / Workshop Name *</Label>
              <Input {...form.register("name")} placeholder="Malik Autos Workshop" />
            </div>
            <div className="space-y-1.5">
              <Label>Phone Number</Label>
              <Input {...form.register("phone")} placeholder="+92 300 1234567" />
            </div>
            <div className="space-y-1.5">
              <Label>Credit Limit ({sym}, optional)</Label>
              <Input type="number" {...form.register("credit_limit_pkr")} placeholder="Leave blank for none" />
            </div>
            <div className="space-y-1.5">
              <Label>Notes</Label>
              <Input {...form.register("notes")} placeholder="Fleet account, vehicle details..." />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={saving}>
                {saving ? "Saving..." : editingCustomer ? "Save Changes" : "Save Customer"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Customer Confirmation Dialog */}
      <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete Customer?</DialogTitle>
            <DialogDescription>
              {deleteTarget && deleteTarget.balance_paisa > 0 ? (
                <>
                  <strong>{deleteTarget.name}</strong> still owes{" "}
                  <strong>{formatPKR(deleteTarget.balance_paisa, { symbol: sym })}</strong>. Receive payment first before deleting.
                </>
              ) : (
                <>
                  Remove <strong>{deleteTarget?.name}</strong> from your customer list? If they have past bills, they will be safely hidden so your sales records stay accurate.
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
              disabled={saving || (deleteTarget?.balance_paisa ?? 0) > 0}
              onClick={handleConfirmDeleteCustomer}
            >
              {saving ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Receive Payment Dialog */}
      <Dialog open={!!payTarget} onOpenChange={(o) => !o && setPayTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Receive Payment — {payTarget?.name}</DialogTitle>
            <DialogDescription>
              Current balance due:{" "}
              <strong>{payTarget ? formatPKR(payTarget.balance_paisa, { symbol: sym }) : ""}</strong>
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRecordPayment} className="space-y-4">
            <div className="space-y-1.5">
              <Label>Amount Received ({sym}) *</Label>
              <Input
                type="number"
                step="0.01"
                value={payAmountPkr}
                onChange={(e) => setPayAmountPkr(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Payment Method</Label>
              <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value as TenderMethod)}>
                <option value="cash">Cash</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="jazzcash">JazzCash</option>
                <option value="easypaisa">EasyPaisa</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Reference (Optional)</Label>
              <Input value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="Slip / Tx ID" />
            </div>
            <div className="space-y-1.5">
              <Label>Notes</Label>
              <Input value={payNotes} onChange={(e) => setPayNotes(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPayTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={saving}>
                Record Payment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Immutable Ledger Dialog */}
      <Dialog open={!!ledgerTarget} onOpenChange={(o) => !o && setLedgerTarget(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Receivable Ledger — {ledgerTarget?.name}</DialogTitle>
            <DialogDescription>
              Immutable audit trail of credit sales, payments, and refund reversals.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-96 overflow-y-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date (PKT)</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">Balance After</TableHead>
                  <TableHead>Notes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ledgerEntries.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                      No ledger entries yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  ledgerEntries.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="text-xs whitespace-nowrap">
                        {formatPKTDateTime(l.created_at)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="capitalize text-[10px]">
                          {l.entry_type.replace(/_/g, " ")}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        <span className={l.amount_paisa > 0 ? "text-amber-700" : "text-emerald-700"}>
                          {l.amount_paisa > 0 ? "+" : ""}
                          {formatPKR(l.amount_paisa, { symbol: sym })}
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {formatPKR(l.balance_after_paisa, { symbol: sym })}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{l.notes ?? "—"}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

