import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#F5F8F6",
        graphite: "#E7F0EC",
        anthracite: "#D2E0DC",
        ivory: "#06191A",
        champagne: "#0f8c27",
        copper: "#0f4e8c",
        deepsea: "#06191A",
        midnight: "#060A1A"
      },
      boxShadow: {
        gold: "0 18px 58px rgba(6, 25, 26, 0.12), 0 0 36px rgba(4, 79, 18, 0.10)"
      }
    }
  },
  plugins: []
};

export default config;
