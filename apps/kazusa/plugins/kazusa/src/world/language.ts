import { readWorldPackage } from "./package.ts";

const LANGUAGES = new Intl.DisplayNames(["en"], { type: "language" });

/**
 * The language the world's characters speak (`kazusa.language`), as its English
 * name: "Simplified Chinese" for `zh-Hans`. Undefined when the world picks
 * none.
 */
export function spokenByCharacters(
  dir: string = process.cwd(),
): string | undefined {
  const code = readWorldPackage(dir)?.kazusa.language;
  if (!code) return undefined;
  try {
    return LANGUAGES.of(code) ?? code;
  } catch {
    // Not a code: a creator wrote the language's name.
    return code;
  }
}
