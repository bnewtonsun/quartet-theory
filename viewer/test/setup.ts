/** Gives Node the two DOM classes that browsers have. */
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { readFileSync } from "node:fs";

Object.assign(globalThis, { DOMParser, XMLSerializer });

export const sample = (name: string): string => readFileSync(new URL(`../../contract/sample/${name}`, import.meta.url), "utf8");
