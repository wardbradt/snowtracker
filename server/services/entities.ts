const NAMED: Record<string, string> = {
  nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"',
  ndash: '–', mdash: '—', hellip: '…', bull: '•', deg: '°', prime: '′', Prime: '″', times: '×', plusmn: '±',
  frac14: '¼', frac12: '½', frac34: '¾',
};

/** Turns HTML codes into characters. Codes it does not know stay as they are. */
export function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&') // First, because blog feeds escape their HTML twice.
    .replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi, (code, hex, dec) => {
      const n = hex ? parseInt(hex, 16) : Number(dec);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : code;
    })
    .replace(/&([a-z]+\d*);/gi, (code, name) => NAMED[name] ?? code)
    .replace(/\u00a0/g, ' ');
}
