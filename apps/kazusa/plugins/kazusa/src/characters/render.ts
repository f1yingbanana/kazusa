/**
 * Preserve every authored byte except wikilink syntax. Prefer the actual page
 * name, including for aliased links; an unresolved link keeps its authored
 * label. This renders text only and never retrieves another page's private
 * contents.
 */
export function renderAuthoredPage(
  text: string,
  nameOf: (id: string) => string | undefined,
): string {
  return text.replace(
    /\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/gu,
    (_match: string, reference: string, label?: string) => {
      const target = reference.trim();
      const separator = target.indexOf("#");
      const id = separator === -1 ? target : target.slice(0, separator);
      const anchor = separator === -1 ? "" : target.slice(separator + 1);
      const name = nameOf(id);
      return name
        ? `${name}${anchor ? ` (${anchor})` : ""}`
        : label?.trim() || target;
    },
  );
}
