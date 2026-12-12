import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
  test: {
    environment: "jsdom",
    environmentOptions: { jsdom: { url: "http://localhost/" } },
    // Node 22+ expose son propre localStorage global (vide sans fichier), qui
    // masque celui de jsdom : on le désactive dans les processus de test.
    poolOptions: { forks: { execArgv: ["--no-experimental-webstorage"] } },
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
