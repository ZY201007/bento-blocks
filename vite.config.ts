import { defineConfig } from 'vite';

// 本地开发默认 5173；发布沙箱会注入 PORT，服务必须监听该端口。
const port = Number(process.env.PORT || 5173);

export default defineConfig({
  base: './',
  server: { host: true, allowedHosts: true, port, strictPort: true },
  preview: { host: true, allowedHosts: true, port, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
