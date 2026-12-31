import { defineConfig, loadEnv, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import handler from "./api/portal.js";
function portal(server: Pick<ViteDevServer, "middlewares" | "config">) {
  Object.assign(
    process.env,
    loadEnv(server.config?.mode ?? "development", process.cwd(), [
      "ADMIN_PASSWORD",
      "ACE_MODAL_",
      "AIMUSICAPI_",
      "STORAGE_",
      "HF_TOKEN",
      "ACE_DAILY_LIMIT",
      "SUPABASE_DB_URL",
      "SUPABASE_DB_CA",
      "YOUTUBE_CHANNEL_ID",
      "YOUTUBE_API_KEY",
    ]),
  );
  server.middlewares.use("/api/portal", handler);
}
export default defineConfig({
  plugins: [
    react(),
    { name: "portal", configureServer: portal, configurePreviewServer: portal },
  ],
  worker: { format: "es" },
});
