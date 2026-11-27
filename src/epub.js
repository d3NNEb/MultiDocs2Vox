const fs = require("node:fs/promises");
const path = require("node:path");
const { unzipSync, strFromU8 } = require("fflate");
const { XMLParser } = require("fast-xml-parser");
const { convert } = require("html-to-text");

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  textNodeName: "#text",
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false
});

function asArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function replaceLoneSurrogates(value) {
  let output = "";
  for (const character of String(value ?? "")) {
    const codePoint = character.codePointAt(0);
    // A valid UTF-16 surrogate pair is exposed by for...of as one code point
    // above U+FFFF. A lone surrogate cannot be encoded as UTF-8 and is removed.
    output += codePoint >= 0xD800 && codePoint <= 0xDFFF ? " " : character;
  }
  return output;
}

function cleanText(html) {
  return replaceLoneSurrogates(convert(html, {
    wordwrap: false,
    selectors: [
      { selector: "script", format: "skip" },
      { selector: "style", format: "skip" },
      { selector: "nav", format: "skip" },
      { selector: "aside", format: "skip" }
    ]
  })).replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n").trim();
}

function resolveZipPath(baseFile, href) {
  const cleanHref = decodeURIComponent(String(href || "").split("#")[0]);
  return path.posix.normalize(path.posix.join(path.posix.dirname(baseFile), cleanHref)).replace(/^\.\//, "");
}

function textFromNode(node) {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node).trim();
  if (typeof node === "object") return String(node["#text"] || "").trim();
  return "";
}

function collectNavPoints(points, output = []) {
  for (const point of asArray(points)) {
    if (!point || typeof point !== "object") continue;
    output.push(point);
    collectNavPoints(point.navPoint, output);
  }
  return output;
}

function getAudiobookEntries(ncx) {
  const navMap = ncx?.ncx?.navMap;
  if (!navMap) return [];
  const entries = [];
  const seen = new Set();

  for (const point of collectNavPoints(navMap.navPoint)) {
    const title = textFromNode(point.navLabel?.text);
    const src = point.content?.["@_src"];
    if (!title || !src) continue;

    const kind = String(point["@_class"] || "").toLowerCase();
    const normalizedTitle = title.toLowerCase();
    const isChapter = kind === "chapter";
    const isUsefulOther = kind === "other" && (
      /^(acknowledg?ments?|introduction|notes|about the author)$/i.test(normalizedTitle) ||
      /^appendix\s+[a-z0-9]+\b/i.test(title)
    );

    // This is a grouping node, not a separate audiobook section.
    if (normalizedTitle === "appendixes" || normalizedTitle === "appendices") continue;
    if (!isChapter && !isUsefulOther) continue;

    const key = decodeURIComponent(src.split("#")[0]).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ title, href: src });
  }
  return entries;
}

async function parseEpub(filePath) {
  const bytes = new Uint8Array(await fs.readFile(filePath));
  const archive = unzipSync(bytes);
  const get = (name) => archive[name] ? strFromU8(archive[name]) : null;

  const containerText = get("META-INF/container.xml");
  if (!containerText) throw new Error("This EPUB is missing META-INF/container.xml.");
  const container = xml.parse(containerText);
  const rootfile = asArray(container.container?.rootfiles?.rootfile)[0];
  const opfPath = rootfile?.["@_full-path"];
  if (!opfPath) throw new Error("Could not locate the EPUB package (OPF) file.");

  const opfText = get(opfPath);
  if (!opfText) throw new Error(`Could not read EPUB package: ${opfPath}`);
  const pkg = xml.parse(opfText).package;
  const metadata = pkg.metadata || {};
  const title = textFromNode(metadata.title) || path.basename(filePath, ".epub");
  const creator = textFromNode(metadata.creator) || "Unknown author";

  const manifest = new Map();
  for (const item of asArray(pkg.manifest?.item)) {
    if (item["@_id"] && item["@_href"]) {
      manifest.set(item["@_id"], {
        href: resolveZipPath(opfPath, item["@_href"]),
        mediaType: item["@_media-type"],
        properties: item["@_properties"] || ""
      });
    }
  }

  const ncxId = pkg.spine?.["@_toc"];
  let navItem = ncxId ? manifest.get(ncxId) : null;
  if (!navItem) navItem = [...manifest.values()].find(item => item.mediaType === "application/x-dtbncx+xml");
  if (!navItem) navItem = [...manifest.values()].find(item => /(^|\s)nav(\s|$)/i.test(item.properties));

  let navEntries = [];
  if (navItem) {
    const navText = get(navItem.href);
    if (navText && /ncx/i.test(navItem.mediaType || navItem.href)) {
      navEntries = getAudiobookEntries(xml.parse(navText));
    }
  }

  // Fallback for EPUBs without usable NCX navigation: only use real headings.
  if (!navEntries.length) {
    for (const ref of asArray(pkg.spine?.itemref)) {
      const item = manifest.get(ref["@_idref"]);
      if (!item || !/xhtml|html/i.test(item.mediaType || "")) continue;
      const html = get(item.href);
      if (!html) continue;
      const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] || html;
      const heading = body.match(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i)?.[1];
      const headingText = heading ? cleanText(heading) : "";
      if (headingText) navEntries.push({ title: headingText, href: item.href });
    }
  }

  const chapters = [];
  const includedFiles = new Set();
  for (const entry of navEntries) {
    const href = resolveZipPath(navItem?.href || opfPath, entry.href);
    const key = href.toLowerCase();
    if (includedFiles.has(key)) continue;
    includedFiles.add(key);
    const html = get(href);
    if (!html) continue;
    const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] || html;
    const text = cleanText(body);
    if (text.length < 30) continue;
    // NCX titles can contain HTML character references (for example, &#x2022;).
    // Decode them once through html-to-text, the same entity-aware parser used
    // for chapter content. Keep the actual bullet rather than displaying the
    // encoded reference or replacing it with punctuation.
    const chapterTitle = cleanText(entry.title);
    chapters.push({
      id: `chapter-${chapters.length + 1}`,
      title: chapterTitle || `Chapter ${chapters.length + 1}`,
      text
    });
  }

  if (!chapters.length) throw new Error("No readable chapters were found in this EPUB.");
  const totalCharacters = chapters.reduce((sum, chapter) => sum + chapter.text.length, 0);
  return { filePath, fileName: path.basename(filePath), title, author: creator, chapters, totalCharacters };
}

module.exports = { parseEpub };
