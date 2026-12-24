const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Template tag for the map popups, which take HTML text. Every inserted value is escaped. */
export function html(parts: TemplateStringsArray, ...values: (string | number)[]): string {
  return parts.reduce(
    (out, part, i) => out + String(values[i - 1]).replace(/[&<>"']/g, (c) => ENTITIES[c]) + part
  );
}

/** The address if it is a web page, otherwise '#'. Keeps `javascript:` links from feeds out of the page. */
export function webLink(url: unknown): string {
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : '#';
}
