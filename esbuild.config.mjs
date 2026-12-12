import esbuild from 'esbuild';
import {readFileSync} from 'node:fs';
const options = {
  entryPoints: ['src/main.ts'], bundle: true, outfile: 'main.js', format: 'cjs',
  target: 'es2018', platform: 'browser', external: ['obsidian', 'node:*'],
  // Community-plugin updates install only main.js, manifest.json and styles.css.
  // Embed the optional font and compact glass maps for offline mobile installs.
  loader: {'.woff2': 'dataurl', '.png': 'dataurl'},
  banner: { js: '/* Nebula Focus code | GPL-3.0-only | Source: src/ | Bundled font: OFL-1.1 */\n/*!\n'+readFileSync('THIRD-PARTY-NOTICES.md','utf8').replaceAll('*/','* /')+'\n*/' },
  logLevel: 'info', minify: false,
};
// Folder installs (development and ZIP) can keep WenKai in a separate file.
// The root bundle remains self-contained for three-file community updates.
const folderOptions = {
  ...options, outfile: 'dist/folder/main.js', assetNames: '[name]',
  loader: {...options.loader, '.woff2': 'file'},
};
for (const build of [options, folderOptions]) {
  if (process.argv.includes('--watch')) {
    const context = await esbuild.context(build);
    await context.watch();
  } else await esbuild.build(build);
}
