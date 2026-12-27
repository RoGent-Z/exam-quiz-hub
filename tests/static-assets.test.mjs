import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '..', 'public');

function read(rel) {
  return fs.readFileSync(path.join(publicDir, rel), 'utf8');
}

test('all HTML pages exist and contain only relative local asset references', () => {
  const pages = ['index.html', 'maogai/index.html', 'english/index.html'];
  for (const page of pages) {
    const html = read(page);
    const dir = path.dirname(path.join(publicDir, page));
    assert.ok(!/https?:\/\/(fonts\.googleapis|cdn\.|unpkg\.|cdnjs\.)/i.test(html), `External CDN found in ${page}`);

    const attrRegex = /(?:href|src)="([^"]+)"/g;
    let m;
    while ((m = attrRegex.exec(html)) !== null) {
      const ref = m[1];
      if (/^(https?:|mailto:|data:|#)/i.test(ref)) continue;
      assert.ok(!ref.startsWith('/'), `Root-absolute path "${ref}" in ${page} breaks GitHub Pages subpath`);
      const target = path.resolve(dir, ref.split('?')[0].split('#')[0]);
      assert.ok(fs.existsSync(target), `Missing local asset "${ref}" referenced from ${page}`);
    }
  }
});

test('all browser JS scripts parse without syntax errors', () => {
  const scripts = [
    'shared/quiz-core.js',
    'shared/icons.js',
    'data/maogai.js',
    'data/english.js',
    'maogai/app.js',
    'english/app.js',
  ];
  for (const rel of scripts) {
    const code = read(rel);
    assert.doesNotThrow(() => new vm.Script(code, { filename: rel }), `Syntax error in ${rel}`);
  }
});

test('Maogai and English apps use strictly isolated storage keys', () => {
  const mg = read('maogai/app.js');
  const en = read('english/app.js');
  assert.ok(mg.includes("'maogai'"));
  assert.ok(!mg.includes("'english'"));
  assert.ok(en.includes("'english'"));
  assert.ok(!en.includes("'maogai'"));
});
