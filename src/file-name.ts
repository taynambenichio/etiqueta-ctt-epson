const legacyDecoder = new TextDecoder('windows-1252');
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
const legacyBytes = new Map(Array.from({ length: 256 }, (_, byte) => (
  [legacyDecoder.decode(Uint8Array.of(byte)), byte] as const
)));

const corruptionScore = (value: string) => (value.match(/[ÃÂâð�]/gu) ?? []).length;

/** Display-only repair; never rename the file or change its PDF contents. */
export function displayFileName(original: string): string {
  let name = original.normalize('NFC');
  for (let pass = 0; pass < 2 && corruptionScore(name) > 0; pass += 1) {
    const bytes: number[] = [];
    for (const character of name) {
      const codePoint = character.codePointAt(0)!;
      const byte = codePoint <= 255 ? codePoint : legacyBytes.get(character);
      if (byte === undefined) return name;
      bytes.push(byte);
    }
    try {
      const candidate = utf8Decoder.decode(Uint8Array.from(bytes)).normalize('NFC');
      if (/\p{Cc}/u.test(candidate) || corruptionScore(candidate) >= corruptionScore(name)) return name;
      name = candidate;
    } catch {
      // Invalid UTF-8 is not recoverable mojibake; keep the supplied spelling.
      return name;
    }
  }
  return name;
}
