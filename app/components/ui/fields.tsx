import { useId } from "react";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Select } from "@base-ui/react/select";
import { Icon } from "./core";

type FieldFeedback = {
  label: string;
  description?: string;
  error?: string;
};

function Field({ id, label, description, error, children }: FieldFeedback & {
  id: string;
  children: ReactNode;
}) {
  return (
    <div className="te-field">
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

export function SelectField({
  label, description, error, options, value, onChange, name, disabled, required,
  placeholder = "Selecciona una opción",
}: FieldFeedback & {
  options: readonly SelectOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  name?: string;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <Field id={id} label={label} description={description} error={error}>
      <Select.Root items={options} value={value} onValueChange={onChange} name={name} disabled={disabled} required={required}>
        <Select.Trigger
          id={id}
          className="te-control te-select"
          aria-describedby={description || error ? `${id}-feedback` : undefined}
          aria-invalid={error ? true : undefined}
        >
          <Select.Value className="te-select-value">{value === null ? placeholder : undefined}</Select.Value>
          <Select.Icon><Icon name="chevron" /></Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner className="te-layer te-dropdown-position" sideOffset={7} alignItemWithTrigger={false}>
            <Select.Popup className="te-dropdown">
              <Select.List className="te-options">
                {options.map((option) => (
                  <Select.Item className="te-option" key={option.value} value={option.value} disabled={option.disabled}>
                    <Select.ItemText>{option.label}</Select.ItemText>
                    <Select.ItemIndicator><Icon name="check" /></Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </Field>
  );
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
    <Field id={id} label={label} description={description} error={error}>
      <input {...props} id={id} className="te-control te-input"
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
    <Field id={id} label={label} description={description} error={error}>
      <textarea {...props} id={id} className="te-control te-textarea"
        aria-describedby={description || error ? `${id}-feedback` : undefined}
        aria-invalid={error ? true : undefined}
      />
    </Field>
  );
}
