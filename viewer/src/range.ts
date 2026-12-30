/** What the reader is doing while it looks for the songs in a book. contract/schemas/job.schema.json describes it. */
export interface BookSearch { step: "music" | "contents" | "match" | "titles"; done: number; at: number; of: number; scanned?: boolean; songs?: number }

export function searchWords({ step, at, of, songs }: BookSearch): string {
  switch (step) {
    case "music": return `Looking for music on every page: page ${at} of ${of}.`;
    case "contents": return `Looking for a table of contents in the first pages: page ${at} of ${of}.`;
    case "match": return `Found a table of contents with ${songs} entries. Reading a few titles in the book to see on which page each song starts: title ${at} of up to ${of}.`;
    case "titles": return `Found no table of contents that fits, so the title is looked for on every page: page ${at} of ${of}.`;
  }
}

/** The pages to show for a choice: one before it, the choice and one after it. Null stands for the middle of a long one. */
export function pageRange(first: number, last: number, count: number): (number | null)[] {
  const all = Array.from({ length: Math.min(count, last + 1) - Math.max(1, first - 1) + 1 }, (_, i) => Math.max(1, first - 1) + i);
  return all.length > 14 ? [...all.slice(0, 7), null, ...all.slice(-6)] : all;
}

/** Pages as an assistant names them, such as "11-13" or "11". */
export function parsePages(text: string, count: number): { first: number; last: number } | null {
  const m = /^\s*(\d+)(?:\s*(?:-|–|to)\s*(\d+))?\s*$/.exec(text), first = Number(m?.[1]), last = Number(m?.[2] ?? m?.[1]);
  return m && first >= 1 && first <= last && last <= count ? { first, last } : null;
}
