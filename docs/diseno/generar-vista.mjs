import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

export async function generatePreview({ entry, output, title }) {
  const directory = new URL("./", import.meta.url);
  const result = await build({
    configFile: false,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      outDir: fileURLToPath(directory),
      lib: {
        entry: fileURLToPath(new URL(entry, directory)),
        name: "ElFrontendPreview",
        formats: ["iife"],
      },
      rolldownOptions: {
        onwarn(warning, warn) {
          if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning);
        },
      },
    },
  });

  const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) => item.output);
  const script = outputs.find((item) => item.type === "chunk" && item.isEntry)?.code;
  const css = outputs.find((item) => item.type === "asset" && item.fileName.endsWith(".css"))?.source;

  if (!script || typeof css !== "string") {
    throw new Error("No se generaron el script y la hoja de estilos de la vista.");
  }

  await writeFile(new URL(output, directory), `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} | ElFrontend Talento</title>
  <style>${css.replace(/<\/style/gi, "<\\/style")}</style>
</head>
<body>
  <div id="preview"></div>
  <noscript>Activa JavaScript para probar el prototipo.</noscript>
  <script>${script.replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>
`);
}
