import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import viteReact from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // 3000 is the origin the API's CORS configuration allows.
  server: { port: 3000, strictPort: true },
  plugins: [
    // SPA mode: no server rendering. The build prerenders one HTML shell
    // (_shell.html) and everything else is static assets, hostable on S3 + CloudFront.
    tanstackStart({ spa: { enabled: true } }),
    // React's plugin must come after Start's.
    viteReact(),
  ],
});
