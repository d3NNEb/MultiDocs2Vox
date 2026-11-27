const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { unzipSync } = require("fflate");
const ffmpegPath = require("ffmpeg-static").replace(/app\.asar([\\/])/i, "app.asar.unpacked$1");

const UV_VERSION = "0.13.10";
const UV_URL = `https://releases.astral.sh/github/uv/releases/download/${UV_VERSION}/uv-x86_64-pc-windows-msvc.zip`;
const UV_SHA256 = "297b3881fe1adfb922becc2c1613202abb41dc83ea5ff43d472aa087ca1f8683";
const REQUIREMENTS_SIGNATURE = "kokoro-onnx-0.6.1|onnxruntime-1.31.1|numpy-2|soundfile-0.14";
const MODEL_FILES = [
  { name: "kokoro-v1.0.onnx", size: 325505369, sha256: "beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a", url: "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/kokoro-v1.0.onnx" },
  { name: "voices-v1.0.bin", size: 28214398, sha256: "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d", url: "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/voices-v1.0.bin" }
];

let app;
let progressCallback = () => {};
let runtimePromise;
let worker;
let workerReadyPromise;
let workerReadyResolve;
let workerReadyReject;
let lineReader;
let requestId = 0;
const pending = new Map();
const previewJobs = new Map();

function configure(options = {}) {
  app = options.app;
  progressCallback = options.onProgress || (() => {});
}
function report(message, extra = {}) { progressCallback({ message, ...extra }); }

const SETUP_PROGRESS = {
  uv: { start: 0, weight: 10 },
  python: { start: 10, weight: 18 },
  venv: { start: 28, weight: 10 },
  deps: { start: 38, weight: 14 },
  model: { start: 52, weight: 38 },
  voices: { start: 90, weight: 7 },
  load: { start: 97, weight: 3 }
};
function setupReport(step, message, extra = {}) {
  const range = SETUP_PROGRESS[step];
  const local = Number.isFinite(extra.percent) ? Math.max(0, Math.min(100, extra.percent)) : 0;
  const overallPercent = range ? Math.round(range.start + range.weight * local / 100) : undefined;
  report(message, { step, overallPercent, ...extra });
}
function userData() {
  if (!app) throw new Error("The local speech engine has not been configured by the app.");
  return app.getPath("userData");
}
function runtimePaths() {
  const root = path.join(userData(), "kokoro-runtime");
  return {
    root,
    uv: path.join(root, "uv.exe"),
    pythonDir: path.join(root, "python"),
    venv: path.join(root, "venv"),
    python: path.join(root, "venv", "Scripts", "python.exe"),
    models: path.join(userData(), "models", "kokoro-v1.0")
  };
}
function workerScriptPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "worker", "kokoro_worker.py")
    : path.join(__dirname, "..", "worker", "kokoro_worker.py");
}

async function isInitialSetupRequired() {
  const paths = runtimePaths();
  try {
    await fs.access(paths.uv);
    const saved = JSON.parse(await fs.readFile(path.join(paths.root, "environment.json"), "utf8"));
    if (saved.signature !== REQUIREMENTS_SIGNATURE) return true;
    await fs.access(paths.python);
    for (const file of MODEL_FILES) {
      const filePath = path.join(paths.models, file.name);
      const stat = await fs.stat(filePath);
      if (stat.size !== file.size || await hashFile(filePath) !== file.sha256) return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  const stream = require("node:fs").createReadStream(filePath);
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest("hex");
}

async function downloadFile(url, destination, expectedSha, expectedSize, label, step) {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const part = `${destination}.part`;
  await fs.rm(part, { force: true });
  setupReport(step, `Downloading ${label}…`, { stepStatus: "active", percent: 0, received: 0, total: expectedSize || 0 });
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`Download failed for ${label}: HTTP ${response.status}.`);
  const total = Number(response.headers.get("content-length")) || expectedSize || 0;
  const handle = await fs.open(part, "w");
  const hash = crypto.createHash("sha256");
  let received = 0;
  try {
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk);
      await handle.write(buffer);
      hash.update(buffer);
      received += buffer.length;
      if (total) setupReport(step, `Downloading ${label}…`, { stepStatus: "active", percent: Math.min(99, Math.floor(received / total * 100)), received, total });
    }
  } finally { await handle.close(); }
  const digest = hash.digest("hex");
  if (expectedSize && received !== expectedSize) {
    await fs.rm(part, { force: true });
    throw new Error(`${label} download size mismatch (${received} bytes; expected ${expectedSize}).`);
  }
  if (expectedSha && digest !== expectedSha) {
    await fs.rm(part, { force: true });
    throw new Error(`${label} failed its SHA-256 check. The downloaded file was discarded.`);
  }
  await fs.rm(destination, { force: true });
  await fs.rename(part, destination);
  setupReport(step, `${label} downloaded and verified.`, { stepStatus: "complete", percent: 100, received, total: expectedSize || total });
}

function runProcess(executable, args, options = {}) {
  const { onOutput, ...spawnOptions } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, ...spawnOptions });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", chunk => { stdout += chunk.toString(); });
    child.stderr?.on("data", chunk => {
      const value = chunk.toString(); stderr += value;
      const line = value.trim().split(/\r?\n/).filter(Boolean).at(-1);
      if (line && onOutput) onOutput(line.slice(0, 220));
    });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve({ stdout, stderr }) : reject(new Error(`${path.basename(executable)} failed (${code}): ${stderr.slice(-1800)}`)));
  });
}

async function ensureUv(paths) {
  setupReport("uv", "Checking the private download manager…", { stepStatus: "active", percent: 0 });
  try {
    await fs.access(paths.uv);
    setupReport("uv", "Private download manager already installed.", { stepStatus: "complete", percent: 100 });
    return;
  } catch {}
  const archive = path.join(paths.root, `uv-${UV_VERSION}.zip`);
  await downloadFile(UV_URL, archive, null, null, `uv ${UV_VERSION} runtime`, "uv");
  const bytes = await fs.readFile(archive);
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  if (digest !== UV_SHA256) {
    await fs.rm(archive, { force: true });
    throw new Error("The uv runtime failed its SHA-256 verification. It was discarded.");
  }
  const files = unzipSync(new Uint8Array(bytes));
  // Astral's Windows ZIP currently places uv.exe at the archive root. Older
  // versions of this app only matched entries containing "/uv.exe", which
  // incorrectly rejected the valid root-level entry after checksum success.
  // Accept both root-level and nested layouts, independent of path separators.
  const entry = Object.entries(files).find(([name, data]) =>
    /(^|[\\/])uv\.exe$/i.test(name) && data && data.length > 0
  );
  if (!entry) {
    const executables = Object.keys(files).filter(name => /\.exe$/i.test(name));
    await fs.rm(archive, { force: true });
    throw new Error(`The verified uv archive did not contain uv.exe. Executables found: ${executables.join(", ") || "none"}.`);
  }
  await fs.writeFile(paths.uv, entry[1]);
  await fs.rm(archive, { force: true });
  setupReport("uv", "Private download manager verified and installed.", { stepStatus: "complete", percent: 100 });
}

async function ensurePythonEnvironment(paths) {
  const marker = path.join(paths.root, "environment.json");
  try {
    const saved = JSON.parse(await fs.readFile(marker, "utf8"));
    await fs.access(paths.python);
    if (saved.signature === REQUIREMENTS_SIGNATURE) {
      for (const [step, message] of [
        ["python", "Private Python 3.12 runtime already installed."],
        ["venv", "Isolated Python environment already created."],
        ["deps", "Kokoro speech engine dependencies already installed."]
      ]) setupReport(step, message, { stepStatus: "complete", percent: 100 });
      return;
    }
  } catch {}

  const env = { ...process.env, UV_PYTHON_INSTALL_DIR: paths.pythonDir, UV_CACHE_DIR: path.join(paths.root, "uv-cache"), UV_NO_PROGRESS: "1" };
  setupReport("python", "Installing the private Python 3.12 runtime…", { stepStatus: "active", percent: 0, indeterminate: true });
  await runProcess(paths.uv, ["python", "install", "3.12"], { env });
  setupReport("python", "Private Python 3.12 runtime installed.", { stepStatus: "complete", percent: 100 });

  setupReport("venv", "Creating an isolated Python environment…", { stepStatus: "active", percent: 0, indeterminate: true });
  await fs.rm(paths.venv, { recursive: true, force: true });
  await runProcess(paths.uv, ["venv", "--python", "3.12", "--seed", paths.venv], { env });
  setupReport("venv", "Isolated Python environment created.", { stepStatus: "complete", percent: 100 });

  const requirements = path.join(path.dirname(workerScriptPath()), "requirements.txt");
  setupReport("deps", "Installing Kokoro, ONNX Runtime, and audio dependencies…", { stepStatus: "active", percent: 0, indeterminate: true });
  await runProcess(paths.uv, ["pip", "install", "--python", paths.python, "-r", requirements], { env });
  await fs.writeFile(marker, JSON.stringify({ signature: REQUIREMENTS_SIGNATURE, python: "3.12", engine: "kokoro-onnx 0.6.1", runtime: "onnxruntime 1.31.1" }, null, 2));
  setupReport("deps", "Kokoro speech engine and dependencies installed.", { stepStatus: "complete", percent: 100 });
}

async function ensureModels(paths) {
  await fs.mkdir(paths.models, { recursive: true });
  for (const [index, file] of MODEL_FILES.entries()) {
    const step = index === 0 ? "model" : "voices";
    const destination = path.join(paths.models, file.name);
    let valid = false;
    try {
      const stat = await fs.stat(destination);
      if (stat.size === file.size) valid = (await hashFile(destination)) === file.sha256;
    } catch {}
    if (valid) {
      setupReport(step, `${file.name} already downloaded and verified.`, { stepStatus: "complete", percent: 100, received: file.size, total: file.size });
    } else {
      await downloadFile(file.url, destination, file.sha256, file.size, file.name, step);
    }
  }
  return paths.models;
}

function settlePending(id, error, value) {
  const item = pending.get(id);
  if (!item) return;
  pending.delete(id);
  if (error) item.reject(error); else item.resolve(value);
}

async function startWorker(paths) {
  if (worker && worker.exitCode === null && workerReadyPromise) return workerReadyPromise;
  workerReadyPromise = new Promise((resolve, reject) => { workerReadyResolve = resolve; workerReadyReject = reject; });
  worker = spawn(paths.python, [workerScriptPath(), "--model-dir", paths.models], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  lineReader = createInterface({ input: worker.stdout });
  lineReader.on("line", line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.type === "ready") {
      workerReadyResolve(message);
      setupReport("load", `Kokoro initialized · ${message.voices.length} voices · ${message.provider.join(", ")}`, { stepStatus: "active", percent: 80 });
      return;
    }
    if (message.type === "fatal") {
      workerReadyReject(new Error(`Kokoro could not initialize: ${message.error}`));
      return;
    }
    if (message.id !== undefined) settlePending(message.id, message.ok ? null : new Error(message.error || "Kokoro synthesis failed."), message);
  });
  let stderr = "";
  worker.stderr.on("data", chunk => { stderr += chunk.toString(); });
  worker.on("error", error => workerReadyReject(error));
  worker.on("exit", code => {
    const error = new Error(`The Kokoro worker stopped unexpectedly (${code}). ${stderr.slice(-1200)}`);
    workerReadyReject(error);
    for (const id of pending.keys()) settlePending(id, error);
    worker = null;
    runtimePromise = null;
  });
  const timeout = setTimeout(() => workerReadyReject(new Error("Kokoro took too long to initialize. Check available memory and try again.")), 180000);
  try { return await workerReadyPromise; }
  finally { clearTimeout(timeout); }
}

function toUnicodeScalarText(value) {
  return Array.from(String(value ?? ""))
    .filter(char => { const code = char.codePointAt(0); return code < 0xD800 || code > 0xDFFF; })
    .join("");
}

function workerRequest(payload) {
  if (!worker || worker.exitCode !== null) return Promise.reject(new Error("The local Kokoro worker is not running."));
  const id = ++requestId;
  const safePayload = { ...payload, id };
  if (typeof safePayload.text === "string") safePayload.text = toUnicodeScalarText(safePayload.text);
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.stdin.write(`${JSON.stringify(safePayload)}\n`, error => {
      if (error) settlePending(id, error);
    });
  });
}

async function initialize(onProgress) {
  if (onProgress) progressCallback = onProgress;
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("This build currently supports Windows 11 x64 only.");
  if (!runtimePromise) runtimePromise = (async () => {
    const paths = runtimePaths();
    await fs.mkdir(paths.root, { recursive: true });
    report("Preparing the private speech runtime…", { step: "uv", stepStatus: "active", overallPercent: 0 });
    await ensureUv(paths);
    await ensurePythonEnvironment(paths);
    await ensureModels(paths);
    setupReport("load", "Loading the Kokoro model and voice library into memory…", { stepStatus: "active", percent: 0, indeterminate: true });
    const ready = await startWorker(paths);
    setupReport("load", `Speech engine ready · ${ready.voices.length} voices loaded.`, { stepStatus: "complete", percent: 100 });
    report("Local speech engine is ready.", { step: "ready", stepStatus: "complete", overallPercent: 100, percent: 100 });
    return ready;
  })().catch(error => { runtimePromise = null; throw error; });
  return runtimePromise;
}

async function getVoices(options = {}) {
  const ready = await initialize(options.onProgress);
  return { voices: ready.voices, engine: "Kokoro-82M · TTSNative inference path", provider: ready.provider };
}

async function synthesize(settings, text, outputPath) {
  await initialize();
  const wavPath = path.join(path.dirname(outputPath), `${path.basename(outputPath, path.extname(outputPath))}.wav`);
  try {
    const result = await workerRequest({ command: "synthesize", text, voice: settings.voice, speed: Number(settings.speed || 1), outputPath: wavPath });
    await runProcess(ffmpegPath, ["-y", "-i", wavPath, "-ar", "24000", "-ac", "1", "-codec:a", "libmp3lame", "-q:a", "3", outputPath]);
    const stat = await fs.stat(outputPath);
    return { bytes: stat.size, duration: Number(result.duration || 0) };
  } finally { await fs.rm(wavPath, { force: true }); }
}

async function previewVoice(settings, text) {
  const safeText = toUnicodeScalarText(text).trim();
  if (!safeText) throw new Error("Enter some text to preview.");
  if (safeText.length > 1200) throw new Error("Preview text must be 1,200 characters or fewer.");
  if (!settings?.voice) throw new Error("Choose a voice first.");
  await initialize();
  const key = crypto.createHash("sha256").update(JSON.stringify({ version: 1, voice: settings.voice, speed: Number(settings.speed || 1), text: safeText })).digest("hex");
  const cacheDir = path.join(userData(), "voice-previews");
  const outputPath = path.join(cacheDir, `${key}.mp3`);
  await fs.mkdir(cacheDir, { recursive: true });
  try {
    const stat = await fs.stat(outputPath);
    if (stat.size > 0) return { audio: (await fs.readFile(outputPath)).toString("base64"), cached: true };
  } catch {}
  if (!previewJobs.has(key)) {
    const job = (async () => {
      const tempPath = `${outputPath}.${process.pid}.tmp.mp3`;
      try {
        await synthesize(settings, safeText, tempPath);
        await fs.rename(tempPath, outputPath);
      } finally { await fs.rm(tempPath, { force: true }); }
    })().finally(() => previewJobs.delete(key));
    previewJobs.set(key, job);
  }
  await previewJobs.get(key);
  return { audio: (await fs.readFile(outputPath)).toString("base64"), cached: false };
}

async function shutdown() {
  if (worker && worker.exitCode === null) {
    try { worker.stdin.write('{"command":"shutdown","id":0}\n'); } catch {}
    const child = worker;
    setTimeout(() => { if (child.exitCode === null) child.kill(); }, 1000).unref();
  }
}

module.exports = { configure, getVoices, synthesize, previewVoice, shutdown, isInitialSetupRequired };
