/** Lets the viewer ask for the optional Claude check. Its code is loaded only when somebody uses it. */
import type { Options, Result, Scope, Song } from "@barbershop-chords/checker";

const checker = () => import("@barbershop-chords/checker");

export const checkPages = {
  /** What a check would look at, and roughly what it would cost in dollars. Sends nothing. */
  async estimate(song: Song, scope: Scope): Promise<{ measures: number; dollars: number }> { return (await checker()).estimate(song, scope); },
  /** Sends parts of the pages to Claude with the person's own key. An error of the kind CheckProblem has a message for the person. */
  async run(song: Song, options: Options): Promise<Result> { return (await checker()).check(song, options); },
};
