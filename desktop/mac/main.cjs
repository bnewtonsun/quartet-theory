/** The app's window on a Mac. It shows the same pages as the Windows version and speaks the same few words with them (desktop/src/MainWindow.cs):
 * the page says "starting", "again" and "ready", and hears "starting", "saved" and "open". */
const { app, BrowserWindow, dialog, ipcMain, Menu, screen, session, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { DATA, Server, StartProblem } = require("./server.cjs");

const NAME = "Quartet Theory", PLACE = path.join(DATA, "desktop-window.json"), STARTING = path.join(__dirname, "starting.html");
const KINDS = { ".barbershop": "Quartet Theory project", ".pdf": "PDF", ".mid": "MIDI", ".musicxml": "MusicXML", ".zip": "ZIP file", ".mp3": "MP3" };
const server = new Server();
let window = null, waiting = null, ready = false, busy = false, done = false, stopped = false, asking = 0, probing = false;

app.setName(NAME);
app.setPath("userData", path.join(DATA, "desktop"));
app.commandLine.appendSwitch("use-mock-keychain");  // the pages keep no passwords, so nobody should be asked about their keychain
app.on("open-file", (event, file) => { event.preventDefault(); open(file); });
if (!app.requestSingleInstanceLock()) app.exit(0);
else {
  app.on("second-instance", () => comeForward());
  app.whenReady().then(begin);
}

function ask(message, buttons, more = {}) {
  const what = { type: "warning", message, buttons, defaultId: 0, cancelId: buttons.length - 1, ...more };
  asking++;
  try { return window ? dialog.showMessageBoxSync(window, what) : dialog.showMessageBoxSync(what); } finally { asking--; }
}

/** The same, but the app goes on while the question is open. */
async function askMeanwhile(message, buttons, more = {}) {
  asking++;
  try { return (await dialog.showMessageBox(window, { type: "warning", message, buttons, defaultId: 0, cancelId: buttons.length - 1, ...more })).response; } finally { asking--; }
}

// ---- Starting

function begin() {
  // A Mac runs an app from a place of its own, another one each time, until it is moved. Connect Claude needs a place that stays.
  if (app.isPackaged && !app.isInApplicationsFolder() && ask("Move Quartet Theory to the Applications folder?", ["Move", "Not Now"], { type: "question", detail: "It works best from there. Claude, for example, finds it only in a place that stays the same." }) === 0) {
    try { if (app.moveToApplicationsFolder()) return; } catch (error) { ask("The app could not be moved. Drag it to the Applications folder yourself.", ["OK"], { detail: String(error.message) }); }
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: NAME, submenu: [{ role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" }] },
    { role: "editMenu" },
    { role: "windowMenu" },
  ]));
  window = new BrowserWindow({
    title: NAME, minWidth: 480, minHeight: 400, backgroundColor: "#ffffff", ...bounds(),
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const web = window.webContents;
  window.on("page-title-updated", (event) => event.preventDefault());
  window.on("close", remember);
  window.on("closed", () => { done = true; window = null; app.quit(); });
  window.on("unresponsive", () => void hangs());
  web.on("will-prevent-unload", (event) => {
    if (ask("This song has changes that are not saved. Close without saving them?", ["Close Without Saving", "Cancel"], { defaultId: 1 }) === 0) event.preventDefault();
  });
  web.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });
  web.on("will-navigate", (event) => { if (!isOurs(event.url)) { event.preventDefault(); openOutside(event.url); } });
  web.on("render-process-gone", (_, { reason }) => {
    if (done || reason === "clean-exit") return;
    ask("The app stopped working and has to start again. Changes that were not saved are lost.", ["OK"], { type: "error" });
    window?.destroy();
  });
  session.defaultSession.on("will-download", save);
  server.onStopped = () => {
    if (!done && ready) ask("The part of the app that reads PDFs has stopped. This also happens when another copy of the app takes over.", ["OK"],
      { detail: "The open song still works. Save it, then close this window and start the app again." });
  };
  void web.loadFile(STARTING);
}

/** Electron also says "unresponsive" when closing takes over 5 seconds, for example while a person thinks about a question. So the page is tried first. */
async function hangs() {
  if (asking || probing || !window) return;
  probing = true;
  const web = window.webContents;
  let timer;
  const answers = await Promise.race([web.executeJavaScript("true").catch(() => true), new Promise((resolve) => { timer = setTimeout(resolve, 10000, false); })]);
  clearTimeout(timer);
  probing = false;
  if (answers || asking || !window || web.isDestroyed()) return;
  if (ask("The app does not answer.", ["Wait", "Close"], { detail: "Changes that were not saved are lost when you close it.", cancelId: 0 }) === 1) window?.destroy();
}

function tell(words, details = "", failed = false) { post({ type: "starting", words, details, failed }); }
function post(message, file) { if (window && !done) window.webContents.send("message", message, file); }

async function start() {
  if (busy) return;
  busy = true;
  try {
    tell("Starting…");
    await server.prepare(async (message, detail) => await askMeanwhile(message, ["OK", "Cancel"], { detail }) === 0);
    await server.start(tell);
    if (!done) await window.loadURL(server.address);
  } catch (error) {
    if (error instanceof StartProblem) tell(error.message, error.details, true);
    else tell("The app could not start. Try again. If it keeps happening, copy the text below and send it on.", String(error.stack), true);
  } finally { busy = false; }
}

// ---- What the page asks for

ipcMain.on("message", (event, message) => {
  if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame) return;
  const from = event.senderFrame.url;
  if (["starting", "again"].includes(message?.type) && from.startsWith(pathToFileURL(STARTING).href)) void start();
  else if (message?.type === "ready" && server.address && from.startsWith(server.address)) { ready = true; openWaiting(); }
});

function open(file) { waiting = file; comeForward(); openWaiting(); }

function comeForward() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.focus();
}

function openWaiting() {
  if (!ready || !waiting) return;
  const file = waiting;
  waiting = null;
  try {
    fs.accessSync(file, fs.constants.R_OK);
    opened.push(fs.realpathSync(file));
    post({ type: "open" }, { name: path.basename(file), id: opened.length - 1 });
  } catch (error) { ask(`${path.basename(file)} could not be opened.`, ["OK"], { detail: String(error.message) }); }
}

// The page can read and write only the files that the person opened from a folder, and doesn't learn where they are.
const opened = [];
function openedFile(event, id) {
  if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame || !server.address || !event.senderFrame.url.startsWith(server.address) || !opened[id]) throw new Error("This file is not open.");
  return opened[id];
}
ipcMain.handle("read", (event, id) => fs.promises.readFile(openedFile(event, id)));
ipcMain.handle("write", async (event, id, bytes) => {
  const file = openedFile(event, id), fresh = path.join(path.dirname(file), `.${path.basename(file)}.new`);
  // The song changes only when all is written, so a fault leaves the older one as it was.
  try {
    await fs.promises.writeFile(fresh, bytes, { mode: (await fs.promises.stat(file)).mode });
    await fs.promises.rename(fresh, file);
  } catch (error) { await fs.promises.rm(fresh, { force: true }); throw error; }
});

/** A new file that the page saves goes through the usual window for choosing a folder and a name. */
function save(_, item) {
  const name = item.getFilename(), ending = path.extname(name).toLowerCase();
  item.setSaveDialogOptions({ defaultPath: name, filters: ending ? [{ name: KINDS[ending] ?? "File", extensions: [ending.slice(1)] }] : [] });
  item.once("done", (_event, state) => post({ type: "saved", state: { completed: "done", cancelled: "cancelled" }[state] ?? "failed" }));
}

const isOurs = (address) => address.startsWith(pathToFileURL(STARTING).href) || server.address !== null && address.startsWith(server.address);
function openOutside(address) { if (/^https?:\/\//.test(address)) void shell.openExternal(address); }

// ---- Closing

app.on("window-all-closed", () => app.quit());
app.on("will-quit", (event) => {
  if (stopped) return;
  event.preventDefault();
  done = true;
  void server.stop().finally(() => { stopped = true; app.quit(); });
});

// ---- Where the window was

function remember() {
  try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(PLACE, JSON.stringify(window.getNormalBounds())); } catch { /* it opens at its usual place then */ }
}

function bounds() {
  const usual = screen.getPrimaryDisplay().workArea, width = Math.min(1440, Math.round(usual.width * 0.9)), height = Math.min(960, Math.round(usual.height * 0.9));
  const middle = { width, height, x: usual.x + Math.round((usual.width - width) / 2), y: usual.y + Math.round((usual.height - height) / 2) };
  try {
    const { x, y, width: w, height: h } = JSON.parse(fs.readFileSync(PLACE, "utf8"));
    if (![x, y, w, h].every(Number.isInteger)) return middle;
    // Only where its title can still be reached, because a second screen may be gone.
    const there = screen.getAllDisplays().some(({ workArea: a }) => Math.min(a.x + a.width, x + w) - Math.max(a.x, x) > 100 && y >= a.y - 5 && y < a.y + a.height - 20);
    return there ? { x, y, width: w, height: h } : middle;
  } catch { return middle; }
}
