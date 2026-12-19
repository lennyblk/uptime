import { defineConfig } from "vitest/config";

export default defineConfig({
  // relative paths: the site works at a domain root and under /uptime/ on GitHub Pages
  base: "./",
  test: { environment: "node" },
});
