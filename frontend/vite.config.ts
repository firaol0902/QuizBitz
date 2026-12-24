import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * Content-Security-Policy for the built app. The production bundle has no inline scripts or
 * styles and loads nothing from other origins: the API, auth and Socket.IO are same-origin.
 * So only same-origin code can run, even if markup were ever injected (defence in depth on top
 * of React's escaping and the ESLint ban on dangerouslySetInnerHTML).
 * React `style` props are applied through the CSSOM, which style-src does not restrict.
 */
const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * The dev server needs more: @vitejs/plugin-react injects an inline script for fast refresh and
 * Vite injects CSS as inline <style> elements, and hot reload uses a WebSocket. Everything else
 * matches production, so a production violation still shows up while developing.
 */
const DEV_CSP = PRODUCTION_CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
  .replace("style-src 'self'", "style-src 'self' 'unsafe-inline'")
  .replace("connect-src 'self'", "connect-src 'self' ws://localhost:5173");

/** Sent with every page from the dev and preview servers. Hosting must send the same. */
const securityHeaders = (csp: string) => ({
  'Content-Security-Policy': csp,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
});

/**
 * Also writes the policy into the built index.html, so it applies wherever the static files are
 * hosted. frame-ancestors is left out: browsers ignore it in a meta tag (and warn), so framing
 * protection needs the header (above, or the hosting's equivalent).
 */
const META_CSP = PRODUCTION_CSP.replace("; frame-ancestors 'none'", '');

function contentSecurityPolicyMeta(): Plugin {
  return {
    name: 'quizblitz-csp-meta',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: META_CSP }, injectTo: 'head-prepend' },
    ],
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), contentSecurityPolicyMeta()],
  server: {
    port: 5173,
    strictPort: true,
    headers: securityHeaders(DEV_CSP),
    // Keeps the browser on a single origin, as in production, so cookies are same-origin.
    proxy: {
      '/api': 'http://localhost:4000',
      '/auth': 'http://localhost:4000',
      '/socket.io': { target: 'http://localhost:4000', ws: true },
    },
  },
  // `npm run preview` serves the production build with production headers (and the same proxy).
  preview: {
    port: 4173,
    strictPort: true,
    headers: securityHeaders(PRODUCTION_CSP),
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    restoreMocks: true,
    unstubGlobals: true,
  },
});
