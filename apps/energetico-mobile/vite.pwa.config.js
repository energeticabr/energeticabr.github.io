import { practiceStart } from './scripts/praticos-start.mjs';
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import sharp from "sharp";
import { NB_APP_NAME } from "./src/nb-participacoes.js";
import { portalIcon } from "./scripts/portal-icon.mjs";

const variant = process.env.NB_VARIANT;
if (variant && !["praticos", "nbpar"].includes(variant)) throw new Error("Variante inválida");
const base = variant ? "/" + variant + "/" : "/energetico/";

const projectDir = dirname(fileURLToPath(import.meta.url));
const pwaDir = resolve(projectDir, "pwa");
const outputDir = resolve(projectDir, variant ? "dist-" + variant : "dist-pwa");

function copyPwaStatics() {
  return {
    name: "copy-pwa-statics",

    async closeBundle() {
      await mkdir(resolve(outputDir, "icons"), { recursive: true });
      if (variant) {
        const htmlPath = resolve(outputDir, "index.html");
        const html = await readFile(htmlPath, "utf8");
        const branded = html.replaceAll("ENERGÉTICO", NB_APP_NAME).replaceAll("Energético", NB_APP_NAME)
          .replace(/href="[^"]+\.webmanifest"/, 'href="' + base + 'manifest.webmanifest"')
          .replace(/href="[^"]+mascote-192[^"]*\.png"/, 'href="' + base + 'icons/mascote-192.png"');
        await writeFile(htmlPath, branded);
        const manifest = JSON.parse(await readFile(resolve(pwaDir, "manifest.webmanifest"), "utf8"));
        Object.assign(manifest, { name: NB_APP_NAME, short_name: NB_APP_NAME, description: NB_APP_NAME,
          id: base, scope: base, start_url: base });
        await writeFile(resolve(outputDir, "manifest.webmanifest"), JSON.stringify(manifest));
        const worker = await readFile(resolve(pwaDir, "service-worker.js"), "utf8");
        await writeFile(resolve(outputDir, "service-worker.js"), worker.replaceAll("/energetico/", base)
          .replaceAll("energetico-shell", variant + "-shell")
          .replace("key !== CACHE_NAME", "key.startsWith('" + variant + "-shell-') && key !== CACHE_NAME"));
        const icon = await portalIcon();
        for (const size of [192, 512]) {
          await sharp(icon).resize(size).png().toFile(resolve(outputDir, "icons", "mascote-" + size + ".png"));
        }
      } else {
        await cp(resolve(pwaDir, "manifest.webmanifest"), resolve(outputDir, "manifest.webmanifest"));
        await cp(resolve(pwaDir, "service-worker.js"), resolve(outputDir, "service-worker.js"));
        await cp(resolve(pwaDir, "icons"), resolve(outputDir, "icons"), { recursive: true });
        await cp(resolve(pwaDir, "downloads"), outputDir, { recursive: true });
      }
      // PDF.js reads these resources by name; keep them on the app's own origin.
      for (const directory of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
        await cp(resolve(projectDir, "node_modules/pdfjs-dist", directory), resolve(outputDir, "pdfjs", directory), { recursive: true });
      }
    },
  };
}

export default defineConfig({
  root: pwaDir,
  base,
  publicDir: variant === "praticos" ? resolve(projectDir, "public") : false,
  define: variant ? { "import.meta.env.VITE_NB_VARIANT": JSON.stringify(variant) } : {},
  build: { outDir: outputDir, emptyOutDir: true, sourcemap: !variant },
  plugins: [practiceStart(), copyPwaStatics()],
});
