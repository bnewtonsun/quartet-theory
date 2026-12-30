/** The windows for help: the user guide, what changed in every version, what this app is, and how to connect Claude. */
import { suit } from "./computer.ts";
import { ABOUT, CREDITS, type Part, SYNTHESIZER } from "./about.ts";
import { h } from "./dom.ts";
import { openGuide } from "./guide.ts";
import { prose } from "./prose.ts";

/** One version of the app. The list has the newest first. */
export interface Version {
  version: string;
  /** The day it was packed, such as 2026-12-24. Null while it is still being prepared. */
  date: string | null;
  title: string;
  changes: string[];
  /** The name its file had before versions were numbered. */
  was?: string;
}
/** Lets the Claude app on this computer work on the open song. */
export interface ConnectClaude {
  /** Whether this copy of the app can do that. */
  available(): Promise<boolean>;
  /** Whether the Claude app is on this PC. */
  find(): Promise<"installed" | "missing" | "unknown">;
  /** The file that the person adds in the Claude app. */
  plugin(): Promise<Blob>;
  /** When Claude last asked for something since the app was opened, or null. */
  lastAsked(): Date | null;
}
export interface HelpHost {
  root: HTMLElement;
  /** Whether the simple view is on. The guide then begins with what is in it. */
  simple(): boolean;
  versions: Version[];
  /** A code for exactly what is in this copy, or null when it was not packed. */
  build(): Promise<string | null>;
  /** Who made what the app is built from, and on which terms. Rejects when this copy has no such list. */
  licenses?(): Promise<string>;
  /** One sentence on whether Synthesizer V can be used, or an empty string. */
  singingStatus(): string;
  connect?: ConnectClaude;
  /** Opens the window for reviews in the Store, for a copy that came from there. */
  review?: { available(): Promise<boolean>; open(): Promise<void> };
  /** Gives false when the person decides against saving. */
  save(name: string, data: Blob): Promise<boolean>;
}

const SOURCE = "https://github.com/bnewtonsun/quartet-theory";
/** Where people report problems and suggest things. The answers go to the developer. */
const FORM = "https://docs.google.com/forms/d/e/1FAIpQLScUBRUKBBerJb7L66_kozxhcwS_H02aptb-W-8GkXPSXcEn3Q/viewform";
/** For questions to the developer. It is the app's own address, the only one that may stand in the public code. */
export const EMAIL = "QuartetTheoryApp@gmail.com";
const link = (href: string, words: string): HTMLElement => h("a", { href, target: "_blank", rel: "noopener" }, words);
const told = (part: Part): HTMLElement[] => [h("h3", {}, part.title), ...prose(part.body)];
const day = (date: string): string => new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
const when = (v: Version): string => (v.date ? day(v.date) : "a test copy, not finished");
export const versionLine = (v: Version): string => `Version ${v.version}, ${when(v)}`;

/** Opens each window. They are added to the root. */
export function helpWindows(host: HelpHost): { guide(): void; whatsNew(): void; about(): void; connect: { available(): Promise<boolean>; open(): void } | null } {
  const { root, versions } = host;

  function show(id: string, title: string, ...content: (Node | false)[]): void {
    const dialog = h("dialog", { class: "help", "aria-labelledby": id, onclose: () => dialog.remove() }, h("h2", { id }, title), h("div", { class: "help-body", tabindex: 0, role: "group", "aria-labelledby": id }, ...content),
      h("form", { method: "dialog" }, h("button", { class: "strong", autofocus: true }, "Close")));
    suit(dialog);
    root.append(dialog);
    dialog.showModal();
  }

  const guide = (): void => openGuide(root, host.simple());

  function whatsNew(): void {
    show("help-title", "What's new", ...versions.map((v, i) => h("section", { class: "version" }, h("h3", {}, `${v.version}  ${v.title}`),
      h("p", { class: "hint" }, `${v.date ? day(v.date) : "Test copy, not finished"}${i ? "" : ". This is the version you are using."}`),
      h("ul", {}, ...v.changes.map((c) => h("li", {}, c))), v.was !== undefined && h("p", { class: "hint" }, `Its file was first called "${v.was}".`))));
  }

  async function about(): Promise<void> {
    const code = await host.build().catch(() => null), singing = host.singingStatus(), review = host.review, fromStore = await review?.available().catch(() => false) ?? false;
    // The desktop app opens only web pages outside, so a link that starts an email would do nothing there.
    const copied = h("span", { role: "status" });
    const copyEmail = h("button", { class: "small", type: "button", onclick: () => void navigator.clipboard.writeText(EMAIL).then(() => { copied.textContent = " Copied."; }, () => { copied.textContent = " It could not be copied. Select it and press Ctrl and C."; }) }, "Copy the address");
    show("help-title", "About Quartet Theory", h("p", {}, h("strong", {}, versionLine(versions[0]))),
      code !== null && h("p", { class: "hint" }, `Build: ${code}`),
      ...ABOUT.flatMap(told),
      h("h3", {}, "Tell us what you think"), h("ul", { class: "points" },
        fromStore && h("li", {}, h("button", { class: "link", onclick: (e: Event) => { review!.open().catch((error: unknown) => { console.error(error); (e.target as HTMLElement).after(" The Store could not be opened. Open it yourself and look for Quartet Theory."); }); } }, "Rate and review in the Store")),
        h("li", {}, link(FORM, "Report a problem or suggest something"), ", in a short form by Google that opens in your browser. You can also say there how you like the app. You need no account. Your answers go to the developer, who quotes you only if you allow it."),
        h("li", {}, "Questions to the developer: ", h("strong", {}, EMAIL), " ", copyEmail, copied),
        h("li", {}, "If you use GitHub, you can also ", link(`${SOURCE}/issues`, "open an issue"), " there. Everyone can read it.")),
      h("h3", {}, "Synthesizer V (optional)"),
      ...prose(["Quartet Theory can sing your song with **Synthesizer V Studio 2 Pro**, version 2.1.1 or newer. That is a separate product, made and sold by Dreamtonics. It isn't part of this app, and everything else works without it.",
        "If it is installed on your PC, the app finds it by itself and shows a Sing tab. It sings through the VST3 plugin of Synthesizer V and does it all by itself. If you would rather make your own changes to the tracks, choose the Synthesizer V program under **Settings**. You also need a voice that sings in English."]),
      h("p", {}, "You can buy it from ", link(SYNTHESIZER, "Dreamtonics"), "."),
      h("p", {}, h("strong", {}, "On this PC: "), singing || "The app has not found Synthesizer V."),
      h("h3", {}, "Your music and your privacy"), h("p", {}, "Your music is read and kept on this PC. Pictures of the pages and their notes go to Anthropic only if you start the optional Claude check, with your own key, or ask the Claude app about your songs."),
      h("h3", {}, "Free software"), h("p", {}, "You may use, share and change this app under the GNU Affero General Public License, version 3 or later. It comes without any warranty. Its source code is on ",
        link(SOURCE, "GitHub"), "."),
      ...told(CREDITS),
      host.licenses !== undefined && h("p", {}, h("button", { class: "link", onclick: () => void licenses() }, "All licenses and credits")));
  }

  async function licenses(): Promise<void> {
    const text = await host.licenses!().catch(() => "The list could not be opened. It is also in the app's folder, as app/dist/licenses.txt.");
    show("licenses-title", "Licenses and credits", h("pre", { class: "licenses" }, text));
  }

  async function connect(claude: ConnectClaude): Promise<void> {
    const found = await claude.find().catch(() => "unknown" as const);
    const said = h("p", { class: "hint", role: "status" }), last = claude.lastAsked();
    if (last) said.textContent = `It is connected. Claude last looked at your song at ${last.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.`;
    const save = async (): Promise<void> => {
      try { if (await host.save("Quartet Theory plugin for Claude.zip", await claude.plugin())) said.textContent = "Saved. Now go on with the next step."; }
      catch (e) { console.error(e); said.textContent = "The file could not be saved. Try another folder."; }
    };
    const page = h("a", { href: "https://claude.ai/customize/plugins", target: "_blank", rel: "noopener" }, "claude.ai/customize/plugins");
    const steps = h("ol", {}, h("li", {}, h("button", { class: "strong", onclick: () => void save() }, "Save the plugin")),
      h("li", {}, "In the Claude app, open Customize, then Plugins. Choose Add, “Upload plugin”, and pick the file. You can also do this in your browser, at ", page, "."),
      h("li", {}, "Quit the Claude app completely and start it again. Until then, it doesn't know the plugin. Closing its window may not be enough: if Claude still has an icon near the clock, right-click it and choose Quit."),
      h("li", {}, "Keep Quartet Theory open. In the Claude app on this PC, start a new chat and ask."));
    show("help-title", "Connect Claude", h("p", {}, "Ask Claude for what you want done, in your own words. You see it happen here."),
      h("ul", { class: "asks" }, h("li", {}, "Small changes you can undo: “Swap the lead and the baritone in measure 12.”"),
        h("li", {}, "Bigger ones to try out, saved as a new version: “Remove the key change.” “End the tag an octave lower.”"),
        h("li", {}, "A whole folder of sheet music: “Make song files and learning tracks from everything in Documents, Sheet music.”")),
      h("p", {}, "It uses your normal Claude plan and no key. ", found === "missing" ? "The Claude app was not found on this PC. Install it first, from " : found === "unknown" ? "It needs the Claude app on this PC, from " : "The Claude app is on this PC.",
        (found === "missing" || found === "unknown") && h("a", { href: "https://claude.com/download", target: "_blank", rel: "noopener" }, "claude.com/download"), (found === "missing" || found === "unknown") && "."),
      steps, said, h("p", { class: "hint" }, "If you added the extension before, remove it in the Claude app. The plugin replaces it. If you install Quartet Theory in another place or on another PC, save the plugin again there. If Claude doesn't find the app, the user guide says what to try."),
      h("p", {}, "Claude can misjudge what sounds good, so sing a bigger change through before you rely on it. Leave real arranging to people, and ask the owner before you change an arrangement that is under copyright."),
      h("p", { class: "hint" }, "When you ask, Claude gets the notes, words and chords it needs, and pictures of the printed page. In a folder that you name, it also gets the names of the music files. They go to Anthropic as part of your chat. Nothing is sent until you ask."));
  }

  const claude = host.connect;
  return { guide, whatsNew, about: () => void about(), connect: claude ? { available: () => claude.available(), open: () => void connect(claude) } : null };
}
