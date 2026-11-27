import { useId, useSyncExternalStore } from "react";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Input } from "./input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import { Icon } from "./core";

type FieldFeedback = {
  label: string;
  description?: string;
  error?: string;
  required?: boolean;
};

function Field({ id, label, description, error, required, children }: FieldFeedback & {
  id: string;
  children: ReactNode;
}) {
  return (
    <div className="te-field" data-slot="field" data-required={required || undefined}>
      <label htmlFor={id}>{label}</label>
      {children}
      {(error || description) && (
        <span id={`${id}-feedback`} className="te-field-feedback" data-error={!!error}>
          {error || description}
        </span>
      )}
    </div>
  );
}

export type SelectOption = { value: string; label: string; disabled?: boolean };

const subscribe = () => () => {};
const isClient = () => true;
const isServer = () => false;

export function useEnhancedControls() {
  return useSyncExternalStore(subscribe, isClient, isServer);
}

type SelectFieldProps = FieldFeedback & {
  options: readonly SelectOption[];
  name?: string;
  disabled?: boolean;
  placeholder?: string;
};

type Selection =
  | { value: string | null; onChange: (value: string | null) => void; defaultValue?: never }
  | { defaultValue: string; value?: never; onChange?: never };

export function SelectField({
  label, description, error, options, value, onChange, defaultValue, name, disabled, required,
  placeholder = "Selecciona una opción",
}: SelectFieldProps & Selection) {
  const id = useId();
  const enhanced = useEnhancedControls();
  const feedback = {
    "aria-describedby": description || error ? `${id}-feedback` : undefined,
    "aria-invalid": error ? true : undefined,
  };
  const selection = onChange ? { value, onValueChange: onChange } : { defaultValue };
  return (
    <Field id={id} label={label} description={description} error={error} required={required}>
      {enhanced ? (
        <Select<string> {...selection} items={options} name={name} disabled={disabled} required={required}>
          <SelectTrigger id={id} aria-required={required || undefined} {...feedback}>
            <SelectValue data-slot="select-value" className="te-select-value">
              {(selected) => selected == null ? placeholder : options.find(option => option.value === selected)?.label ?? selected}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value} disabled={option.disabled}>{option.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <select id={id} className="te-control te-select-native" name={name} disabled={disabled} required={required}
          {...feedback} {...(onChange
            ? { value: value ?? "", onChange: (event) => onChange(event.target.value) }
            : { defaultValue })}>
          {!options.some(option => option.value === "") && <option value="" disabled>{placeholder}</option>}
          {options.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
        </select>
      )}
    </Field>
  );
}

export function FormSelect({ initialValue, ...props }: SelectFieldProps & { initialValue: string; name: string }) {
  return <SelectField key={initialValue} {...props} defaultValue={initialValue} />;
}

export function SearchField({
  label, description, error, suggestions, value, onChange, disabled, placeholder, name, maxLength,
  emptyMessage = "No hay sugerencias. Puedes buscar con el texto que escribiste.",
}: FieldFeedback & {
  suggestions: readonly string[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  emptyMessage?: string;
  name?: string;
  maxLength?: number;
}) {
  const id = useId();
  return (
    <Field id={id} label={label} description={description} error={error}>
      <Combobox.Root
        items={suggestions}
        value={suggestions.includes(value) ? value : null}
        inputValue={value}
        onInputValueChange={onChange}
        onValueChange={(choice) => { if (choice !== null) onChange(choice); }}
        disabled={disabled}
      >
        <div className="te-control te-combobox" data-invalid={!!error}>
          <span className="te-combobox-icon"><Icon name="search" /></span>
          <Combobox.Input
            id={id}
            name={name}
            maxLength={maxLength}
            enterKeyHint="search"
            placeholder={placeholder}
            aria-describedby={description || error ? `${id}-feedback` : undefined}
            aria-invalid={error ? true : undefined}
          />
          <Combobox.Trigger className="te-combobox-trigger" aria-label="Sugerencias de búsqueda">
            <Icon name="chevron" />
          </Combobox.Trigger>
        </div>
        <Combobox.Portal>
          <Combobox.Positioner className="te-layer te-dropdown-position" sideOffset={7}>
            <Combobox.Popup className="te-dropdown">
              <Combobox.Empty className="te-no-options">{emptyMessage}</Combobox.Empty>
              <Combobox.List className="te-options">
                {(suggestion: string) => (
                  <Combobox.Item className="te-option" key={suggestion} value={suggestion}>
                    <span>{suggestion}</span>
                    <Combobox.ItemIndicator><Icon name="check" /></Combobox.ItemIndicator>
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    </Field>
  );
}

export function TextField({ label, description, error, ...props }: FieldFeedback &
  Omit<ComponentPropsWithRef<"input">, "className" | "id">) {
  const id = useId();
  return (
    <Field id={id} label={label} description={description} error={error} required={props.required}>
      <Input {...props} id={id}
        aria-describedby={description || error ? `${id}-feedback` : undefined}
        aria-invalid={error ? true : undefined}
      />
    </Field>
  );
}

export function TextAreaField({ label, description, error, ...props }: FieldFeedback &
  Omit<ComponentPropsWithRef<"textarea">, "className" | "id">) {
  const id = useId();
  return (
    <Field id={id} label={label} description={description} error={error} required={props.required}>
      <textarea {...props} id={id} className="te-control te-textarea" data-slot="textarea"
        aria-describedby={description || error ? `${id}-feedback` : undefined}
        aria-invalid={error ? true : undefined}
      />
    </Field>
  );
}
