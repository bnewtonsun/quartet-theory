/** The Help menu: the user guide, what changed in every version, and what this app is. */
import { ABOUT, CREDITS, type Part } from "./about.ts";
import { h, icon } from "./dom.ts";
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
  /** Whether the Claude app is on this PC. With "opens", `add` can hand it the extension. */
  find(): Promise<"opens" | "installed" | "missing" | "unknown">;
  /** Opens the extension in the Claude app, which asks the person before it installs anything. */
  add(): Promise<void>;
  /** The file that the person installs in the Claude app. */
  extension(): Promise<Blob>;
  /** When Claude last asked for something since the app was opened, or null. */
  lastAsked(): Date | null;
}
export interface HelpHost {
  root: HTMLElement;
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
const SYNTHESIZER = "https://store.dreamtonics.com/product/synthesizer-v-studio-2-pro/";
const link = (href: string, words: string): HTMLElement => h("a", { href, target: "_blank", rel: "noopener" }, words);
const told = (part: Part): HTMLElement[] => [h("h3", {}, part.title), ...prose(part.body)];
const day = (date: string): string => new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
const when = (v: Version): string => (v.date ? day(v.date) : "a test copy, not finished");
export const versionLine = (v: Version): string => `Version ${v.version}, ${when(v)}`;

/** The button for the bar at the top. Its menu and dialogs are added to the root. */
export function helpButton(host: HelpHost): { button: HTMLElement; guide(): void; whatsNew(): void } {
  const { root, versions } = host;

  function show(id: string, title: string, ...content: (Node | false)[]): void {
    const dialog = h("dialog", { class: "help", "aria-labelledby": id, onclose: () => dialog.remove() }, h("h2", { id }, title), h("div", { class: "help-body", tabindex: 0, role: "group", "aria-labelledby": id }, ...content),
      h("form", { method: "dialog" }, h("button", { class: "strong", autofocus: true }, "Close")));
    root.append(dialog);
    dialog.showModal();
  }

  const guide = (): void => openGuide(root);

  function whatsNew(): void {
    show("help-title", "What's new", ...versions.map((v, i) => h("section", { class: "version" }, h("h3", {}, `${v.version}  ${v.title}`),
      h("p", { class: "hint" }, `${v.date ? day(v.date) : "Test copy, not finished"}${i ? "" : ". This is the version you are using."}`),
      h("ul", {}, ...v.changes.map((c) => h("li", {}, c))), v.was !== undefined && h("p", { class: "hint" }, `Its file was first called "${v.was}".`))));
  }

  async function about(): Promise<void> {
    const code = await host.build().catch(() => null), singing = host.singingStatus(), review = host.review, fromStore = await review?.available().catch(() => false) ?? false;
    show("help-title", "About Quartet Theory", h("p", {}, h("strong", {}, versionLine(versions[0]))),
      code !== null && h("p", { class: "hint" }, `Build: ${code}`),
      ...ABOUT.flatMap(told),
      h("h3", {}, "Tell us what you think"), h("ul", { class: "points" },
        fromStore && h("li", {}, h("button", { class: "link", onclick: (e: Event) => { review!.open().catch((error: unknown) => { console.error(error); (e.target as HTMLElement).after(" The Store could not be opened. Open it yourself and look for Quartet Theory."); }); } }, "Rate and review in the Store")),
        h("li", {}, link(`${SOURCE}/issues`, "Report a problem or suggest something"), ", on GitHub. It needs a free GitHub account, and everyone can read it.")),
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
      try { if (await host.save("Quartet Theory for Claude.mcpb", await claude.extension())) said.textContent = "Saved. Now go on with the next step."; }
      catch (e) { console.error(e); said.textContent = "The file could not be saved. Try another folder."; }
    };
    const byHand = h("details", { open: found !== "opens" }, h("summary", {}, found === "opens" ? "If Claude doesn't ask, or its window closes" : "Add it to Claude"), h("ol", {}, h("li", {}, h("button", { class: "plain", onclick: () => void save() }, "Save the extension")),
      h("li", {}, "In the Claude app, open Settings, Extensions, Advanced settings, choose “Install Extension…” and pick the file.")));
    const add = async (): Promise<void> => {
      said.textContent = "Opening the Claude app…";
      try { await claude.add(); said.textContent = "Claude should now ask whether to install Quartet Theory. Confirm it there."; }
      catch (e) { console.error(e); said.textContent = "The Claude app could not be opened from here. Use the steps by hand."; byHand.open = true; }
    };
    show("help-title", "Connect Claude", h("p", {}, "Ask Claude for what you want done, in your own words. You see it happen here."),
      h("ul", { class: "asks" }, h("li", {}, "Small changes you can undo: “Swap the lead and the baritone in measure 12.”"),
        h("li", {}, "Bigger ones to try out, saved as a new version: “Remove the key change.” “End the tag an octave lower.”"),
        h("li", {}, "A whole folder of sheet music: “Make song files and learning tracks from everything in Documents, Sheet music.”")),
      h("p", {}, "It uses your normal Claude plan and no key. ", found === "missing" ? "The Claude app was not found on this PC. Install it first, from " : found === "unknown" ? "It needs the Claude app on this PC, from " : "The Claude app is on this PC.",
        (found === "missing" || found === "unknown") && h("a", { href: "https://claude.com/download", target: "_blank", rel: "noopener" }, "claude.com/download"), (found === "missing" || found === "unknown") && "."),
      found === "opens" && h("p", {}, h("button", { class: "strong", onclick: () => void add() }, "Add to Claude")), said, byHand,
      h("p", {}, "Then keep this app open, start a new chat in the Claude app, and ask."),
      h("p", {}, "Claude can misjudge what sounds good, so sing a bigger change through before you rely on it. Leave real arranging to people, and ask the owner before you change an arrangement that is under copyright."),
      h("p", { class: "hint" }, "When you ask, Claude gets the notes, words and chords it needs, and pictures of the printed page. In a folder that you name, it also gets the names of the music files. They go to Anthropic as part of your chat. Nothing is sent until you ask."));
  }

  const menu = h("div", { class: "menu", id: "help-menu", popover: "auto" },
    ...([["User guide", "How to use every part of the app", guide], ["What's new", "The changes in every version", whatsNew], ["About", "Who made this app, how AI was used, and your version", () => void about()]] as [string, string, () => void][])
      .map(([name, text, act]) => h("button", { onclick: () => { menu.hidePopover(); act(); } }, h("strong", {}, name), h("span", {}, text))));
  const button = h("button", { class: "bar-button always", popovertarget: "help-menu" }, "Help", icon("down"));
  const claude = host.connect;
  void claude?.available().then((can) => { if (can) menu.append(h("button", { onclick: () => { menu.hidePopover(); void connect(claude); } }, h("strong", {}, "Connect Claude"), h("span", {}, "Ask for changes in your own words"))); });
  menu.addEventListener("toggle", () => {
    const at = button.getBoundingClientRect();
    menu.style.top = `${at.bottom + 6}px`;
    menu.style.right = `${Math.max(8, innerWidth - at.right)}px`;
  });
  root.append(menu);
  return { button, guide, whatsNew };
}
