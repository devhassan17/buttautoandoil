import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "butt-auto-and-oil-pos",
    mode: isSupabaseConfigured() ? "supabase" : "demo",
    timestamp: new Date().toISOString(),
  });
}

