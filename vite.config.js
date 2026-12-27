import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const page = (name) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
  // Relative paths, so the site works at the root of a domain and in a subfolder.
  base: './',
  appType: 'mpa',
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      input: { index: page('index.html'), 404: page('404.html') },
      output: {
        // three.js in a file of its own: editing the site does not make returning visitors download it again.
        codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] },
      },
    },
  },
});
