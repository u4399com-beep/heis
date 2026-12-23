import type { NextConfig } from "next";
// 伪静态 rewrite 表与前台/后台共用同一注册表(src/lib/pseudo-styles.ts 纯模块, 零依赖,
// 可被 next.config 安全导入): 12 种 URL 形态全部内部重写回唯一前台路由 /?view=..,
// 不新增页面路由。rewrite 是服务端内部行为 —— 浏览器地址栏保持伪静态路径, 前台
// parseView 从 pathname 反解视图(ctx.tsx)
import { pseudoRewrites } from "./src/lib/pseudo-styles";

const nextConfig: NextConfig = {
  output: "standalone",
  /* SEO/GEO: /sitemap.xml(书籍+章节索引) + /robots.txt(动态, 含 AI 爬虫 GEO 规则)
     + /llms.txt(生成式引擎内容入口, llmstxt.org 规范); 伪静态: 12 种风格路径 → /?view=..
     注: robots.txt 必须删除 public/robots.txt 静态文件 — afterFiles rewrite 不覆盖静态文件 */
  async rewrites() {
    return [
      { source: "/sitemap.xml", destination: "/api/public/sitemap" },
      { source: "/robots.txt", destination: "/api/public/robots" },
      { source: "/llms.txt", destination: "/api/public/llms" },
      ...pseudoRewrites(),
    ];
  },
  /* config options here */
  // 安全响应头(全站): 防 MIME 嗅探/点击劫持, 收敛引用来源与浏览器权限面 ——
  // 公开站点被 iframe 嵌套展示时SAMEORIGIN 兜底; 不影响站内导航/SEO 抓取
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  // 类型安全门禁: 构建期全量类型检查(此前 ignoreBuildErrors 掩盖了 page.tsx 的
  // JSON-LD 分类对象 bug 与内置规则缺字段), 现在 `bunx tsc --noEmit` 零错误后才放开
  typescript: {
    ignoreBuildErrors: false,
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
