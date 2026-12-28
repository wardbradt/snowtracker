import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { THEME_KEY } from '../src/context/ThemeContext.tsx';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('src/index.css');
const lightBlock = css.slice(css.indexOf(":root[data-theme='light'] {"));
const light = new Map([...lightBlock.slice(0, lightBlock.indexOf('\n}')).matchAll(/(--[\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]]));

const source = ['index.html', ...readdirSync(new URL('../src', import.meta.url), { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.tsx') || file.endsWith('.ts')).map((file) => `src/${file}`)].map(read).join('\n');

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [dark, bright] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (bright + 0.05) / (dark + 0.05);
}
const color = (name: string) => light.get(`--color-${name}`) ?? assert.fail(`${name} has no color for light mode in src/index.css`);

test('every text color can be read in light mode', () => {
  const names = new Set([...source.matchAll(/\btext-([a-z]+-\d{2,3}|white)\b/g)].map((m) => m[1]));
  // On filled buttons. See the next test.
  for (const name of ['slate-950', 'slate-900']) names.delete(name);
  assert.ok(names.size > 20, 'the classes are found');
  for (const name of names) {
    for (const surface of ['page', 'slate-900', 'slate-950']) {
      const ratio = contrast(color(name), color(surface));
      assert.ok(ratio >= 4.5, `text-${name} on ${surface} is ${ratio.toFixed(2)}:1`);
    }
  }
});

test('filled buttons keep readable text in light mode', () => {
  const fills = [...source.matchAll(/\bbg-([a-z]+-\d{2,3})(?:\/(\d+))? text-slate-950\b/g)];
  assert.ok(['sky-500', 'amber-500'].every((name) => fills.some((m) => m[1] === name)), 'the classes are found');
  for (const [, name, opacity = '100'] of fills) {
    // White shines through a translucent one.
    const seen = '#' + [1, 3, 5].map((i) => {
      const v = parseInt(color(name).slice(i, i + 2), 16);
      return Math.round(255 + (v - 255) * (Number(opacity) / 100)).toString(16).padStart(2, '0');
    }).join('');
    const ratio = contrast(color('slate-950'), seen);
    assert.ok(ratio >= 4.5, `text on bg-${name}/${opacity} is ${ratio.toFixed(2)}:1`);
  }
});

test('light mode has a value for each of its own variables', () => {
  const dark = css.slice(0, css.indexOf(":root[data-theme='light'] {"));
  for (const [, name] of dark.matchAll(/(--[\w-]+): /g)) assert.ok(light.has(name), `${name} is missing in light mode`);
});

test('the page looks for the saved theme before the first paint', () => {
  const page = read('index.html');
  const script = page.indexOf(`localStorage.getItem('${THEME_KEY}')`);
  assert.ok(script > 0 && script < page.indexOf('<body'));
});
