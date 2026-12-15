import type { NextConfig } from "next";

// Cache Components is off: every page of the portal depends on the session, so nothing
// can be prerendered, and a blocking session check gives a real redirect to /login.
const nextConfig: NextConfig = {};

export default nextConfig;
