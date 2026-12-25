import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

mkdirSync('dist', { recursive: true });
mkdirSync('docs', { recursive: true });

// Emit TypeScript declaration files for npm consumers
execSync('tsc -p tsconfig.build.json', {
  stdio: 'inherit',
});

// The bundled tsshogi 2.3.4 declarations use extensionless relative imports.
// Mirror them with NodeNext-compatible paths without changing node_modules.
function declarations(sourceDir, targetDir) {
  mkdirSync(targetDir, { recursive: true });
  for (const item of readdirSync(sourceDir, { withFileTypes: true })) {
    const from = sourceDir + '/' + item.name,
      to = targetDir + '/' + item.name;
    if (item.isDirectory() && sourceDir !== 'dist') declarations(from, to);
    if (!item.name.endsWith('.d.ts')) continue;
    const source = readFileSync(from, 'utf8')
      .replace(/(['"])(\.{1,2}\/[\w/-]+)\1/g, '$1$2.js$1')
      .replace(/(['"])tsshogi\1/g, "'./tsshogi/index.js'");
    writeFileSync(to, source);
  }
}
declarations('dist', 'dist');
declarations('node_modules/tsshogi/dist/cjs', 'dist/tsshogi');

const minifyCssPlugin = {
  name: 'minify-component-styles',
  setup(build) {
    build.onLoad({ filter: /[\\/]element\.ts$/ }, async (args) => {
      const src = readFileSync(args.path, 'utf8');
      const m = /const COMPONENT_STYLES = `([\s\S]*?)`;/.exec(src);
      if (!m) return null;
      const min = (await esbuild.transform(m[1], { loader: 'css', minify: true })).code.trim();
      return {
        contents: src.replace(m[0], `const COMPONENT_STYLES = ${JSON.stringify(min)};`),
        loader: 'ts',
      };
    });
  },
};

// 1. Standalone Web Component & Core SDK for npm / jsDelivr CDN (<shogi-cast>)
const embedBuild = await esbuild.build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/embed.min.js',
  bundle: true,
  minify: true,
  charset: 'utf8',
  plugins: [minifyCssPlugin],
  metafile: true,
  format: 'esm',
  target: ['es2022'],
});

const boardTsshogiPlugin = {
  name: 'worker-tsshogi-slim',
  setup(build) {
    build.onResolve({ filter: /^tsshogi$/ }, () => ({
      path: 'tsshogi-worker-slim',
      namespace: 'worker-tsshogi',
    }));
    build.onLoad({ filter: /.*/, namespace: 'worker-tsshogi' }, () => ({
      resolveDir: process.cwd(),
      contents: [
        'color',
        'direction',
        'piece',
        'square',
        'move',
        'board',
        'hand',
        'position',
        'text',
      ]
        .map((m) => `export * from './node_modules/tsshogi/dist/esm/${m}.mjs';`)
        .join('\n'),
      loader: 'js',
    }));
  },
};

// 2. Full Zero-Backend Studio + Viewer bundle for GitHub Pages / Cloudflare Pages
const worker = await esbuild.build({
  entryPoints: ['src/review-worker.ts'],
  bundle: true,
  minify: true,
  charset: 'utf8',
  plugins: [boardTsshogiPlugin],
  write: false,
  format: 'iife',
  target: ['es2022'],
});
const workerText = worker.outputFiles[0].text;
writeFileSync('docs/review-worker.js', workerText);

const studioBuild = await esbuild.build({
  entryPoints: ['src/studio.ts'],
  outfile: 'docs/studio.min.js',
  bundle: true,
  minify: true,
  charset: 'utf8',
  format: 'iife',
  target: ['es2022'],
  metafile: true,
});
const appBuild = await esbuild.build({
  entryPoints: ['src/app.ts'],
  define: { __REVIEW_WORKER__: '""' },
  outfile: 'docs/app.min.js',
  bundle: true,
  minify: true,
  charset: 'utf8',
  // The studio bundle handles record imports. The player only needs the board and notation.
  plugins: [minifyCssPlugin, boardTsshogiPlugin],
  metafile: true,
  format: 'esm',
  target: ['es2022'],
});

copyFileSync('dist/embed.min.js', 'docs/embed.min.js');
const standaloneWorkerScript = `window.__SC_WORKER__=${JSON.stringify(workerText).replace(/<\/script/gi, '<\\/script')};`;
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const revision = createHash('sha256')
  .update(readFileSync('docs/app.min.js'))
  .update(readFileSync('docs/studio.min.js'))
  .digest('hex')
  .slice(0, 8);
const page = readFileSync('docs/index.html', 'utf8').replace(
  /(<span id="build-version">)[^<]*/,
  '$1v' + version + ' · ' + revision,
);
writeFileSync('docs/index.html', page);
const standalone = page
  .replace(
    '<script defer src="./studio.min.js"></script>',
    () =>
      '<script>' +
      readFileSync('docs/studio.min.js', 'utf8').replace(/<\/script/gi, '<\\/script') +
      '</script>',
  )
  .replace('<link rel="manifest" href="./manifest.webmanifest">', '')
  .replace(
    '<script type="module" src="./app.min.js"></script>',
    () =>
      '<script type="module">' +
      standaloneWorkerScript +
      readFileSync('docs/app.min.js', 'utf8').replace(/<\/script/gi, '<\\/script') +
      '</script>',
  )
  .replace(
    /<a href="\.\/LICENSE.txt">.*?<\/a> ・ <a .*?<\/a>/,
    () =>
      '<details><summary>MIT License ・ tsshogi</summary><pre style="white-space:pre-wrap">' +
      ['LICENSE', 'node_modules/tsshogi/LICENSE']
        .map((path) => readFileSync(path, 'utf8'))
        .join('\n') +
      '</pre></details>',
  );
writeFileSync('shogi-cast.html', standalone);
for (const dir of ['docs', 'dist']) {
  copyFileSync('node_modules/tsshogi/LICENSE', dir + '/tsshogi-LICENSE.txt');
  copyFileSync('LICENSE', dir + '/LICENSE.txt');
}
const hash = createHash('sha256');
for (const name of [
  'index.html',
  'app.min.js',
  'studio.min.js',
  'review-worker.js',
  'manifest.webmanifest',
  'sw.template.js',
]) {
  hash.update(readFileSync(name === 'sw.template.js' ? 'scripts/' + name : 'docs/' + name));
}
writeFileSync(
  'docs/sw.js',
  readFileSync('scripts/sw.template.js', 'utf8').replace(
    '__BUILD__',
    hash.digest('hex').slice(0, 12),
  ),
);

const BUDGET_BYTES = 80 * 1024;
const workerRaw = readFileSync('docs/review-worker.js');
const workerGz = gzipSync(workerRaw);
console.log(
  `docs/review-worker.js: ${(workerRaw.byteLength / 1024).toFixed(1)} KiB raw / ${(workerGz.byteLength / 1024).toFixed(1)} KiB gzipped`,
);
for (const [file, result] of [
  ['dist/embed.min.js', embedBuild],
  ['docs/app.min.js', appBuild],
  ['docs/studio.min.js', studioBuild],
]) {
  const raw = readFileSync(file);
  const gz = gzipSync(raw);
  const rawKb = (raw.byteLength / 1024).toFixed(1);
  const gzKb = (gz.byteLength / 1024).toFixed(1);
  const leftKb = ((BUDGET_BYTES - gz.byteLength) / 1024).toFixed(1);
  console.log(`${file}: ${rawKb} KiB raw / ${gzKb} KiB gzipped (${leftKb} KiB remaining)`);
  if (process.argv.includes('--analyze')) {
    console.log(await esbuild.analyzeMetafile(result.metafile));
  }
  if (gz.byteLength > BUDGET_BYTES) {
    throw new Error(`Size budget exceeded for ${file}: ${gzKb} KiB > 80 KiB limit!`);
  }
}
