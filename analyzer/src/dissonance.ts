/**
 * How dissonant a chord sounds, by what listeners said.
 *
 * Daniel Bowling, Dale Purves and Kamraan Gill had 30 people, half of them trained musicians, rate every chord of two, three and four notes
 * within an octave, from 1, "quite dissonant", to 4, "quite consonant" ("Vocal similarity predicts the relative attraction of musical
 * chords", PNAS 115, 2018). The mean ratings below are from its supporting information, in the form that Peter Harrison published in
 * inconData (https://zenodo.org/records/2545786, CC0).
 *
 * The chords were single ones, played on a piano and tuned in just intonation. So this tells how a chord sounds alone, not where it wants to go.
 * It goes by the notes and not by the name of the chord, so a name that the analyzer is unsure of makes no difference.
 */

/** Each entry has the half steps above the lowest note, where a, b and c are 10, 11 and 12, and then the mean rating times 100. */
const RATINGS = `
  1132 2184 3269 4317 5295 6195 7345 8248 9271 a175 b175 c389 12107 13167 14150 15210 16180 17140 18147 19127 1a117 1b120 1c147 23160 24260 25270 26237
  27293 28177 29190 2a180 2b203 2c220 34120 35240 36237 37340 38363 39223 3a253 3b153 3c280 45213 46190 47380 48193 49303 4a243 4b260 4c353 56137 57313
  58280 59363 5a237 5b230 5c367 67167 68263 69223 6a193 6b190 6c237 78183 79250 7a217 7b227 7c383 89120 8a197 8b163 8c320 9a123 9b153 9c303 ab120 ac180
  bc120 123140 124150 125170 126160 127147 128147 129143 12a123 12b103 12c110 134140 135183 136157 137187 138200 139157 13a133 13b137 13c160 145180
  146153 147173 148173 149170 14a163 14b153 14c183 156137 157200 158213 159170 15a203 15b177 15c230 167140 168170 169143 16a187 16b173 16c170 178150
  179133 17a190 17b163 17c177 189140 18a197 18b160 18c237 19a123 19b120 19c170 1ab133 1ac180 1bc140 234167 235200 236170 237267 238210 239180 23a173
  23b170 23c170 245237 246227 247353 248210 249233 24a187 24b220 24c253 256163 257263 258223 259277 25a243 25b233 25c253 267233 268183 269283 26a190
  26b247 26c277 278183 279240 27a237 27b287 27c310 289140 28a217 28b217 28c243 29a153 29b207 29c260 2ab143 2ac210 2bc213 345147 346170 347180 348213
  349167 34a183 34b157 34c153 356177 357293 358290 359293 35a253 35b183 35c257 367203 368300 369173 36a260 36b187 36c287 378280 379247 37a307 37b193
  37c347 389170 38a320 38b237 38c377 39a173 39b203 39c243 3ab150 3ac310 3bc177 456163 457280 458187 459300 45a200 45b210 45c250 467223 468223 469257
  46a183 46b243 46c273 478190 479297 47a253 47b330 47c383 489167 48a170 48b197 48c237 49a157 49b267 49c323 4ab170 4ac247 4bc333 567143 568177 569223
  56a207 56b183 56c213 578207 579323 57a273 57b263 57c350 589173 58a257 58b193 58c340 59a223 59b240 59c380 5ab147 5ac313 5bc220 678203 679207 67a177
  67b223 67c247 689140 68a220 68b197 68c307 69a157 69b223 69c277 6ab143 6ac200 6bc150 789130 78a210 78b197 78c280 79a183 79b220 79c303 7ab157 7ac243
  7bc227 89a123 89b147 89c133 8ab127 8ac223 8bc150 9ab117 9ac167 9bc187 abc133`;
const RATED = new Map(RATINGS.trim().split(/\s+/).map((entry) => [entry.slice(0, -3), Number(entry.slice(-3)) / 100]));

/** From 0, quite consonant, to 1, quite dissonant. Takes MIDI numbers. Null for a voice alone, and for more notes than were rated. */
export function dissonance(notes: number[]): number | null {
  if (notes.length < 2) return null;
  const low = Math.min(...notes), above = [...new Set(notes.map((n) => (n - low) % 12))].filter(Boolean).sort((a, b) => a - b).map((n) => n.toString(16));
  // Four singers on three different notes double one of them. That is rated as the octave of the lowest.
  const rating = RATED.get(above.join("") + (above.length < 3 ? "c" : ""));
  return rating === undefined ? null : Math.round(((4 - rating) / 3) * 1000) / 1000;
}
