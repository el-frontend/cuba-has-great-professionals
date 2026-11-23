import { forwardRef } from "react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

type ButtonProps = ComponentPropsWithoutRef<"button"> & {
  variant?: "primary" | "secondary" | "quiet" | "icon";
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", className, type = "button", ...props },
  ref,
) {
  return <button {...props} ref={ref} type={type} className={["te-button", className].filter(Boolean).join(" ")} data-variant={variant} />;
});

export function Badge({ tone = "neutral", children }: {
  tone?: "neutral" | "success" | "muted";
  children: ReactNode;
}) {
  return <span className="te-badge" data-tone={tone}>{children}</span>;
}

export function Notice({ tone = "info", children }: {
  tone?: "info" | "success" | "error";
  children: ReactNode;
}) {
  return <div className="te-notice" data-tone={tone} role={tone === "error" ? "alert" : "status"}>{children}</div>;
}

export function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <Button className="te-filter-chip" variant="secondary" aria-label={`Quitar filtro ${label}`} onClick={onRemove}>
      {label} <Icon name="close" />
    </Button>
  );
}

export function EmptyState({ title, description, action }: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="te-empty">
      <span className="te-empty-mark" aria-hidden="true"><Icon name="search" /></span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function Icon({ name }: {
  name: "arrow" | "bookmark" | "check" | "chevron" | "close" | "desktop" | "mobile" | "search";
}) {
  return <span className="te-icon" data-icon={name} aria-hidden="true" />;
}
