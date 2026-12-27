import { T } from "gt-react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

/** The review is local to this selection. Dismissing it never dispatches an import. */
export function LegacyMigrationReview({
  source,
  target,
  categories,
  onClose,
  onConfirm,
}: {
  readonly source: string;
  readonly target: string;
  readonly categories: ReadonlyArray<string>;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Review import</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Selected data can replace existing files. Importing projects and threads replaces the
              workspace database on restart.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <p className="break-all font-mono text-xs">
            {source} → {target}
          </p>
          <ul className="list-inside list-disc text-sm">
            {categories.map((category) => (
              <li key={category}>{category}</li>
            ))}
          </ul>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button onClick={onConfirm}>
            <T>Confirm import</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
