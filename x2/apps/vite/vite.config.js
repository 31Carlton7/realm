import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// X2_VITE_HOSTS is only set by the host check's second pass; unset means Vite's defaults.
const hosts = process.env.X2_VITE_HOSTS ? JSON.parse(process.env.X2_VITE_HOSTS) : undefined;
export default defineConfig({ plugins: [react()], ...(hosts ? { server: { allowedHosts: hosts } } : {}) });
