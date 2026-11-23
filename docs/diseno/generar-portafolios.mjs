import { generatePreview } from "./generar-vista.mjs";

await generatePreview({
  entry: "portafolios-preview.tsx",
  output: "ver-portafolios-detalle.html",
  title: "Portafolios al detalle",
});
