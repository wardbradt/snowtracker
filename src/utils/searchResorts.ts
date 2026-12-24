import { RESORTS } from '../../shared/resorts.ts';
import type { Resort } from '../../shared/types.ts';

/** "Val d'Isère" and "val disere" become the same text, so accents, marks and spaces need not be typed. */
const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();

/** People write both "Mt. Baker" and "Mount Baker". */
const spellings = (name: string) => [name, name.replace(/\bMt\.? /, 'Mount '), name.replace(/\bMount /, 'Mt ')];

const INDEX = RESORTS.map((resort) => ({
  resort,
  keys: [
    ...[resort.name, ...(resort.searchAliases ?? [])].flatMap(spellings),
    resort.id,
    resort.state,
    resort.country,
    resort.regionLabel,
  ].map(plain),
}));

export function searchResorts(query: string): Resort[] {
  const term = plain(query);
  return term ? INDEX.filter(({ keys }) => keys.some((key) => key.includes(term))).map(({ resort }) => resort) : [];
}
