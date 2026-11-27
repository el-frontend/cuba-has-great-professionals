import type { ComponentProps } from "react";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { Icon } from "./core";

// shadcn/ui Select composition, styled with the site's editorial CSS.
export const Select = SelectPrimitive.Root;
export const SelectValue = SelectPrimitive.Value;

export function SelectTrigger({ children, ...props }: ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger {...props} data-slot="select-trigger" className="te-control te-select">
      {children}
      <SelectPrimitive.Icon><Icon name="chevron" /></SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export function SelectContent({ children }: ComponentProps<typeof SelectPrimitive.Popup>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner className="te-layer te-dropdown-position" sideOffset={6} alignItemWithTrigger={false}>
        <SelectPrimitive.Popup data-slot="select-content" className="te-dropdown">
          <SelectPrimitive.List className="te-options">{children}</SelectPrimitive.List>
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({ children, ...props }: ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item {...props} data-slot="select-item" className="te-option">
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator><Icon name="check" /></SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}
