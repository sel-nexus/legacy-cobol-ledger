/** Configure independent frontend builds and same-origin development API forwarding. */
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const env = loadEnv(mode, root, '');
  return {
    root,
    plugins: [react()],
    server: {
      port: Number(env.FRONTEND_PORT || 5173),
      strictPort: true,
      proxy: { '/api': { target: env.API_PROXY_TARGET || 'http://localhost:8080', changeOrigin: true } },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/testSetup.ts'],
      include: ['src/**/*.test.tsx'],
      restoreMocks: true,
      coverage: { provider: 'v8', include: ['src/StatusPage.tsx', 'src/api.ts', 'src/auth/**/*.tsx', 'src/auth/authApi.ts'] },
    },
  };
});
