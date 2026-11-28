import { useId } from "react";
import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { Icon } from "./core";
import { useEnhancedControls } from "./fields";

// shadcn/ui Checkbox composition, styled with the site's editorial CSS.
function Checkbox(props: CheckboxPrimitive.Root.Props) {
  return (
    <CheckboxPrimitive.Root {...props} data-slot="checkbox" className="te-checkbox">
      <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="te-checkbox-indicator">
        <Icon name="check" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

type CheckboxFieldProps = Pick<CheckboxPrimitive.Root.Props,
  "checked" | "defaultChecked" | "disabled" | "name" | "required" | "value"
> & {
  label: string;
  onCheckedChange?: (checked: boolean) => void;
};

export function CheckboxField({ label, onCheckedChange, ...props }: CheckboxFieldProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const enhanced = useEnhancedControls();

  return (
    <label className="te-checkbox-field" htmlFor={id} data-disabled={props.disabled || undefined}>
      {enhanced ? (
        <Checkbox {...props} id={id} aria-labelledby={labelId} onCheckedChange={onCheckedChange} />
      ) : (
        <input {...props} id={id} className="te-checkbox-native" type="checkbox"
          onChange={onCheckedChange && (event => onCheckedChange(event.currentTarget.checked))} />
      )}
      <span id={labelId}>{label}</span>
    </label>
  );
}
