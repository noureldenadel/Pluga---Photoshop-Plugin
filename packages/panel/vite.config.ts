import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function validateUxpCss(css: string): void {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  let depth = 0;
  let quote: string | null = null;
  let line = 1;

  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === '\n') {
      line++;
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth < 0) {
        throw new Error(`UXP CSS syntax error in src/styles/index.css:${line} — unexpected '}'`);
      }
    } else if (ch === ';' && depth === 0) {
      throw new Error(
        `UXP CSS syntax error in src/styles/index.css:${line} — declaration outside rule block`
      );
    }
  }

  if (depth !== 0) {
    throw new Error(`UXP CSS syntax error in src/styles/index.css — unclosed '{'`);
  }
}

function uxpHtmlTransformer(): Plugin {
  return {
    name: 'uxp-html-transformer',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler(html: string): string {
        // Strip HTML stylesheet link pre-bundle so Vite IIFE build does not emit document.head.appendChild(style)
        return html.replace(/<link[^>]+href="[^"]*index\.css"[^>]*>/gi, '');
      },
    },
    closeBundle() {
      const distHtmlPath = path.resolve(__dirname, 'dist/index.html');

      if (fs.existsSync(distHtmlPath)) {
        let htmlContent = fs.readFileSync(distHtmlPath, 'utf8');

        // Remove external stylesheet link emitted by Vite before inlining single UXP stylesheet
        htmlContent = htmlContent.replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '');

        const distCssPath = path.resolve(__dirname, 'dist/assets/index.css');
        if (fs.existsSync(distCssPath)) {
          fs.rmSync(distCssPath, { force: true });
        }

        const srcCssPath = path.resolve(__dirname, 'src/styles/index.css');
        if (fs.existsSync(srcCssPath)) {
          const cssContent = fs.readFileSync(srcCssPath, 'utf8');
          validateUxpCss(cssContent);
          htmlContent = htmlContent.replace(
            '</head>',
            `<style id="pluga-spectrum-styles">\n${cssContent}\n</style>\n</head>`
          );
        }

        let scriptSrc = './assets/index.js';
        const scriptMatch = htmlContent.match(/<script[^>]+src="([^"]+)"[^>]*><\/script>/i);
        if (scriptMatch) {
          scriptSrc = scriptMatch[1];
          htmlContent = htmlContent.replace(/<script[^>]+src="[^"]+"[^>]*><\/script>/gi, '');
        }

        if (htmlContent.includes('</body>')) {
          htmlContent = htmlContent.replace('</body>', `<script src="${scriptSrc}"></script>\n</body>`);
        } else {
          htmlContent += `\n<script src="${scriptSrc}"></script>`;
        }

        fs.writeFileSync(distHtmlPath, htmlContent);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), uxpHtmlTransformer()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    modulePreload: false,
    rollupOptions: {
      input: {
        index: path.resolve(__dirname, 'index.html'),
      },
      external: ['photoshop', 'uxp'],
      output: {
        entryFileNames: 'assets/[name].js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name].[ext]',
        format: 'iife',
        name: 'PlugaApp',
        globals: {
          photoshop: '(typeof require !== "undefined" ? require("photoshop") : {})',
          uxp: '(typeof require !== "undefined" ? require("uxp") : {})',
        },
      },
    },
  },
  server: {
    port: 5174,
  },
});
