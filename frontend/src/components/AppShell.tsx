"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useStore } from "@/lib/store";
import { MascotLogo } from "./MascotLogo";
import { ModeBanner } from "./ModeBanner";
import { TargetBadge } from "./TargetBadge";
import { cx, Segmented } from "./ui";

const NAV = [
  { href: "/", label: "Dashboard", match: (p: string) => p === "/" },
  { href: "/runs", label: "History", match: (p: string) => p.startsWith("/runs") },
  { href: "/compare", label: "Compare", match: (p: string) => p.startsWith("/compare") },
];

export function AppShell({ children }: { children: ReactNode }) {
  const init = useStore((s) => s.init);
  const units = useStore((s) => s.units);
  const setUnits = useStore((s) => s.setUnits);
  const pathname = usePathname() ?? "/";
  useEffect(() => {
    void init();
  }, [init]);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-ink-600 bg-ink-950">
        <div className="flex h-[3.75rem] items-center gap-6 px-6">
          <Link href="/" className="flex items-center gap-3" data-testid="app-title">
            <MascotLogo />
            <div className="leading-tight">
              <div className="text-[1.25rem] font-semibold tracking-[-0.02em] text-fg">Jitterbug</div>
              <div className="border-l border-ink-600 pl-3 text-[0.8rem] text-fg-dim">Determinism profiler &amp; CI gate for QNX 8.0</div>
            </div>
          </Link>
          <nav className="ml-2 flex h-full items-stretch gap-6">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                data-testid={`nav-${n.label.toLowerCase()}`}
                className={cx(
                  "-mb-px border-b-2 px-1 py-[1.15rem] text-[0.95rem] font-medium transition",
                  n.match(pathname) ? "border-fg text-fg" : "border-transparent text-fg-dim hover:text-fg",
                )}
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-4">
            <div className="flex items-center gap-2 text-[0.8rem] font-medium text-fg-dim">
              Units
              <Segmented testId="units-toggle" value={units} onChange={setUnits} options={[{ value: "auto", label: "auto" }, { value: "us", label: "µs" }]} />
            </div>
            <TargetBadge />
          </div>
        </div>
        <ModeBanner />
      </header>
      <main className="mx-auto w-full max-w-[1920px] flex-1 px-6 pb-10 pt-5">{children}</main>
    </div>
  );
}

