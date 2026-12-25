import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base ('./') so the same build works at a domain root,
// at username.github.io/open-mind-maps/ (GitHub Pages project site),
// and inside the Docker/nginx image — no configuration needed.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    target: 'es2020',
    sourcemap: false,
  },
});
