import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* SEO: /sitemap.xml 与 /robots.txt 直接可用 */
  async rewrites() {
    return [
      { source: "/sitemap.xml", destination: "/api/public/sitemap" },
    ];
  },
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // 21-A finding #19: lucide-re/recharts/react-day-picker 具名导出多文件导入,
  // 该实验性标志启用 per-import tree-shake, 减小 client bundle 体积
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "recharts",
      "react-day-picker",
    ],
  },
};

export default nextConfig;
