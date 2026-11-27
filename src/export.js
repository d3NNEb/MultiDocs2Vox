const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const ffmpegPath = require("ffmpeg-static").replace(/app\.asar([\\/])/i, "app.asar.unpacked$1");
const ffprobePath = require("ffprobe-static").path.replace(/app\.asar([\\/])/i, "app.asar.unpacked$1");
const { splitText } = require("./narration");


async function createSilenceFile(filePath, durationSeconds) {
  await runFfmpeg([
    '-y', '-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono',
    '-t', String(durationSeconds), '-ar', '24000', '-ac', '1',
    '-codec:a', 'libmp3lame', '-q:a', '3', filePath
  ]);
  return filePath;
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true });
    let stderr = "";
    child.stderr.on("data", data => { stderr += data.toString(); });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() :
      reject(new Error(`FFmpeg failed (${code}): ${stderr.slice(-1800)}`)));
  });
}

function ffmetaEscape(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/=/g, "\\=").replace(/;/g, "\\;").replace(/#/g, "\\#").replace(/\n/g, "\\n");
}
async function probeDuration(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffprobePath, [
      "-v", "error", "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1", file
    ], { windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", data => { stdout += data.toString(); });
    child.stderr.on("data", data => { stderr += data.toString(); });
    child.on("error", reject);
    child.on("close", code => {
      if (code !== 0) return reject(new Error(`FFprobe failed (${code}): ${stderr.slice(-1000)}`));
      const duration = Number.parseFloat(stdout.trim());
      if (!Number.isFinite(duration) || duration <= 0) return reject(new Error("Could not determine chapter audio duration."));
      resolve(duration);
    });
  });
}

async function exportBook(payload, context) {
  const { book, selectedChapterIds, outputDir, settings, outputFormat } = payload;
  if (!book || !Array.isArray(book.chapters)) throw new Error("No document is loaded.");
  if (!outputDir) throw new Error("Choose an output folder.");
  if (!settings?.voice) throw new Error("Choose a Kokoro voice first.");
  await fs.mkdir(outputDir, { recursive: true });

  const chapters = book.chapters.filter(ch => selectedChapterIds.includes(ch.id));
  if (!chapters.length) throw new Error("Select at least one section or chapter.");

  const safeTitle = (book.title || "Audio").replace(/[<>:"/\\|?*]/g, "_").slice(0, 100);
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "epub-audio-"));
  const chapterOutputs = [];
  let completedChunks = 0;
  let totalAudioSeconds = 0;
  const generationStartedAt = Date.now();
  const chapterChunks = chapters.map(ch => splitText(ch.text));
  const totalChunks = chapterChunks.reduce((n, chunks) => n + chunks.length, 0);
  const needsShortPause = chapterChunks.some(chunks => chunks.some(chunk => chunk.pauseAfter > 0 && chunk.pauseAfter < 0.4));
  const needsParagraphPause = chapterChunks.some(chunks => chunks.some(chunk => chunk.pauseAfter >= 0.4));
  const shortPausePath = path.join(workDir, 'pause-short.mp3');
  const paragraphPausePath = path.join(workDir, 'pause-paragraph.mp3');

  try {
    if (needsShortPause) await createSilenceFile(shortPausePath, 0.24);
    if (needsParagraphPause) await createSilenceFile(paragraphPausePath, 0.48);
    for (let chapterIndex = 0; chapterIndex < chapters.length; chapterIndex++) {
      if (context.cancelled()) throw new Error("Generation cancelled.");
      const chapter = chapters[chapterIndex];
      const chunks = chapterChunks[chapterIndex];
      const chunkFiles = [];
      context.progress({
        phase: "chapter",
        message: `Generating ${chapter.title}`,
        chapter: chapterIndex + 1,
        chapters: chapters.length,
        completedChunks,
        totalChunks
      });

      for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
        if (context.cancelled()) throw new Error("Generation cancelled.");
        const chunkPath = path.join(workDir, `c${chapterIndex + 1}-p${chunkIndex + 1}.mp3`);
        const chunkStartedAt = Date.now();
        try {
          const result = await context.synthesize(settings, chunks[chunkIndex].text, chunkPath, undefined, context.progress);
          const elapsedMs = Date.now() - chunkStartedAt;
          const audioSeconds = Number(result?.duration || 0);
          totalAudioSeconds += audioSeconds;
          chunkFiles.push(chunkPath);
          completedChunks++;
          const totalElapsedMs = Date.now() - generationStartedAt;
          context.progress({
            phase: "synthesizing",
            message: `${chapter.title}: segment ${chunkIndex + 1} of ${chunks.length}`,
            chapter: chapterIndex + 1,
            chapters: chapters.length,
            completedChunks,
            totalChunks,
            chunkCharacters: chunks[chunkIndex].text.length,
            chunkElapsedMs: elapsedMs,
            totalElapsedMs,
            audioSeconds,
            totalAudioSeconds,
            generationRate: totalAudioSeconds > 0 ? totalAudioSeconds / (totalElapsedMs / 1000) : 0
          });
        } catch (error) {
          // Cancellation is an expected user action, not a synthesis failure.
          if (context.cancelled() || error?.message === "Generation cancelled.") {
            throw new Error("Generation cancelled.");
          }
          const detail = `${chapter.title}, segment ${chunkIndex + 1}/${chunks.length} (${chunks[chunkIndex].text.length.toLocaleString()} characters): ${error.message}`;
          context.progress({ phase: "error", message: `Failed: ${detail}`, completedChunks, totalChunks, totalElapsedMs: Date.now() - generationStartedAt });
          throw new Error(detail);
        }
      }

      if (context.cancelled()) throw new Error("Generation cancelled.");
      const concatList = path.join(workDir, `chapter-${chapterIndex + 1}.txt`);
      const concatEntries = [];
      for (let i = 0; i < chunks.length; i += 1) {
        concatEntries.push(chunkFiles[i]);
        if (chunks[i].pauseAfter > 0 && i < chunks.length - 1) {
          concatEntries.push(chunks[i].pauseAfter >= 0.4 ? paragraphPausePath : shortPausePath);
        }
      }
      await fs.writeFile(concatList, concatEntries.map(f => `file '${f.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
      // Single-MP3 export uses per-chapter files only as temporary concat inputs.
      // Keep those intermediates in workDir so the output folder receives only
      // the final audiobook. M4B retains its chapter MP3s as recoverable files.
      const chapterOutputDir = outputFormat === "single-mp3" ? workDir : outputDir;
      const chapterMp3 = path.join(chapterOutputDir, `${String(chapterIndex + 1).padStart(2, "0")} - ${chapter.title.replace(/[<>:"/\\|?*]/g, "_").slice(0, 80)}.mp3`);
      await runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", concatList, "-c", "copy", chapterMp3]);
      chapterOutputs.push({ title: chapter.title, path: chapterMp3 });
    }

    let finalPath = null;
    if (outputFormat === "m4b") {
      // MP3 chapters are retained as recoverable intermediates. FFmpeg creates a single AAC/M4B.
      const listPath = path.join(workDir, "book-concat.txt");
      await fs.writeFile(listPath, chapterOutputs.map(x => `file '${x.path.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
      const mergedMp3 = path.join(workDir, "merged.mp3");
      await runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", mergedMp3]);
      const metadataPath = path.join(workDir, "chapters.ffmeta");
      let cursorMs = 0;
      const metadataLines = [
        ";FFMETADATA1",
        `title=${ffmetaEscape(book.title || safeTitle)}`,
        `artist=${ffmetaEscape(book.author || "Unknown author")}`
      ];
      for (const chapter of chapterOutputs) {
        const durationMs = Math.max(1, Math.round(await probeDuration(chapter.path) * 1000));
        metadataLines.push(
          "",
          "[CHAPTER]",
          "TIMEBASE=1/1000",
          `START=${cursorMs}`,
          `END=${cursorMs + durationMs}`,
          `title=${ffmetaEscape(chapter.title)}`
        );
        cursorMs += durationMs;
      }
      await fs.writeFile(metadataPath, metadataLines.join("\n"), "utf8");
      finalPath = path.join(outputDir, `${safeTitle}.m4b`);
      await runFfmpeg([
        "-y", "-i", mergedMp3, "-i", metadataPath,
        "-map", "0:a:0", "-map_metadata", "1", "-map_chapters", "1",
        "-vn", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", finalPath
      ]);
    } else if (outputFormat === "single-mp3") {
      const listPath = path.join(workDir, "book-concat.txt");
      await fs.writeFile(listPath, chapterOutputs.map(x => `file '${x.path.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
      finalPath = path.join(outputDir, `${safeTitle}.mp3`);
      await runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", finalPath]);
    }

    context.progress({ phase: "done", message: "Audio generation completed.", completedChunks, totalChunks, totalElapsedMs: Date.now() - generationStartedAt, totalAudioSeconds, generationRate: totalAudioSeconds > 0 ? totalAudioSeconds / ((Date.now() - generationStartedAt) / 1000) : 0 });
    return {
      outputDir,
      // In single-MP3 mode, chapter files are temporary and deleted with workDir.
      chapterFiles: outputFormat === "single-mp3" ? [] : chapterOutputs.map(x => x.path),
      finalPath
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

module.exports = { exportBook };
