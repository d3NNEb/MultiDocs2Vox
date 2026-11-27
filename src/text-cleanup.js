/**
 * Conservative cleanup for text sent to speech synthesis.
 * This runs after document extraction so every supported input format benefits.
 * It removes presentation-only markers while retaining the words and punctuation
 * that carry meaning for narration.
 */
function cleanNarrationText(value) {
  let text = String(value ?? "");

  // Normalize line endings and remove invisible formatting/control characters.
  text = text
    .replace(/\r\n?/g, "\n")
    .replace(/[\uFEFF\u00AD\u200B-\u200D\u2060]/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\u00A0/g, " ");

  // Remove list bullets and decorative dingbats while retaining their source line breaks.
  text = text
    .replace(/^[\t ]*[\u2022\u25E6\u25AA\u25AB\u25CF\u25CB\u25A0\u25A1\u25C6\u25C7\u25B6\u25B8\u25BA\u25B9\u2043\u2219\u204C\u204D][\t ]*/gm, "")
    .replace(/[\u2022\u25E6\u25AA\u25AB\u25CF\u25CB\u25A0\u25A1\u25C6\u25C7\u25B6\u25B8\u25BA\u25B9\u2043\u2219\u204C\u204D][\t ]*/g, "\n");

  // Markdown heading and unordered-list prefixes are formatting, not narration.
  text = text
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^[\t ]*\*[\t ]+/gm, "")
    .replace(/^[\t ]*[-+][\t ]+(?=\S)/gm, "");

  // Remove common paired Markdown emphasis/code delimiters while keeping their text.
  text = text
    .replace(/\*\*\*(.+?)\*\*\*/gs, "$1")
    .replace(/\*\*(.+?)\*\*/gs, "$1")
    .replace(/__(.+?)__/gs, "$1")
    .replace(/\*(\S(?:.*?\S)?)\*/gs, "$1")
    .replace(/_(\S(?:.*?\S)?)_/gs, "$1")
    .replace(/`{1,3}/g, "");

  // A caret is commonly announced as "circumflex" by TTS. Preserve exponent
  // meaning where it is unambiguous; otherwise suppress the presentation mark.
  text = text.replace(/([\p{L}\p{N})])\s*\^\s*([\p{L}\p{N}(])/gu, "$1 to the power of $2");
  text = text.replace(/\^+/g, " ");

  // Expand Unicode vulgar fractions before synthesis. These glyphs are often
  // read literally or mispronounced by TTS engines (for example, "circumflex").
  const fractionWords = {
    "½": "one half", "¼": "one quarter", "¾": "three quarters",
    "⅓": "one third", "⅔": "two thirds", "⅛": "one eighth",
    "⅜": "three eighths", "⅝": "five eighths", "⅞": "seven eighths",
    "⅙": "one sixth", "⅚": "five sixths", "⅕": "one fifth",
    "⅖": "two fifths", "⅗": "three fifths", "⅘": "four fifths"
  };
  for (const [glyph, spoken] of Object.entries(fractionWords)) {
    // Mixed numbers: "2 ½ cups" -> "2 and one half cups".
    const escaped = glyph;
    text = text.replace(new RegExp(`(\\d)\\s*${escaped}`, "g"), `$1 and ${spoken}`);
    text = text.replaceAll(glyph, spoken);
  }

  // Common recipe measurements: expand abbreviations so they are spoken
  // naturally, while leaving unrelated words untouched.
  const measurementUnits = [
    [/\b(tsp|tsps)\.?/gi, "teaspoon"],
    [/\b(tbsp|tbsps)\.?/gi, "tablespoon"],
    [/\b(oz|ozs)\.?/gi, "ounce"],
    [/\b(lbs|lb)\.?/gi, "pound"],
    [/\b(pt|pts)\.?/gi, "pint"],
    [/\b(qt|qts)\.?/gi, "quart"],
    [/\b(gal|gals)\.?/gi, "gallon"]
  ];
  for (const [pattern, singular] of measurementUnits) {
    text = text.replace(pattern, (match, unit, offset, source) => {
      const before = source.slice(0, offset).match(/(\d+(?:\.\d+)?)(?:\s+and\s+(?:one|two|three|five|seven)\s+(?:half|quarter|third|eighth|sixth|fifth))?\s*$/i);
      const amount = before?.[1];
      const plural = unit.toLowerCase().endsWith("s") || (amount && Number(amount) !== 1);
      return plural ? `${singular}s` : singular;
    });
  }

  // A degree sign after a number is a spoken unit, not a word or symbol.
  text = text.replace(/(\d)\s*°(?=\s|$|[.,;:])/g, "$1 degrees");

  // Remove isolated decorative divider rows (e.g. *****, =====, -----, ____).
  text = text.replace(/^[\t ]*(?:[*=_~#-]){3,}[\t ]*$/gm, "");

  // Collapse excess spacing while preserving paragraph boundaries.
  return text
    .replace(/[\t ]+\n/g, "\n")
    .replace(/\n[\t ]+/g, "\n")
    .replace(/[\t ]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

module.exports = { cleanNarrationText };
