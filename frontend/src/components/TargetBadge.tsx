"use client";
import { USE_MOCK } from "@/lib/api";
import { useStore } from "@/lib/store";
import { cx, Skeleton } from "./ui";

export function targetBadgeText(t: ReturnType<typeof useStore.getState>["target"]["data"], mock: boolean): { text: string; tone: "pass" | "warn" | "fail" | "mock"; dot: string } {
  if (mock) {
    const spec = t ? ` · ${t.arch ?? "x86_64"} · ${t.cpus ?? "?"} CPUs` : "";
    return { text: `MOCK DATA · simulated QNX 8.0${spec}`, tone: "mock", dot: "replay" };
  }
  if (!t) return { text: "Backend unreachable", tone: "fail", dot: "offline" };
  if (!t.connected) return { text: `QNX target ${t.host}:${t.port}`, tone: "fail", dot: "unreachable" };
  const kind = t.kind === "qnx-qemu" ? "QEMU" : t.kind === "qnx-hw" ? "HW" : "";
  const release = (t.os_release ?? "").replace(/-sim$/, "");
  const base = `QNX ${release} · ${t.arch} · ${t.cpus} CPUs`;
  if (t.kind === "simulated") return { text: `SIMULATED · ${base}`, tone: "warn", dot: "connected" };
  return { text: `${base} · ${kind}`, tone: "pass", dot: "connected" };
}

export function TargetBadge() {
  const target = useStore((s) => s.target);
  const refresh = useStore((s) => s.refreshTarget);
  if (target.status === "loading" && !target.data) return <Skeleton className="h-8 w-72" />;
  const { text, tone, dot } = targetBadgeText(target.data, USE_MOCK);
  const err = target.data?.error?.message ?? target.error;
  return (
    <button
      type="button"
      onClick={() => void refresh()}
      data-testid="target-badge"
      data-connected={USE_MOCK ? "mock" : String(!!target.data?.connected)}
      title={err ? `${err} (click to retry)` : `${target.data?.hostname ?? ""} ${target.data?.host ?? ""}:${target.data?.port ?? ""} · probe ${target.data?.probe_version ?? "?"} · clock res ${target.data?.clock_res_ns ?? "?"} ns (click to refresh)`}
      className={cx(
        "num inline-flex h-8 items-center gap-3 border-l border-ink-600 pl-4 text-[0.8rem] text-fg-muted hover:text-fg",
      )}
    >
      <span className="text-fg">{text}</span>
      <span className="inline-flex items-center gap-1.5">
        <span className={cx("h-2 w-2", tone === "fail" ? "bg-fail" : tone === "pass" ? "rounded-full bg-pass animate-pulseDot" : "border border-warn bg-[repeating-linear-gradient(135deg,#dcae5c_0_1.5px,transparent_1.5px_3.5px)]")} />
        {dot}
      </span>
    </button>
  );
}
