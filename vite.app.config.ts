import { defineConfig } from 'vite';

// Frame UI: the Templates application, one self-contained ES module at
// dist/app.js. Attricat imports it into a sandboxed frame with no network,
// so nothing may load at run time: no chunks, no stylesheet files.
export default defineConfig({
  publicDir: false,
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    minify: true,
    modulePreload: false,
    rollupOptions: {
      input: 'client/app/main.tsx',
      // Keep `mount`, the export Attricat calls.
      preserveEntrySignatures: 'strict',
      output: { format: 'es', entryFileNames: 'app.js', inlineDynamicImports: true },
    },
  },
});
