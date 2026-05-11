/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./pages/**/*.{js,ts,jsx,tsx}", "./components/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#06060c",
        card: "rgba(14, 14, 24, 0.85)",
        subtle: "rgba(20, 20, 36, 0.7)",
        border: "rgba(255, 255, 255, 0.06)",
        "border-mid": "rgba(255, 255, 255, 0.1)",
        t1: "#e8eaf0",
        t2: "rgba(200, 210, 228, 0.7)",
        t3: "rgba(160, 172, 196, 0.45)",
        accent: "#00e5ff",
        "accent-lt": "rgba(0, 229, 255, 0.08)",
        "accent-dk": "#00b8d4",
        ok: "#10b981",
        warn: "#f59e0b",
        danger: "#ef4444",
        purple: "#a855f7",
      },
      fontFamily: {
        display: ["Space Grotesk", "Syne", "sans-serif"],
        mono: ["IBM Plex Mono", "monospace"],
        sans: ["Inter", "system-ui", "sans-serif"],
      },
      animation: {
        'float': 'float 4s ease-in-out infinite',
        'pulse-glow': 'pulseGlow 3s ease-in-out infinite',
      },
      keyframes: {
        float: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-6px)' },
        },
        pulseGlow: {
          '0%, 100%': { boxShadow: '0 0 20px rgba(0,229,255,0.1)' },
          '50%': { boxShadow: '0 0 40px rgba(0,229,255,0.2)' },
        },
      },
    },
  },
  plugins: [],
};
