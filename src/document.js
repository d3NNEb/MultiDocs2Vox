const fs = require("node:fs/promises");
const path = require("node:path");
const { convert } = require("html-to-text");
const mammoth = require("mammoth");
const WordExtractor = require("word-extractor");
const rtfToHTML = require("@iarna/rtf-to-html");

const SUPPORTED_EXTENSIONS = new Set([".epub", ".txt", ".rtf", ".doc", ".docx", ".pdf"]);

function sanitizeText(value) {
  let output = "";
  for (const character of String(value ?? "")) {
    const codePoint = character.codePointAt(0);
    output += codePoint >= 0xD800 && codePoint <= 0xDFFF ? " " : character;
  }
  return output
    .replace(/\uFEFF/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/[\t ]+\n/g, "\n")
    .replace(/\n[\t ]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[\t ]{2,}/g, " ")
    .trim();
}

function htmlToPlainText(html) {
  return sanitizeText(convert(html, {
    wordwrap: false,
    selectors: [
      { selector: "script", format: "skip" },
      { selector: "style", format: "skip" },
      { selector: "nav", format: "skip" },
      { selector: "aside", format: "skip" }
    ]
  }));
}

function decodeTextFile(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xFF && buffer[1] === 0xFE) {
    return buffer.toString("utf16le", 2);
  }
  if (buffer.length >= 2 && buffer[0] === 0xFE && buffer[1] === 0xFF) {
    const swapped = Buffer.alloc(buffer.length - 2);
    for (let i = 2; i + 1 < buffer.length; i += 2) {
      swapped[i - 2] = buffer[i + 1];
      swapped[i - 1] = buffer[i];
    }
    return swapped.toString("utf16le");
  }
  const bytes = buffer.length >= 3 && buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF
    ? buffer.subarray(3)
    : buffer;
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  // Windows text files are often Windows-1252. Use it only when UTF-8
  // contains replacement characters, which indicates invalid UTF-8 bytes.
  return utf8.includes("\uFFFD") ? new TextDecoder("windows-1252").decode(bytes) : utf8;
}

function extractRtf(buffer) {
  return new Promise((resolve, reject) => {
    rtfToHTML.fromString(buffer.toString("latin1"), (error, html) => {
      if (error) return reject(error);
      resolve(htmlToPlainText(html));
    });
  });
}

async function extractDocx(filePath) {
  const [raw, rendered] = await Promise.all([
    mammoth.extractRawText({ path: filePath }),
    mammoth.convertToHtml({ path: filePath })
  ]);
  const headingCandidates = [];
  const headingPattern = /<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  let match;
  while ((match = headingPattern.exec(rendered.value)) !== null) {
    const heading = htmlToPlainText(match[2]);
    if (heading) headingCandidates.push(heading);
  }
  return { text: sanitizeText(raw.value), headingCandidates };
}

async function extractDoc(filePath) {
  const extractor = new WordExtractor();
  const document = await extractor.extract(filePath);
  return sanitizeText(document.getBody());
}

async function extractPdf(filePath) {
  // pdfjs-dist is ESM; dynamic import keeps this Electron main-process module CommonJS.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const data = new Uint8Array(await fs.readFile(filePath));
  const loadingTask = pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false });
  let pdf;
  try {
    try {
      pdf = await loadingTask.promise;
    } catch (error) {
      if (error?.name === "PasswordException") {
        throw new Error("This PDF is password-protected. Remove its password protection before importing it.");
      }
      throw error;
    }
    const metadata = await pdf.getMetadata().catch(() => null);
    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      let line = "";
      const lines = [];
      for (const item of content.items) {
        if (typeof item.str !== "string" || !item.str) continue;
        line += item.str;
        if (item.hasEOL) {
          if (line.trim()) lines.push(line.trim());
          line = "";
        } else if (!/\s$/.test(item.str)) {
          line += " ";
        }
      }
      if (line.trim()) lines.push(line.trim());
      pages.push(lines.join("\n"));
      page.cleanup();
    }
    return {
      text: sanitizeText(pages.filter(Boolean).join("\n\n")),
      metadata: metadata?.info || null,
      pageCount: pdf.numPages
    };
  } finally {
    if (pdf) await pdf.destroy();
    else await loadingTask.destroy().catch(() => {});
  }
}

function isRecognizedHeading(line) {
  const value = line.trim();
  if (!value || value.length > 110) return false;
  return /^(?:(?:chapter|chap\.?|part|book|section|prologue|epilogue|introduction|preface|foreword|afterword|appendix|acknowledg(?:e)?ments?|conclusion|索引)\b(?:\s+(?:[\divxlcdm]+|[a-z])\b)?(?:\s*[:.\-–—]\s*.*)?|(?:chapter|part)\s+[\divxlcdm]+\b.*)$/i.test(value);
}

function splitIntoSections(text, headingCandidates = [], fallbackTitle = "Document") {
  const lines = sanitizeText(text).split(/\r?\n/);
  const candidateSet = new Set(headingCandidates.map(value => sanitizeText(value).toLocaleLowerCase()).filter(Boolean));
  const headingIndexes = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;
    const normalized = line.toLocaleLowerCase();
    if (isRecognizedHeading(line) || candidateSet.has(normalized)) {
      headingIndexes.push(index);
    }
  }

  // Avoid turning incidental mentions of a heading word into a broken outline.
  if (!headingIndexes.length || (headingIndexes.length === 1 && !candidateSet.has(lines[headingIndexes[0]].trim().toLocaleLowerCase()))) {
    return [{ id: "section-1", title: fallbackTitle, text: sanitizeText(text) }];
  }

  const sections = [];
  const firstHeading = headingIndexes[0];
  const preamble = sanitizeText(lines.slice(0, firstHeading).join("\n"));
  if (preamble.length >= 120) {
    sections.push({ id: "section-1", title: "Introduction", text: preamble });
  }

  for (let i = 0; i < headingIndexes.length; i += 1) {
    const start = headingIndexes[i];
    const end = headingIndexes[i + 1] ?? lines.length;
    const title = lines[start].trim().replace(/\s+/g, " ");
    const sectionText = sanitizeText(lines.slice(start, end).join("\n"));
    if (!sectionText) continue;
    sections.push({ id: `section-${sections.length + 1}`, title, text: sectionText });
  }

  if (!sections.length) return [{ id: "section-1", title: fallbackTitle, text: sanitizeText(text) }];
  return sections.map((section, index) => ({ ...section, id: `section-${index + 1}` }));
}

async function parseDocument(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new Error(`Unsupported file type: ${extension || "unknown"}. Choose EPUB, TXT, RTF, DOC, DOCX, or PDF.`);
  }
  if (extension === ".epub") {
    const { parseEpub } = require("./epub");
    return parseEpub(filePath);
  }

  let text = "";
  let headingCandidates = [];
  let metadata = null;
  if (extension === ".txt") {
    text = sanitizeText(decodeTextFile(await fs.readFile(filePath)));
  } else if (extension === ".rtf") {
    text = await extractRtf(await fs.readFile(filePath));
  } else if (extension === ".docx") {
    const result = await extractDocx(filePath);
    text = result.text;
    headingCandidates = result.headingCandidates;
  } else if (extension === ".doc") {
    text = await extractDoc(filePath);
  } else if (extension === ".pdf") {
    const result = await extractPdf(filePath);
    text = result.text;
    metadata = result.metadata;
  }

  text = sanitizeText(text);
  if (text.length < 20) {
    if (extension === ".pdf") {
      throw new Error("No selectable text was found in this PDF. It may be a scanned document; scanned PDFs need OCR, which is not included yet.");
    }
    throw new Error("No readable text was found in this document. It may be empty, damaged, or use unsupported formatting.");
  }

  const title = sanitizeText(metadata?.Title) || path.basename(filePath, extension);
  const author = sanitizeText(metadata?.Author) || "Unknown author";
  const chapters = splitIntoSections(text, headingCandidates, title);
  const totalCharacters = chapters.reduce((sum, chapter) => sum + chapter.text.length, 0);
  return {
    filePath,
    fileName: path.basename(filePath),
    title,
    author,
    chapters,
    totalCharacters,
    sourceFormat: extension.slice(1).toUpperCase()
  };
}

module.exports = { parseDocument, splitIntoSections, decodeTextFile };
