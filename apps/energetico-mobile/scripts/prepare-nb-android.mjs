import { readFile, writeFile } from "node:fs/promises";
import { NB_APP_NAME, NB_BUNDLE_ID } from "../src/nb-participacoes.js";

const original = "br.com.energetica.energetico";
if (!["nbpar", "praticos"].includes(process.env.NB_VARIANT)) throw new Error("Selecione o aplicativo");
const changes = [
  ["index.html", text => text.replaceAll("Energético", NB_APP_NAME)],
  ["capacitor.config.json", text => JSON.stringify({ ...JSON.parse(text), appId: NB_BUNDLE_ID, appName: NB_APP_NAME }, null, 2)],
  ["android/app/build.gradle", text => text.replace('applicationId "' + original + '"', 'applicationId "' + NB_BUNDLE_ID + '"')],
  ["android/app/src/main/res/values/strings.xml", text => text.replaceAll(original, NB_BUNDLE_ID).replaceAll("Energético", NB_APP_NAME)],
  ["android/app/src/main/AndroidManifest.xml", text => text.replace("msauth." + original, "msauth." + NB_BUNDLE_ID)],
  ["android/app/src/main/java/br/com/energetica/energetico/MicrosoftAuthPlugin.java",
    text => text.replace("msauth." + original, "msauth." + NB_BUNDLE_ID)],
];
for (const [file, transform] of changes) {
  const before = await readFile(file, "utf8");
  const after = transform(before);
  if (before === after) throw new Error("Configuração inesperada em " + file);
  await writeFile(file, after);
}
