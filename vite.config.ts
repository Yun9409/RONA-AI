import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies only explicitly whitelisted/referenced src/assets files into dist/
      // so unreferenced large images are never blindly copied into production bundles.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const rootDir = import.meta.dirname;
          const distDir = path.resolve(rootDir, 'dist');
          const srcDir = path.resolve(rootDir, 'src');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (!fs.existsSync(distDir) || !fs.existsSync(srcAssets)) {
            return;
          }
          const referencedRelPaths = new Set<string>();
          const scanSourceForAssetRefs = (dir: string): void => {
            for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
              const full = path.join(dir, entry.name);
              if (entry.isDirectory()) {
                if (full === srcAssets) continue;
                scanSourceForAssetRefs(full);
              } else if (/\.(ts|tsx|js|jsx|css|html)$/.test(entry.name)) {
                const content = fs.readFileSync(full, 'utf8');
                const re = /\/src\/assets\/([A-Za-z0-9._/-]+)/g;
                let m: RegExpExecArray | null;
                while ((m = re.exec(content)) !== null) {
                  const rel = m[1].replace(/^\/+/, '');
                  if (rel && !rel.includes('..')) {
                    referencedRelPaths.add(rel);
                  }
                }
              }
            }
          };
          scanSourceForAssetRefs(srcDir);
          // Exclude oversized legacy sample portraits unless explicitly allowlisted
          const EXCLUDED_UNBUNDLED_ASSETS = new Set<string>([
            'images/char_aria_portrait_1795584847344.jpg',
          ]);
          for (const rel of referencedRelPaths) {
            if (EXCLUDED_UNBUNDLED_ASSETS.has(rel)) continue;
            const srcFile = path.resolve(srcAssets, rel);
            if (!srcFile.startsWith(srcAssets) || !fs.existsSync(srcFile)) continue;
            const dstFile = path.resolve(distAssets, rel);
            fs.mkdirSync(path.dirname(dstFile), {recursive: true});
            fs.copyFileSync(srcFile, dstFile);
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (
              id.includes('/react-dom/') ||
              id.includes('/react/') ||
              id.includes('/scheduler/')
            ) {
              return 'react-vendor';
            }
            if (id.includes('/motion/') || id.includes('/framer-motion/')) {
              return 'motion-vendor';
            }
            if (id.includes('/lucide-react/')) {
              return 'lucide-vendor';
            }
            if (
              id.includes('/marked/') ||
              id.includes('/react-markdown/') ||
              id.includes('/remark-') ||
              id.includes('/rehype-') ||
              id.includes('/mdast-') ||
              id.includes('/hast-') ||
              id.includes('/micromark') ||
              id.includes('/unified/') ||
              id.includes('/dompurify/')
            ) {
              return 'markdown-vendor';
            }
            if (id.includes('/@capacitor/')) {
              return 'capacitor-vendor';
            }
            if (id.includes('/fflate/')) {
              return 'fflate-vendor';
            }
            if (id.includes('/fengari/')) {
              return 'fengari-lua-vendor';
            }
            if (id.includes('/@rona/core-i18n/')) {
              return 'rona-core-i18n';
            }
            if (id.includes('/@rona/core-codecs/')) {
              return 'rona-core-codecs';
            }
            if (id.includes('/@rona/data-tags-kr/')) {
              return 'rona-tags-kr';
            }
            if (id.includes('/@rona/core-image-hub/')) {
              return 'rona-core-image-hub';
            }
            if (id.includes('/@rona/core-ai/')) {
              return 'rona-core-ai';
            }
            if (id.includes('/@rona/core-rag-ltm/')) {
              return 'rona-core-rag-ltm';
            }
            if (id.includes('/@rona/engine-rpgmaker-bridge/')) {
              return 'rona-rpg-bridge';
            }
            if (id.includes('/@google/genai/')) {
              return 'google-genai-vendor';
            }
            if (id.includes('/animejs/')) {
              return 'anime-vendor';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
