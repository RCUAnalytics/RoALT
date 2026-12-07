import { Button } from "../../../ui/Button";
import { Morph, Swap } from "../../../ui/motion";

// Stays enabled while running: a disabled button would drop the keyboard focus.
export function ActionButton({ busy, label, busyLabel, onRun, describedBy }: {
  busy: boolean;
  label: string;
  busyLabel: string;
  onRun: () => void;
  describedBy?: string;
}) {
  return (
    <Morph>
      <Button size="md" busy={busy} aria-describedby={describedBy} onClick={() => !busy && onRun()}>
        <Swap k={busy ? "busy" : "idle"}>{busy ? busyLabel : label}</Swap>
      </Button>
    </Morph>
  );
}
