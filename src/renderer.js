let currentBook = null;
let voices = [];
let isGenerating = false;
let generationStartedAt = 0;
let elapsedTimer = null;
let lastProgress = {};
let activeEngineStep = "uv";
let setupPercentValue = 0;
let previewUrl = null;
let previewRequestActive = false;
let previewSequence = 0;
function setEngineLocked(locked) {
  $("bookPanel").inert = locked;
  $("createPanel").inert = locked;
  $("speed").disabled = locked;
  if (locked) $("voiceSelect").disabled = true;
}
function resetSetupProgress() {
  activeEngineStep = "uv";
  setupPercentValue = 0;
  $("setupProgress").classList.remove("hidden", "setup-ready", "indeterminate");
  $("engineReady").classList.add("hidden");
  $("setupTitle").textContent = "Preparing your local voice engine";
  $("engineProgress").textContent = "Starting first-time setup…";
  $("setupPercent").textContent = "0%";
  $("setupBar").style.width = "0%";
  $("setupProgress").querySelector("[role=progressbar]").setAttribute("aria-valuenow", "0");
}
function updateSetupProgress(progress) {
  if (progress.step && progress.step !== "ready") activeEngineStep = progress.step;
  if (Number.isFinite(progress.overallPercent)) setupPercentValue = Math.max(0, Math.min(100, Number(progress.overallPercent)));
  const percent = setupPercentValue;
  $("setupPercent").textContent = `${percent}%`;
  $("setupBar").style.width = `${percent}%`;
  $("setupProgress").querySelector("[role=progressbar]").setAttribute("aria-valuenow", String(percent));
  $("setupProgress").classList.toggle("indeterminate", Boolean(progress.indeterminate));
  const setupMessages = {
    uv: "Preparing application components…",
    python: "Setting up the local runtime…",
    venv: "Configuring the local environment…",
    deps: "Installing speech components…",
    model: "Downloading speech resources…",
    voices: "Preparing voice resources…",
    load: "Initializing local engine…"
  };
  let message = setupMessages[progress.step] || "Preparing local engine…";
  if (progress.received && progress.total) {
    message += ` · ${(progress.received / 1048576).toFixed(1)} / ${(progress.total / 1048576).toFixed(1)} MB`;
  }
  $("engineProgress").textContent = message;
  if (progress.step === "ready") {
    $("setupProgress").classList.add("hidden");
    $("engineReady").classList.remove("hidden");
  }
  if (progress.stepStatus === "failed") {
    $("setupProgress").classList.remove("hidden");
    $("retryEngineBtn").classList.remove("hidden");
  }
}
const $ = id => document.getElementById(id);
const VOICE_PREVIEW_TEXT = "The morning light spilled across the quiet room, bringing with it the promise of a new day.";
const settings = () => ({ voice: $("voiceSelect").value, speed: Number($("speed").value) });
function setMessage(id, text, type = "") {
  const el = $(id); el.textContent = text; el.className = `message ${type}`;
}
function updateGenerateState() {
  const selected = [...document.querySelectorAll(".chapter-check:checked")].length;
  $("generateBtn").disabled = !currentBook || !selected || !$("outputDir").value || !$("voiceSelect").value || $("voiceSelect").disabled || isGenerating;
  $("previewBtn").disabled = !$("voiceSelect").value || $("voiceSelect").disabled || isGenerating || previewRequestActive;
}
function renderChapters() {
  $("chapterList").innerHTML = "";
  currentBook.chapters.forEach(ch => {
    const label = document.createElement("label");
    label.className = "chapter-item";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox"; checkbox.className = "chapter-check"; checkbox.checked = true; checkbox.dataset.id = ch.id;
    checkbox.addEventListener("change", updateGenerateState);
    const span = document.createElement("span"); span.textContent = ch.title;
    label.append(checkbox, span); $("chapterList").append(label);
  });
  $("chapterArea").classList.remove("hidden");
  updateGenerateState();
}
$("chooseBookBtn").addEventListener("click", async () => {
  try {
    setMessage("resultMessage", "Reading document…");
    const book = await window.appApi.selectDocument();
    if (!book) return;
    currentBook = book;
    $("bookInfo").className = "book-info loaded";
    $("bookInfo").innerHTML = "";
    const title = document.createElement("div"); title.className = "book-title"; title.textContent = book.title;
    const meta = document.createElement("div"); meta.className = "book-meta";
    meta.textContent = `${book.author} · ${book.chapters.length} sections · ${book.totalCharacters.toLocaleString()} characters · ${book.fileName}`;
    $("bookInfo").append(title, meta);
    renderChapters();
    setMessage("resultMessage", "Document imported. Select the sections you want to narrate.", "success");
  } catch (e) { setMessage("resultMessage", e.message, "error"); }
});
async function initializeEngine() {
  setEngineLocked(true);
  $("voiceSelect").disabled = true;
  $("connectionStatus").classList.remove("connected");
  $("connectionStatus").lastChild.textContent = " Preparing local engine";
  $("retryEngineBtn").classList.add("hidden");
  resetSetupProgress();
  try {
    const needsSetup = await window.appApi.isInitialSetupRequired();
    $("firstLaunchHint").classList.toggle("hidden", !needsSetup);
    const result = await window.appApi.testTts();
    voices = result.voices;
    $("voiceSelect").innerHTML = "";
    voices.forEach(v => {
      const option = document.createElement("option");
      option.value = v.id;
      option.textContent = `${v.name}${v.language ? ` (${v.language})` : ""}`;
      $("voiceSelect").append(option);
    });
    if (!voices.length) throw new Error("The local engine initialized, but no voices were available.");
    $("voiceSelect").disabled = false;
    $("speed").disabled = false;
    $("previewBtn").disabled = false;
    setEngineLocked(false);
    $("connectionStatus").classList.add("connected");
    $("connectionStatus").lastChild.textContent = " Local engine ready";
    updateSetupProgress({ step: "ready", stepStatus: "complete", overallPercent: 100, message: `${result.engine} · ${result.provider.join(", ")}` });
    $("retryEngineBtn").classList.add("hidden");

  } catch (e) {
    updateSetupProgress({ step: activeEngineStep, stepStatus: "failed", overallPercent: Number($("setupPercent").textContent.replace("%", "")), message: e.message });
    $("connectionStatus").classList.remove("connected");
    $("connectionStatus").lastChild.textContent = " Engine setup required";
    $("retryEngineBtn").classList.remove("hidden");
    $("engineProgress").textContent = e.message;
  } finally { updateGenerateState(); }
}
$("chooseOutputBtn").addEventListener("click", async () => {
  const folder = await window.appApi.chooseOutput();
  if (folder) $("outputDir").value = folder;
  updateGenerateState();
});
$("speed").addEventListener("input", () => $("speedValue").textContent = `${Number($("speed").value).toFixed(2)}×`);
$("selectAllBtn").addEventListener("click", () => { document.querySelectorAll(".chapter-check").forEach(x => x.checked = true); updateGenerateState(); });
$("selectNoneBtn").addEventListener("click", () => { document.querySelectorAll(".chapter-check").forEach(x => x.checked = false); updateGenerateState(); });

function formatElapsed(ms) {
  const seconds = Math.max(0, Math.floor((ms || 0) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}` : `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}
window.appApi.onProgress(p => {
  lastProgress = p;
  $("progressWrap").classList.remove("hidden");
  $("progressText").textContent = p.message || "Working…";
  const elapsedMs = Number(p.totalElapsedMs || (generationStartedAt ? Date.now() - generationStartedAt : 0));
  $("progressDetails").textContent = `Elapsed: ${formatElapsed(elapsedMs)}`;
});
$("generateBtn").addEventListener("click", async () => {
  if (isGenerating) return;
  isGenerating = true; updateGenerateState();
  generationStartedAt = Date.now(); lastProgress = { totalAudioSeconds: 0 };
  if (elapsedTimer) clearInterval(elapsedTimer);
  elapsedTimer = setInterval(() => {
    $("progressDetails").textContent = `Elapsed: ${formatElapsed(Date.now() - generationStartedAt)}`;
  }, 1000);
  $("cancelBtn").classList.remove("hidden");
  $("progressWrap").classList.remove("hidden");
  $("progressText").textContent = "Starting audio generation…";
  $("progressDetails").textContent = "Elapsed: 00:00";
  setMessage("resultMessage", "");
  try {
    const selectedChapterIds = [...document.querySelectorAll(".chapter-check:checked")].map(x => x.dataset.id);
    const result = await window.appApi.generateBook({
      book: currentBook,
      selectedChapterIds,
      outputDir: $("outputDir").value,
      settings: settings(),
      outputFormat: $("outputFormat").value
    });
    if (result?.cancelled) {
      setMessage("resultMessage", "Generation cancelled.", "");
      return;
    }
    const output = result.finalPath || result.outputDir;
    setMessage("resultMessage", `Finished. Saved to: ${output}`, "success");
    const open = document.createElement("button"); open.className = "secondary"; open.textContent = "Open output folder";
    open.addEventListener("click", () => window.appApi.openFolder(result.outputDir));
    $("resultMessage").append(" ", open);
  } catch (e) {
    if (e?.message === "Generation cancelled." || /generate-book.*Generation cancelled\.?/i.test(e?.message || "")) {
      setMessage("resultMessage", "Generation cancelled.", "");
    } else {
      setMessage("resultMessage", e.message, "error");
    }
  } finally {
    isGenerating = false; if (elapsedTimer) clearInterval(elapsedTimer); elapsedTimer = null; $("cancelBtn").classList.add("hidden"); $("cancelBtn").disabled = false; updateGenerateState();
  }
});
$("cancelBtn").addEventListener("click", async () => {
  $("cancelBtn").disabled = true;
  await window.appApi.cancelGeneration();
  $("progressText").textContent = "Cancelling…";
  setMessage("resultMessage", "", "");
});
function stopVoicePreview() {
  previewSequence++;
  const audio = $("voicePreviewAudio");
  audio.pause(); audio.currentTime = 0; audio.removeAttribute("src"); audio.load();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  $("stopPreviewBtn").disabled = true;
}
async function playVoicePreview() {
  if (previewRequestActive || !$("voiceSelect").value) return;
  stopVoicePreview();
  previewRequestActive = true;
  const requestSequence = previewSequence;
  $("stopPreviewBtn").disabled = false;
  $("previewBtn").disabled = true;
  $("previewBtn").textContent = "Preparing preview…";
  setMessage("previewMessage", "Preparing voice preview…");
  try {
    const result = await window.appApi.previewVoice({ settings: settings(), text: VOICE_PREVIEW_TEXT });
    if (requestSequence !== previewSequence) return;
    const bytes = Uint8Array.from(atob(result.audio), c => c.charCodeAt(0));
    previewUrl = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
    const audio = $("voicePreviewAudio");
    audio.src = previewUrl;
    await audio.play();
    $("stopPreviewBtn").disabled = false;
    setMessage("previewMessage", result.cached ? "Playing saved preview." : "Playing voice preview.");
  } catch (error) { setMessage("previewMessage", error.message, "error"); }
  finally { previewRequestActive = false; $("stopPreviewBtn").disabled = true; $("previewBtn").disabled = !$("voiceSelect").value || isGenerating; $("previewBtn").textContent = "▶ Preview voice"; }
}
$("previewBtn").addEventListener("click", playVoicePreview);
$("stopPreviewBtn").addEventListener("click", stopVoicePreview);
$("voicePreviewAudio").addEventListener("ended", () => { $("stopPreviewBtn").disabled = true; });
$("voiceSelect").addEventListener("change", () => { stopVoicePreview(); updateGenerateState(); });
$("speed").addEventListener("change", stopVoicePreview);

window.appApi.onEngineProgress(updateSetupProgress);

$("retryEngineBtn").addEventListener("click", () => { $("retryEngineBtn").classList.add("hidden"); initializeEngine();

$("aboutBtn").addEventListener("click", async () => {
  try {
    const version = await window.appApi.getAppVersion();
    $("aboutVersion").textContent = `Version ${version}`;
    $("aboutDialog").showModal();
  } catch (error) {
    $("aboutVersion").textContent = "Version unavailable";
    $("aboutDialog").showModal();
  }
});
$("closeAboutBtn").addEventListener("click", () => $("aboutDialog").close());
$("aboutDialog").addEventListener("click", event => {
  if (event.target === $("aboutDialog")) $("aboutDialog").close();
});
document.querySelectorAll("[data-external-url]").forEach(button => {
  button.addEventListener("click", () => window.appApi.openExternal(button.dataset.externalUrl));
}); });
initializeEngine();
