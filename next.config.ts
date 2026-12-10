import type { NextConfig } from "next";

// Los archivos se suben directo del navegador a Supabase Storage con URL
// firmada (WP-4.1): las Server Actions solo reciben metadatos, así que se
// mantiene el límite de cuerpo por defecto (1 MB).
const nextConfig: NextConfig = {
  poweredByHeader: false,
  distDir: process.env.NEXT_BUILD_DIR,
  serverExternalPackages: ["@sentry/node"],
};

export default nextConfig;
