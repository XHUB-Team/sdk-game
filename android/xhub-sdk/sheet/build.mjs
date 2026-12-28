// Собирает панель оплаты в один sheet.html: скрипт внутри страницы, в CSP стоит его хеш, сеть странице закрыта.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const out = process.argv[2];
// Логотипы едут строками внутри скрипта: файлов рядом со страницей и сети у неё нет.
const dir = new URL('banks/', import.meta.url);
const banks = JSON.parse(readFileSync(new URL('banks.json', dir), 'utf8')).map((bank) => {
  const file = new URL(`${bank.id}.webp`, dir);
  return { ...bank, logo: existsSync(file) ? `data:image/webp;base64,${readFileSync(file, 'base64')}` : null };
});
const result = await build({
  entryPoints: [fileURLToPath(new URL('host.ts', import.meta.url))],
  bundle: true,
  format: 'iife',
  target: 'chrome87',
  minify: true,
  define: { BANKS: JSON.stringify(banks) },
  write: false,
});
const script = result.outputFiles[0].text.replaceAll('</script', '<\\/script');
const hash = createHash('sha256').update(script).digest('base64');
const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }</style>
</head>
<body><script>${script}</script></body>
</html>
`;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
