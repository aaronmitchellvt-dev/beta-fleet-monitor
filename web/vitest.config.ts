import viteReact from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts: tests render components directly, without the
// TanStack Start plugin (routing/codegen isn't needed for unit tests).
// Run through scripts/vitest.mjs (npm test), which works around a Windows path issue.
export default defineConfig({
  plugins: [viteReact()],
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
  },
});
