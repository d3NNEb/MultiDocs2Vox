const { cleanNarrationText } = require("./text-cleanup");

function cleanUnicode(text) {
  return Array.from(String(text ?? ""))
    .filter(char => { const code = char.codePointAt(0); return code < 0xD800 || code > 0xDFFF; })
    .join("");
}

function splitText(text, maxChars = 1400, maxSentences = 30) {
  // Preserve source line boundaries as timed pauses. A single newline is a
  // short list/line pause; a blank line is a longer paragraph pause.
  const normalized = cleanNarrationText(cleanUnicode(text));
  const lines = normalized.split('\n');
  const chunks = [];
  let current = '';
  let sentenceCount = 0;
  const hasFollowingContent = new Array(lines.length).fill(false);
  let foundFollowingContent = false;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    hasFollowingContent[i] = foundFollowingContent;
    if (lines[i].trim()) foundFollowingContent = true;
  }

  const flush = (pauseAfter = 0) => {
    if (!current.trim()) return;
    chunks.push({ text: current.trim(), pauseAfter });
    current = '';
    sentenceCount = 0;
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex].trim();
    if (!line) continue;
    const firstChunkOnLine = chunks.length;

    const sentences = line.match(/[^.!?。！？]+[.!?。！？]+["'”’)]*|[^.!?。！？]+$/gu) || [line];
    for (const sentenceRaw of sentences) {
      const sentence = sentenceRaw.trim();
      if (!sentence) continue;
      if (sentence.length > maxChars) {
        flush();
        for (let i = 0; i < sentence.length; i += maxChars) {
          const piece = sentence.slice(i, i + maxChars).trim();
          if (piece) chunks.push({ text: piece, pauseAfter: 0 });
        }
        continue;
      }
      if (current && (current.length + sentence.length + 1 > maxChars || sentenceCount >= maxSentences)) {
        flush();
      }
      current += (current ? ' ' : '') + sentence;
      sentenceCount += 1;
    }

    if (hasFollowingContent[lineIndex]) {
      const pause = !lines[lineIndex + 1]?.trim() ? 0.48 : 0.24;
      if (current) flush(pause);
      else if (chunks.length > firstChunkOnLine) chunks[chunks.length - 1].pauseAfter = pause;
    }
  }
  flush();
  return chunks;
}


module.exports = { splitText };
