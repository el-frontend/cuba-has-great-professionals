import type { ComponentPropsWithRef } from "react";
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { Link } from "react-router";

type ButtonVariant = "primary" | "secondary" | "quiet" | "icon";

function buttonStyle(variant: ButtonVariant, className?: string) {
  return {
    "data-slot": "button",
    "data-variant": variant,
    className: className ? `te-button ${className}` : "te-button",
  };
}

export function Button({ variant = "primary", className, type = "button", ...props }: ComponentPropsWithRef<"button"> & {
  variant?: ButtonVariant;
}) {
  return <ButtonPrimitive {...props} type={type} {...buttonStyle(variant, className)} />;
}

export function ButtonLink({ variant = "secondary", className, ...props }: ComponentPropsWithRef<typeof Link> & {
  variant?: Exclude<ButtonVariant, "icon">;
}) {
  return <Link {...props} {...buttonStyle(variant, className)} />;
}
