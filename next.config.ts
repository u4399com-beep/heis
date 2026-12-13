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
    // 4GB 沙箱实测: turbopack dev 持久缓存恢复/回写把 next-server RSS 推到 2.6GB+
    // 触发系统级 OOM kill, 进程被杀后缓存库损坏 → 下次启动 "Failed to restore
    // task data" panic。禁用后按需即时编译(无持久层), 内存稳定在 ~1GB 内
    turbopackFileSystemCacheForDev: false,
  },
};

export default nextConfig;
