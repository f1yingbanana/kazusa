/**
 * The fonts a screenshot's picture carries. The picture is an image, which can
 * load nothing of its own, so every font it draws with travels inside it. Left
 * to itself the screenshot library packs in every face the page declares: for
 * the app's font that is 126 slices of the alphabet (most of them Japanese) in
 * each of four weights, 504 files and over 6MB. Drawn before all that has
 * unpacked, the picture falls back to a system font, which is wider, so words
 * spill out of their bubbles. Here only the faces the picture's text can use go
 * in: the families its text is set in, and of those the slices its characters
 * fall into, a handful for a chat in English.
 */

/** A `unicode-range` descriptor as inclusive code point pairs. */
export function parseUnicodeRange(value: string): [number, number][] {
  const ranges: [number, number][] = [];
  for (const part of value.split(",")) {
    const range = part.trim().replace(/^u\+/i, "");
    if (!range) continue;
    const [from, to] = range.includes("?")
      ? [range.replace(/\?/g, "0"), range.replace(/\?/g, "f")]
      : range.split("-");
    const start = Number.parseInt(from, 16);
    const end = to === undefined ? start : Number.parseInt(to, 16);
    if (Number.isFinite(start) && Number.isFinite(end))
      ranges.push([start, end]);
  }
  return ranges;
}

/** Whether a face with this `unicode-range` draws any of these characters. */
export function coversAny(range: string, codePoints: ReadonlySet<number>) {
  if (!range.trim()) return true;
  const ranges = parseUnicodeRange(range);
  for (const point of codePoints)
    if (ranges.some(([start, end]) => point >= start && point <= end))
      return true;
  return false;
}

/** The family names in a `font-family` value, unquoted. */
export function familyNames(value: string): string[] {
  return value
    .split(",")
    .map((name) => name.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

function fontFaces(): CSSFontFaceRule[] {
  const faces: CSSFontFaceRule[] = [];
  const walk = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSFontFaceRule) faces.push(rule);
      else if ("cssRules" in rule) walk((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      walk(sheet.cssRules);
    } catch {
      // Another site's sheet keeps its rules to itself: nothing of ours.
    }
  }
  return faces;
}

/** As long as the screenshot library gives each of its own fetches. */
const FETCH_MS = 30_000;

async function dataUrl(url: string): Promise<string> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_MS),
  });
  // An error page isn't a font: the face is left out instead.
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () =>
      reject(reader.error ?? new Error(`Couldn't read ${url}`));
    reader.readAsDataURL(blob);
  });
}

const URL_RE = /url\((["']?)([^"')]+)\1\)/g;

/**
 * The `@font-face` rules for what `node` shows, each file inside as a data URL:
 * the screenshot library's `font.cssText`.
 */
export async function fontCss(node: HTMLElement): Promise<string> {
  const families = new Set<string>();
  for (const element of [node, ...node.querySelectorAll("*")])
    for (const name of familyNames(getComputedStyle(element).fontFamily))
      families.add(name);
  const codePoints = new Set<number>();
  for (const char of node.textContent ?? "")
    codePoints.add(char.codePointAt(0) ?? 0);

  const rules = fontFaces().filter(
    (face) =>
      familyNames(face.style.getPropertyValue("font-family")).some((name) =>
        families.has(name),
      ) &&
      face.style.getPropertyValue("src").includes("url(") &&
      coversAny(face.style.getPropertyValue("unicode-range"), codePoints),
  );
  const inlined = await Promise.all(
    rules.map(async (face) => {
      const base = face.parentStyleSheet?.href ?? document.baseURI;
      let css = face.cssText;
      try {
        for (const [whole, , url] of css.matchAll(URL_RE)) {
          const data = await dataUrl(new URL(url, base).href);
          css = css.replace(whole, `url("${data}")`);
        }
        return css;
      } catch {
        // A file that won't load leaves its characters to the next font in
        // line, which beats no picture at all.
        return "";
      }
    }),
  );
  // Never empty: the library reads "" as none given and embeds every face.
  return inlined.filter(Boolean).join("\n") || "/* no faces */";
}
