import { generatePreview } from "./generar-vista.mjs";

await generatePreview({
  entry: "evaluaciones-preview.tsx",
  output: "ver-evaluaciones.html",
  title: "Evaluación pagada por vacante",
});
