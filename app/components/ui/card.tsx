import type { ComponentProps } from "react";

export function Card({ as: Tag = "section", ...props }: Omit<ComponentProps<"section">, "ref"> & {
  as?: "section" | "article" | "li" | "div";
}) {
  return <Tag {...props} data-slot="card" />;
}

export function CardHeader(props: ComponentProps<"header">) {
  return <header {...props} data-slot="card-header" />;
}
