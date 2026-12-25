/** The Help menu: what changed in every version, and which version this is. */
import { h, icon } from "./dom.ts";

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
export interface HelpHost {
  root: HTMLElement;
  versions: Version[];
  /** A code for exactly what is in this copy, or null when it was not packed. */
  build(): Promise<string | null>;
  /** Who made what the app is built from, and on which terms. Rejects when this copy has no such list. */
  licenses?(): Promise<string>;
  /** One sentence on whether Synthesizer V can be used, or an empty string. */
  singingStatus(): string;
}

const day = (date: string): string => new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
const when = (v: Version): string => (v.date ? day(v.date) : "a test copy, not finished");
export const versionLine = (v: Version): string => `Version ${v.version}, ${when(v)}`;

/** The button for the bar at the top. Its menu and dialogs are added to the root. */
export function helpButton(host: HelpHost): { button: HTMLElement; whatsNew(): void } {
  const { root, versions } = host;

  function show(id: string, title: string, ...content: (Node | false)[]): void {
    const dialog = h("dialog", { class: "help", "aria-labelledby": id, onclose: () => dialog.remove() }, h("h2", { id }, title), h("div", { class: "help-body", tabindex: 0, role: "group", "aria-labelledby": id }, ...content),
      h("form", { method: "dialog" }, h("button", { class: "strong", autofocus: true }, "Close")));
    root.append(dialog);
    dialog.showModal();
  }

  function whatsNew(): void {
    show("help-title", "What's new", ...versions.map((v, i) => h("section", { class: "version" }, h("h3", {}, `${v.version}  ${v.title}`),
      h("p", { class: "hint" }, `${v.date ? day(v.date) : "Test copy, not finished"}${i ? "" : ". This is the version you are using."}`),
      h("ul", {}, ...v.changes.map((c) => h("li", {}, c))), v.was !== undefined && h("p", { class: "hint" }, `Its file was first called "${v.was}".`))));
  }

  async function about(): Promise<void> {
    const code = await host.build().catch(() => null), singing = host.singingStatus();
    show("help-title", "About Quartet Theory", h("p", {}, h("strong", {}, versionLine(versions[0]))),
      code !== null && h("p", { class: "hint" }, `Build: ${code}`),
      h("h3", {}, "Synthesizer V (optional)"), h("p", {}, singing || "It is not available in this copy of the app. Everything else works without it."),
      h("h3", {}, "Your music and your privacy"), h("p", {}, "Your music is read and kept on this PC. Only if you start the optional Claude check do pictures of the pages and their notes go to Anthropic, with your own key."),
      h("h3", {}, "Free software"), h("p", {}, "You may use, share and change this app under the GNU Affero General Public License, version 3 or later. It comes without any warranty. Its source code is on ",
        h("a", { href: "https://github.com/bnewtonsun/quartet-theory", target: "_blank", rel: "noopener" }, "GitHub"), "."),
      host.licenses !== undefined && h("p", {}, h("button", { class: "link", onclick: () => void licenses() }, "Licenses and credits")));
  }

  async function licenses(): Promise<void> {
    const text = await host.licenses!().catch(() => "The list could not be opened. It is also in the app's folder, as app/dist/licenses.txt.");
    show("licenses-title", "Licenses and credits", h("pre", { class: "licenses" }, text));
  }

  const menu = h("div", { class: "menu", id: "help-menu", popover: "auto" },
    ...([["What's new", "The changes in every version", whatsNew], ["About", "Your version, and whether Synthesizer V was found", () => void about()]] as [string, string, () => void][])
      .map(([name, text, act]) => h("button", { onclick: () => { menu.hidePopover(); act(); } }, h("strong", {}, name), h("span", {}, text))));
  const button = h("button", { class: "bar-button always", popovertarget: "help-menu" }, "Help", icon("down"));
  menu.addEventListener("toggle", () => {
    const at = button.getBoundingClientRect();
    menu.style.top = `${at.bottom + 6}px`;
    menu.style.right = `${Math.max(8, innerWidth - at.right)}px`;
  });
  root.append(menu);
  return { button, whatsNew };
}
