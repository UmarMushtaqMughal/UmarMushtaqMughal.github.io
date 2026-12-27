import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const page = (name) => fileURLToPath(new URL(name, import.meta.url));

/** Tells the page what the film's files are called after the build, so that it can ask for them at once. */
const headStart = {
  name: 'head-start',
  transformIndexHtml: {
    order: 'post',
    handler(html, { bundle }) {
      if (!bundle || !html.includes('[/* film */]')) return html;
      const files = Object.values(bundle);
      const code = (name) => files.find((file) => file.type === 'chunk' && file.name === name);
      const data = (name) => files.find((file) => file.type === 'asset' && file.names.includes(name));
      const list = [
        ['code', code('three')],
        ['code', code('film')],
        ['model', data('bust.json')],
        ['image', data('bust.webp')],
        ['image', data('bust-relief.webp')],
      ].map(([kind, file]) => [kind, `./${file.fileName}`]);
      return html.replace('[/* film */]', JSON.stringify(list));
    },
  },
};

export default defineConfig({
  // Relative paths, so the site works at the root of a domain and in a subfolder.
  base: './',
  appType: 'mpa',
  plugins: [headStart],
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
