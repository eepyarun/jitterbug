"use client";
import { API_BASE_URL, USE_MOCK } from "@/lib/api";
import { useStore } from "@/lib/store";
import { cx } from "./ui";

export function ModeBanner() {
  const target = useStore((s) => s.target);
  const health = useStore((s) => s.health);
  let mode: "mock" | "simulated" | "qnx" | "unreachable" | "down" | "loading";
  if (USE_MOCK) mode = "mock";
  else if (target.status === "error" || health.status === "error") mode = "down";
  else if (!target.data) mode = "loading";
  else if (!target.data.connected) mode = "unreachable";
  else if (target.data.kind === "simulated" || health.data?.mode === "simulated") mode = "simulated";
  else mode = "qnx";

  const content = {
    mock: { tag: "MOCK DATA", text: "Offline replay of docs/MOCK_DATA.json, no backend. All numbers are synthetic, not measured on QNX." },
    simulated: { tag: "SIMULATED TARGET", text: "In-process fake probe speaking wire protocol v1. Numbers are synthetic, not measured on QNX." },
    qnx: { tag: `QNX ${target.data?.os_release ?? "8.0"} LIVE TARGET`, text: `Measured by jitterbug-probe on ${target.data?.hostname ?? "target"} (${target.data?.host}:${target.data?.port}), ${target.data?.kind === "qnx-qemu" ? "QEMU" : "hardware"}.` },
    unreachable: { tag: "QNX TARGET UNREACHABLE", text: `${target.data?.error?.message ?? "No probe handshake"} at ${target.data?.host}:${target.data?.port}. Start it with npm run target:up, or unset TARGET_HOST for the simulated target.` },
    down: { tag: "BACKEND UNREACHABLE", text: target.error ?? health.error ?? `No response from ${API_BASE_URL}.` },
    loading: { tag: "CONNECTING", text: `Contacting the collector at ${API_BASE_URL}…` },
  }[mode];

  return (
    <div
      data-testid="mode-banner"
      data-mode={mode}
      className={cx(
        "flex items-center gap-3 border-b border-ink-700 px-6 py-1.5 text-[0.84rem]",
        (mode === "mock" || mode === "simulated") && "bg-warn-soft/50",
        mode === "qnx" && "bg-pass-soft/40",
        (mode === "down" || mode === "unreachable") && "bg-fail-soft/60",
        mode === "loading" && "bg-ink-900",
      )}
    >
      <span aria-hidden className={cx(
          "inline-block h-2.5 w-2.5 shrink-0",
          (mode === "mock" || mode === "simulated") && "border border-warn bg-[repeating-linear-gradient(135deg,#dcae5c_0_1.5px,transparent_1.5px_3.5px)]",
          mode === "qnx" && "rounded-full bg-pass",
          (mode === "down" || mode === "unreachable") && "bg-fail",
          mode === "loading" && "rounded-full border border-fg-dim",
        )} />
      <span className={cx("num text-[0.78rem] font-semibold tracking-[0.08em]",
        (mode === "mock" || mode === "simulated") && "text-warn",
        mode === "qnx" && "text-pass",
        (mode === "down" || mode === "unreachable") && "text-fail",
        mode === "loading" && "text-fg-muted")}>{content.tag}</span>
      <span aria-hidden className="text-ink-500">/</span>
      <span className="text-fg-muted">{content.text}</span>
    </div>
  );
}
