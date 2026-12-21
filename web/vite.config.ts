import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // the build's version, so a page can tell it is older than the server
  define: { __REMUDA_VERSION__: JSON.stringify(process.env.REMUDA_VERSION ?? "dev") },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:7317",
      "/ws": { target: "ws://127.0.0.1:7317", ws: true },
    },
  },
  build: {
    outDir: "dist",
    // the libraries change far less often than the page: kept in chunks of their own, a release re-sends only the page
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: "xterm", test: /node_modules[\\/]@xterm[\\/]/ },
            { name: "radix", test: /node_modules[\\/](@radix-ui|@floating-ui|radix-ui|aria-hidden|react-remove-scroll)[\\/]/ },
          ],
        },
      },
    },
  },
  // the pure modules have tests beside them; nothing needs a DOM; the stylesheet is read as text by lib/theme.test.ts
  test: { include: ["src/**/*.test.ts"], environment: "node", css: { include: /styles\.css/ } },
});
