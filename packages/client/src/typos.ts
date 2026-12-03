/**
 * Typo tolerance shared by every search: the plugin's keyword searches
 * (`memory/spelling.ts`) and the ⌘K palette. The rules are Meilisearch's
 * defaults: no typos under five letters, one up to eight, two from nine, a swap
 * of neighbours one typo, and a wrong first letter two.
 */

/** Typos a word may have, by length (Meilisearch's defaults: 5 and 9). */
export function typoBudget(word: string): number {
  return word.length >= 9 ? 2 : word.length >= 5 ? 1 : 0;
}

/**
 * Edit distance with adjacent swaps ("kazsua" is one from "kazusa"). Past
 * `limit` it stops counting and answers one more than `limit`.
 */
export function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let before: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(
        previous[j] + 1,
        row[j - 1] + 1,
        previous[j - 1] + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        value = Math.min(value, before[j - 2] + 1);
      row.push(value);
      least = Math.min(least, value);
    }
    if (least > limit) return limit + 1;
    before = previous;
    previous = row;
  }
  return previous[b.length];
}

/**
 * Typos from `word` to `term`, a wrong first letter counting twice: people
 * rarely get it wrong, so "caturday" is not "saturday".
 */
export function typoCost(word: string, term: string, limit: number): number {
  const distance = editDistance(word, term, limit);
  return word[0] === term[0] ? distance : distance + 1;
}
