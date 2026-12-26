import { readFile } from "node:fs/promises";
import { PRACTICE_ONLY } from "../src/nb-participacoes.js";

export async function portalIcon() {
  if (PRACTICE_ONLY) return readFile(new URL("../src/ui/nb-praticagem.svg", import.meta.url));
  return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="#0c5568"/><text x="512" y="580" text-anchor="middle" font-family="Arial" font-size="226" font-weight="bold" fill="white">NBPAR</text></svg>');
}
