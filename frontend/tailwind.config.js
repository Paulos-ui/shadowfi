/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./pages/**/*.{js,ts,jsx,tsx}", "./components/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#F4F6FA",
        card: "#FFFFFF",
        subtle: "#F0F2F7",
        border: "#E3E8EF",
        "border-mid": "#CDD3DE",
        t1: "#0D1117",
        t2: "#556070",
        t3: "#94A0B0",
        accent: "#2563EB",
        "accent-lt": "#EFF4FF",
        "accent-dk": "#1D4ED8",
        ok: "#059669",
        warn: "#D97706",
        danger: "#DC2626",
      },
      fontFamily: {
        display: ["Syne", "sans-serif"],
        mono: ["IBM Plex Mono", "monospace"],
        sans: ["Inter", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
