/** The app's own program (app/serve.py), which runs out of sight in the Python that comes with the app. desktop/src/Server.cs does the same on Windows. */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: pause } = require("node:timers/promises");

// Settings such as the Claude key belong to the address, so it stays the same from one start to the next.
const PORTS = [8765, 8791, 8792, 8793];
/** Where the settings and the songs being read are. The tests use folders of their own. */
const DATA = process.env.QUARTET_THEORY_DATA || path.join(os.homedir(), "Library/Application Support/Quartet Theory");
const FILES = process.env.QUARTET_THEORY_FILES || path.join(process.resourcesPath, "files");
const PYTHON = process.env.QUARTET_THEORY_PYTHON || path.join(FILES, "python/bin/python3.13");
const LOG = path.join(DATA, "desktop-log.txt");

/** Something went wrong that the person can read about. `details` is for whoever helps them. */
class StartProblem extends Error {
  constructor(words, details = "") { super(words); this.details = details; }
}

const isFree = (port) => new Promise((resolve) => {
  const listener = net.createServer().once("error", () => resolve(false));
  listener.listen(port, "127.0.0.1", () => listener.close(() => resolve(true)));
});
const get = (address, options = {}) => fetch(address, { signal: AbortSignal.timeout(5000), ...options }).catch(() => null);

class Server {
  address = null;
  /** The program ended although nobody asked it to. */
  onStopped = () => {};
  #process = null;

  /** Makes sure that no other copy of the app runs. `mayClose` asks the person before one is closed. */
  async prepare(mayClose) {
    if (await isFree(PORTS[0])) return;
    const home = `http://127.0.0.1:${PORTS[0]}/`, about = await (await get(`${home}api/reader`))?.text().catch(() => "");
    if (!about?.includes("barbershop reader")) return;  // another program; start() takes another port
    if (!await mayClose("Another copy of the app is still running. Close it and start this one?", "If you have unsaved work or a PDF being read in it, finish and save that first."))
      throw new StartProblem("Another copy of the app is still open. Finish and close it, then choose Try again.");
    await get(`${home}api/app/stop`, { method: "POST" });
    for (let i = 0; i < 40 && !await isFree(PORTS[0]); i++) await pause(250);
    if (!await isFree(PORTS[0])) throw new StartProblem("The other copy of the app could not be closed. Close its window, then choose Try again. Restarting the computer also helps.");
  }

  async start(tell) {
    let port = null;
    for (const p of PORTS) if (await isFree(p)) { port = p; break; }
    if (!port) throw new StartProblem("The app could not start, because other programs use all the connections it needs. Restarting the computer usually helps.");
    if (!fs.existsSync(PYTHON)) throw new StartProblem("A part of the app is missing. Install the app again.", PYTHON);
    fs.mkdirSync(DATA, { recursive: true });
    const env = { ...process.env, BARBERSHOP_DATA: DATA, PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1" };  // a file more inside the app would break its signature
    for (const other of ["PYTHONHOME", "PYTHONPATH", "PYTHONSTARTUP"]) delete env[other];
    const log = fs.openSync(LOG, "w");
    const running = spawn(PYTHON, ["-X", "utf8", "-u", path.join(FILES, "app/serve.py"), "--pages", path.join(FILES, "app/dist"), "--port", String(port), "--tied"], { cwd: FILES, env, stdio: ["pipe", log, log] });
    fs.closeSync(log);
    let failed = null;
    running.on("error", (error) => { failed = error; });
    running.stdin.on("error", () => {});  // it has ended already
    this.#process = running;
    const address = `http://127.0.0.1:${port}/`, ended = () => failed || running.exitCode !== null || running.signalCode !== null;
    for (let began = Date.now(), told = false; Date.now() - began < 600000 && !ended(); await pause(150)) {
      if (!told && Date.now() - began > 20000) { told = true; tell("Still starting. Your Mac checks the app the first time, which can take a few minutes."); }
      if (!(await get(`${address}api/app`))?.ok) continue;
      running.once("exit", () => { if (this.#process === running) { this.#process = null; this.onStopped(); } });
      this.address = address;
      return;
    }
    await this.stop();
    let said = "";
    try { said = fs.readFileSync(LOG, "utf8").slice(-6000); } catch { /* the message is enough */ }
    throw new StartProblem("The app could not start. Try again. If it keeps happening, copy the text below and send it on.", `${failed ?? ""}${said}`);
  }

  /** Lets the program end by itself, which also ends a PDF that is being read. */
  async stop() {
    const running = this.#process;
    this.#process = this.address = null;
    if (!running?.pid || running.exitCode !== null || running.signalCode !== null) return;
    const gone = new Promise((resolve) => { running.once("exit", resolve); });
    running.stdin.end();
    if (await Promise.race([gone.then(() => true), pause(8000)])) return;
    running.kill("SIGKILL");
    await gone;
  }
}

module.exports = { DATA, Server, StartProblem };
