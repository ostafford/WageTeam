/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const raw = env.VITE_BASE;
  const base =
    raw !== undefined && raw !== ""
      ? raw.endsWith("/")
        ? raw
        : `${raw}/`
      : mode === "development"
        ? "/"
        : "/WageTeam/";
  return {
    base,
    root: ".",
    build: {
      outDir: "dist",
      emptyOutDir: true,
    },
    test: {
      environment: "node",
      include: ["src/**/*.test.ts"],
    },
  };
});
