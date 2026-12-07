import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// ドット絵エディタ。ゲーム（5173）とは別のポートで開く
export default defineConfig({
  plugins: [react()],
  server: { port: 5174, open: true },
});
