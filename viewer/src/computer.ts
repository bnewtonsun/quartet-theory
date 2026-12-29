/** What the app calls the computer it runs on. The help is written for a Windows PC, and the words that differ on a Mac are changed here, in one place. */

export const onMac = typeof navigator !== "undefined" && /^Mac/.test(navigator.platform);

const ON_A_MAC: [RegExp, string][] = [
  [/if Claude still has an icon near the clock, right-click it and choose Quit/g, "choose Quit in the menu Claude at the top of the screen"],
  [/the volume in Windows/g, "the volume of your Mac"],
  [/WebView2 by Microsoft/g, "Electron by the OpenJS Foundation and its contributors, with Chromium by the Chromium authors"],
  [/hold Ctrl and turn the mouse wheel/g, "hold ⌘ and turn the mouse wheel, or pinch on the trackpad"],
  [/\bCtrl\b/g, "⌘"],
  [/\bPCs\b/g, "Macs"],
  [/\bPC\b/g, "Mac"],
];
export const forMac = (words: string): string => ON_A_MAC.reduce((text, [from, to]) => text.replace(from, to), words);

/** Changes the words in a window of the help for the computer that the person uses. License texts stay as they are. */
export function suit(window: HTMLElement, mac = onMac): void {
  if (!mac) return;
  const walk = document.createTreeWalker(window, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) if (!n.parentElement?.closest("pre")) { const now = forMac(n.data); if (now !== n.data) n.data = now; }
}
