"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Lock, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { loginSchema } from "@/lib/validators";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type LoginValues = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const supabaseReady = isSupabaseConfigured();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (values: LoginValues) => {
    if (!supabaseReady) {
      toast.info("Supabase is not configured — opening in Local Demo Mode.");
      router.push("/pos");
      return;
    }
    setSubmitting(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithPassword({
        email: values.email,
        password: values.password,
      });
      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success("Signed in successfully.");
      router.push("/pos");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Login failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-brand-navy p-4">
      <div className="mb-6 flex flex-col items-center text-center">
        <div className="mb-3 rounded-2xl bg-white p-3 shadow-2xl">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icons/logo.png"
            alt="Butt Auto & Oil"
            className="h-24 w-auto object-contain"
          />
        </div>
        <h1 className="text-xl font-bold tracking-tight text-white">Butt Auto & Oil</h1>
        <p className="text-xs text-slate-400">Barcode POS & Inventory · Lahore, Pakistan</p>
      </div>

      <Card className="w-full max-w-md border-slate-700 bg-white shadow-2xl">
        <CardHeader className="pb-4">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Lock className="h-4 w-4 text-brand-amber-dark" />
            Staff Sign In
          </CardTitle>
          <CardDescription>
            {supabaseReady
              ? "Sign in with your Supabase Auth email and password."
              : "Supabase environment variables are not configured yet. You can explore the full system in Local Demo Mode."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {supabaseReady ? (
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="email">Email Address</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="staff@buttautoandoil.pk"
                  {...register("email")}
                />
                {errors.email && (
                  <p className="text-xs text-destructive">{errors.email.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  {...register("password")}
                />
                {errors.password && (
                  <p className="text-xs text-destructive">{errors.password.message}</p>
                )}
              </div>

              <Button type="submit" variant="accent" size="lg" className="w-full" disabled={submitting}>
                {submitting ? "Signing in..." : "Sign In to POS"}
              </Button>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <div className="flex items-center gap-1.5 font-semibold">
                  <ShieldCheck className="h-4 w-4" />
                  Ready for Production Supabase Setup
                </div>
                <p className="mt-1 leading-relaxed">
                  Add <code className="rounded bg-amber-100 px-1">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
                  <code className="rounded bg-amber-100 px-1">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>{" "}
                  to enable strict multi-user authentication and PostgreSQL Row Level Security.
                </p>
              </div>
              <Button
                type="button"
                variant="accent"
                size="lg"
                className="w-full"
                onClick={() => router.push("/pos")}
              >
                Open POS (Local Demo Mode)
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

