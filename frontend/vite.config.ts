/** Configure independent frontend builds, development proxy and scoped component tests. */
import { defineConfig, loadEnv } from 'vite';
import { configDefaults } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig(({ mode }) => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const env = loadEnv(mode, root, '');
  return {
    root,
    plugins: [react()],
    server: {
      port: Number(env.FRONTEND_PORT || 5173), strictPort: true,
      proxy: { '/api': { target: env.DEV_API_TARGET || 'http://localhost:8080', changeOrigin: true } },
    },
    test: {
      environment: 'jsdom', setupFiles: ['./src/testSetup.ts'],
      include: ['src/**/*.test.tsx'], exclude: [...configDefaults.exclude, 'e2e/**'],
    },
  };
});
