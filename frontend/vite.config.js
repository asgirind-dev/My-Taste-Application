import process from "node:process";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const api = env.VITE_API_BASE_URL || "http://localhost:5000/api/v1";
  const localApi = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/api(\/v1)?\/?$/.test(api);
  return {
    plugins: [react(), tailwindcss()],
    define: {
      "import.meta.env.ADMIN_PROXY": JSON.stringify(command === "serve" && localApi),
    },
    server: {
      proxy: localApi ? {
        "/api/admin": {
          target: new URL(api).origin,
          changeOrigin: true,
        },
      } : {},
    },
  };
});
