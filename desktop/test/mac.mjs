/** What a person would do on the screen of a Mac, for window.mjs. `screen` answers like screen.ps1 does on Windows.
 * It moves the mouse and presses buttons through System Events, which the test Macs of GitHub allow. */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const NAME = "Quartet Theory";
export const files = (program) => join(program, "Contents/Resources/files");
export const python = (program) => join(files(program), "python/bin/python3.13");
const wait = (seconds) => spawnSync("sleep", [String(seconds)]);
/** Runs a piece of JavaScript for Automation. `se` is System Events, and `app` the program of the window. */
function script(body, more = {}) {
  const code = `ObjC.import("CoreGraphics"); const more = ${JSON.stringify(more)}, se = Application("System Events"), app = se.processes.byName(${JSON.stringify(NAME)});
    const inside = (place) => { try { return place.entireContents(); } catch { return []; } };
    const of = (e, what) => { try { return e[what](); } catch { return null; } };
    const buttons = (place) => inside(place).filter((e) => of(e, "role") === "AXButton");
    JSON.stringify((() => { ${body} })() ?? {});`;
  return JSON.parse(execFileSync("osascript", ["-l", "JavaScript", "-e", code], { encoding: "utf8", timeout: 90000 }));
}

export const start = (program, file) => spawn("open", ["-a", program, ...(file ? [file] : []), "--args", "--remote-debugging-port=9333"], { stdio: "inherit" });
const there = (pattern) => spawnSync("pgrep", ["-f", pattern]).status === 0;
export const running = (name) => there(/python/.test(name) ? `${NAME}.app/Contents/Resources/files/python` : `${NAME}.app/Contents/MacOS/${NAME}`);
export const kill = () => execFileSync("pkill", ["-9", "-f", `${NAME}.app/Contents/MacOS/${NAME}`]);

// macOS asks before an app looks into Documents and the like. A person says yes.
spawn("osascript", ["-l", "JavaScript", "-e", `const se = Application("System Events");
  while (true) {
    for (const name of ["UserNotificationCenter", "universalAccessAuthWarn"]) try {
      for (const w of se.processes.byName(name).windows()) for (const b of w.buttons()) if (["Allow", "OK"].includes(b.name() ?? b.title())) { console.log("allowed: " + w.staticTexts().map((t) => t.value()).join(" ")); b.click(); }
    } catch {}
    delay(1);
  }`], { stdio: "inherit" }).unref();

const YES = ["Save", "Close Without Saving", "OK", "Replace"], NO = ["Cancel", "Not Now"];
const does = {
  picture({ "-Text": file }) {
    // macOS sometimes answers "could not create image from display" for a moment, whatever the app does.
    for (let left = 4; ; left--) try { execFileSync("screencapture", ["-x", "-t", "jpg", file]); break; } catch (e) { if (!left) throw e; console.log("no picture of the screen, once more"); execFileSync("sleep", ["2"]); }
    execFileSync("sips", ["-Z", "1400", "-s", "formatOptions", "60", file], { stdio: "ignore" });
    return {};
  },
  windows() { return script(`return app.windows().map((w) => ({ kind: of(w, "role"), title: of(w, "name") ?? "", words: inside(w).filter((e) => ["AXStaticText", "AXButton"].includes(of(e, "role"))).slice(0, 60).map((e) => of(e, "value") || of(e, "name")) }));`); },
  front() { return { program: execFileSync("osascript", ["-e", 'tell application "System Events" to get displayed name of first process whose frontmost is true'], { encoding: "utf8" }).trim() }; },
  close() { return script(`for (const b of app.windows[0].buttons()) if (of(b, "subrole") === "AXCloseButton") { b.click(); return {}; } throw new Error("no button to close");`); },
  /** How much of the icon that Finder shows for a file has the dark red of the app's own, from 0 to 1. */
  icon({ "-Text": file }) {
    const red = execFileSync("osascript", ["-l", "JavaScript", "-e", `ObjC.import("AppKit");
      const picture = $.NSBitmapImageRep.imageRepWithData($.NSWorkspace.sharedWorkspace.iconForFile(${JSON.stringify(file)}).TIFFRepresentation), wide = Number(picture.pixelsWide), high = Number(picture.pixelsHigh);
      let red = 0;
      for (let x = 0; x < 48; x++) for (let y = 0; y < 48; y++) {
        const c = picture.colorAtXY(Math.floor((x + .5) * wide / 48), Math.floor((y + .5) * high / 48)).colorUsingColorSpace($.NSColorSpace.sRGBColorSpace);
        const [r, g, b, there] = [c.redComponent, c.greenComponent, c.blueComponent, c.alphaComponent].map(Number);
        if (there > .5 && r > .27 && r < .6 && g < .25 && b < .32) red++;
      }
      red / 48 / 48;`], { encoding: "utf8" });
    return { red: Math.round(Number(red) * 100) / 100 };
  },
  /** As if double-clicked in Finder: the Mac chooses the app. */
  open({ "-Text": file }) { execFileSync("open", [file, "--args", "--remote-debugging-port=9333"]); return {}; },
  /** Presses yes ("1") or no ("2") in the question or the window for saving that is open, after it chose the place in -Text. */
  dialog({ "-Text": target, "-Button": button }) {
    const wanted = button === "1" ? YES : NO;
    if (target && existsSync(target)) return does.pick(target);
    if (target) does.choose(target);
    for (let i = 0; i < 20; i++) {
      const said = script(`for (const w of app.windows()) for (const place of [...w.sheets(), ...(of(w, "subrole") === "AXDialog" || of(w, "subrole") === "AXSystemDialog" ? [w] : [])]) {
          const b = buttons(place).find((e) => more.wanted.includes(of(e, "name") ?? of(e, "title")));
          if (!b) continue;
          const words = inside(place).filter((e) => of(e, "role") === "AXStaticText").map((e) => of(e, "value")).join(" ");
          b.click();
          return { words, pressed: of(b, "name") };
        }
        return { words: null };`, { wanted });
      if (said.words !== null) return said;
      wait(0.5);
    }
    throw new Error(`There is no question to answer with ${wanted.join(" or ")}: ${JSON.stringify(does.windows())}`);
  },
  choose(target) {
    script(`app.frontmost = true; for (let i = 0; i < 40 && !app.windows().some((w) => w.sheets.length); i++) delay(0.25);
      delay(0.5);
      se.keystroke("g", { using: ["command down", "shift down"] }); delay(1);
      se.keystroke(more.folder); delay(1); se.keyCode(36); delay(1.5);
      const sheet = app.windows().find((w) => w.sheets.length).sheets[0], field = inside(sheet).find((e) => of(e, "role") === "AXTextField");
      field.value = more.name; delay(0.3);`, { folder: dirname(target), name: basename(target) });
  },
  /** Opens a file in the window for opening. Return presses Open there. Looking for that button takes minutes, because the window lists whole folders. */
  pick(target) {
    return script(`app.frontmost = true; for (let i = 0; i < 40 && !app.windows().some((w) => w.sheets.length); i++) delay(0.25);
      delay(0.5);
      se.keystroke("g", { using: ["command down", "shift down"] }); delay(1);
      se.keystroke(more.target); delay(1); se.keyCode(36); delay(2); se.keyCode(36);
      return { words: "", pressed: "Open" };`, { target });
  },
  /** Turns the wheel up three notches with the command key held down. */
  wheel({ "-Text": at }) {
    const [x, y] = at.split(" ").map(Number);
    return script(`const at = $.CGPointMake(more.x, more.y);
      $.CGEventPost(0, $.CGEventCreateMouseEvent(null, 5, at, 0)); delay(0.5);
      for (let i = 0; i < 3; i++) { const e = $.CGEventCreateScrollWheelEvent2(null, 0, 1, 100, 0, 0); $.CGEventSetFlags(e, 0x100000); $.CGEventSetLocation(e, at); $.CGEventPost(0, e); delay(0.2); }
      return { x: more.x, y: more.y };`, { x, y });
  },
  /** A Mac has no touch screen, so the mouse draws. */
  finger({ "-Text": places }) {
    const n = places.split(" ").map(Number), points = n.flatMap((_, i) => (i % 2 ? [] : [[n[i], n[i + 1]]]));
    return script(`const send = (kind, [x, y]) => { $.CGEventPost(0, $.CGEventCreateMouseEvent(null, kind, $.CGPointMake(x, y), 0)); delay(0.03); };
      send(5, more.points[0]); send(1, more.points[0]);
      for (let k = 1; k < more.points.length; k++) for (let i = 1; i <= 20; i++) send(6, more.points[k - 1].map((v, j) => v + (more.points[k][j] - v) * i / 20));
      send(2, more.points.at(-1));
      return { fault: 0 };`, { points });
  },
};
export const screen = (what, options = {}) => does[what](options);
