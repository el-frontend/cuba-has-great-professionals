import { cloudflare } from "@cloudflare/vite-plugin";
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [cloudflare({
    viteEnvironment: { name: "ssr" },
    inspectorPort: false,
    persistState: process.env.ELFRONTEND_E2E_STATE ? { path: process.env.ELFRONTEND_E2E_STATE } : true,
  }), reactRouter()],
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
});
