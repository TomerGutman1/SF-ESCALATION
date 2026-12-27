import type { NextConfig } from "next";

// A static site: the browser talks to Supabase directly, and the database decides what a person may see and do.
const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  basePath: process.env.NEXT_PUBLIC_BASE_PATH ?? "",
};

export default config;
