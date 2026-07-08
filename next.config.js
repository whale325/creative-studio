/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  experimental: {
    // 允许编译 app 目录外的共享包 packages/studio-core
    externalDir: true,
    serverActions: {
      bodySizeLimit: '50mb',
    },
    // 这些包不进 webpack server bundle：mongodb 老驱动 + pdf-parse/mammoth(动态加载 worker/原生)
    serverComponentsExternalPackages: ['mongodb', 'pdf-parse', 'mammoth', '@anthropic-ai/sdk'],
  },
};

module.exports = nextConfig;
