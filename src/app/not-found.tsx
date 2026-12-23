import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center p-6 text-center">
      <p className="font-mono text-sm font-bold text-brand-amber-dark">404</p>
      <h1 className="mt-1 text-2xl font-bold text-brand-navy">Page not found</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        The page you requested does not exist.
      </p>
      <Button asChild variant="accent" className="mt-5">
        <Link href="/pos">Return to POS Checkout</Link>
      </Button>
    </div>
  );
}

