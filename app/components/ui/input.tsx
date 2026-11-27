import type { ComponentPropsWithRef } from "react";
import { Input as InputPrimitive } from "@base-ui/react/input";

export function Input({ className, ...props }: ComponentPropsWithRef<"input">) {
  return <InputPrimitive {...props} data-slot="input" className={className ? `te-control te-input ${className}` : "te-control te-input"} />;
}
