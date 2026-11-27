import type { ReactNode, RefObject } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Button } from "./button";
import { Icon } from "./core";

export function Sheet({ title, description, open, onOpenChange, returnFocus, compact, children }: {
  title: string;
  description?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus?: RefObject<HTMLElement | null>;
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="te-backdrop" />
        <Dialog.Popup data-slot="sheet-content" finalFocus={returnFocus} className="te-layer te-sheet" data-compact={!!compact}>
          <header className="te-sheet-header">
            <div>
              <Dialog.Title className="te-sheet-title">{title}</Dialog.Title>
              {description && <Dialog.Description className="te-sheet-description">{description}</Dialog.Description>}
            </div>
            <Dialog.Close render={<Button variant="icon" aria-label="Cerrar panel" />}>
              <Icon name="close" />
            </Dialog.Close>
          </header>
          <div className="te-sheet-content">{children}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
