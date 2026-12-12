import type { Config } from "tailwindcss";

// "Bench record" palette: warm graphite instrument panel, paper-white action, colour reserved for meaning.
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#101110", // page ground
          900: "#141513", // section ground
          850: "#181917", // control ground
          800: "#1e1f1c", // hover / raised
          700: "#2a2b27", // hairline
          600: "#3a3b36", // hairline, strong
          500: "#52534c", // control border
        },
        fg: { DEFAULT: "#eceae3", muted: "#b3b0a6", dim: "#8a877e" },
        accent: { DEFAULT: "#eceae3", soft: "#2a2b27" }, // interaction only: focus, selection, primary action
        pass: { DEFAULT: "#7cc79a", soft: "#16241c" },
        fail: { DEFAULT: "#ee6a62", soft: "#2a1716" },
        warn: { DEFAULT: "#dcae5c", soft: "#2a2214" },
        data: { DEFAULT: "#a9b4bd", soft: "#23272b" }, // neutral measurement series
        trace: { DEFAULT: "#dfe3e6" }, // primary timeline trace
        series: { a: "#c9a27e", b: "#eceae3" }, // compare overlay: A muted warm outline, B solid paper (never red/green: those mean fail/pass)
      },
      fontFamily: {
        sans: ["var(--font-sans)", "IBM Plex Sans", "Segoe UI", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "IBM Plex Mono", "Consolas", "DejaVu Sans Mono", "monospace"],
      },
      borderRadius: { xl: "3px", "2xl": "4px", lg: "3px", md: "2px" },
      boxShadow: {
        panel: "none",
        pop: "0 8px 24px -8px rgba(0,0,0,0.7), 0 0 0 1px #3a3b36",
        glowFail: "none",
        glowPass: "none",
      },
      keyframes: {
        shimmer: { "0%": { backgroundPosition: "-400px 0" }, "100%": { backgroundPosition: "400px 0" } },
        toastIn: { "0%": { transform: "translateY(6px)", opacity: "0" }, "100%": { transform: "translateY(0)", opacity: "1" } },
        pulseDot: { "0%,100%": { opacity: "1" }, "50%": { opacity: "0.35" } },
        pop: { "0%": { transform: "translateY(2px)", opacity: "0" }, "100%": { transform: "translateY(0)", opacity: "1" } },
      },
      animation: {
        shimmer: "shimmer 1.4s linear infinite",
        toastIn: "toastIn 180ms cubic-bezier(0.22, 1, 0.36, 1)",
        pulseDot: "pulseDot 1.2s ease-in-out infinite",
        pop: "pop 200ms cubic-bezier(0.22, 1, 0.36, 1)",
      },
    },
  },
  plugins: [],
};
export default config;
