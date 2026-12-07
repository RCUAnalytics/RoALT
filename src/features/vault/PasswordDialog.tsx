import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { asError } from "../../api";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Field } from "../../ui/Field";
import { IconSwap, Morph, Swap } from "../../ui/motion";
import { friendly } from "../../ui/Toast";
import { getLang, t } from "../../i18n";
import { useOpenCount } from "./useOpenCount";
import "./vault.css";

const MIN_PASSWORD = 8;

type FormProps = {
  text: ReactNode;
  submitLabel: string;
  onSubmit: (v: { current: string; next: string }) => Promise<unknown>;
  onDone: () => void;
  onCancel: () => void;
  onBusy?: (busy: boolean) => void;
  current?: boolean;
  next?: boolean;
  currentLabel?: string;
  nextLabel?: string;
  cancelLabel?: string;
  minLength?: number;
  wrongText?: string;
};

type Slot = "current" | "next" | "confirm" | "form";

export function useNewPassword(minLength = MIN_PASSWORD) {
  const [nw, setNw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [peek, setPeek] = useState(false);
  const [left, setLeft] = useState(false);
  const mismatch = left && !!confirm && confirm !== nw;
  const togglePeek = () => setPeek(!peek);
  return {
    nw,
    peek,
    togglePeek,
    clear: () => (setNw(""), setConfirm("")),
    check: (): ["next" | "confirm", string] | null => {
      if (nw.length < minLength) return ["next", t("vault.tooShort", { count: minLength })];
      if (nw === confirm) return null;
      setLeft(true);
      return ["confirm", t("vault.mismatch")];
    },
    fields: ({ edit, errorAt, label = t("vault.newPassword"), withKey, autoFocus }: {
      edit: (at: "next" | "confirm", set: (v: string) => void) => (v: string) => void;
      errorAt: (at: "next" | "confirm") => string | undefined;
      label?: string;
      withKey?: boolean;
      autoFocus?: boolean;
    }) => (
      <>
        <PasswordField
          label={label}
          value={nw}
          onChange={edit("next", setNw)}
          autoComplete="new-password"
          hint={t("vault.minLength", { count: minLength })}
          error={errorAt("next")}
          withKey={withKey}
          autoFocus={autoFocus}
          peek={peek}
          onPeek={togglePeek}
        />
        <PasswordField
          label={t("vault.confirm")}
          value={confirm}
          onChange={edit("confirm", setConfirm)}
          onBlur={() => setLeft(true)}
          autoComplete="new-password"
          error={errorAt("confirm") ?? (mismatch ? t("vault.mismatch") : undefined)}
          peek={peek}
          onPeek={togglePeek}
        />
      </>
    ),
  };
}

export function PasswordForm({
  text, submitLabel, onSubmit, onDone, onCancel, onBusy, wrongText, minLength,
  current = false, next = false, currentLabel = t("settings.masterPassword"), nextLabel = t("vault.newPassword"), cancelLabel = t("common.cancel"),
}: FormProps) {
  const form = useRef<HTMLFormElement>(null);
  const [cur, setCur] = useState("");
  const pw = useNewPassword(minLength);
  const [problem, setProblem] = useState<{ at: Slot; text: string } | null>(null);
  const [shakes, setShakes] = useState(0);
  const [busy, setBusyState] = useState(false);
  const setBusy = (b: boolean) => {
    setBusyState(b);
    onBusy?.(b);
  };

  const fail = (at: Slot, msg: string) => {
    setProblem({ at, text: msg });
    setShakes((n) => n + 1);
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("input[aria-invalid=true]")?.focus());
  };
  const edit = (at: Slot, set: (v: string) => void) => (v: string) => {
    set(v);
    if (problem?.at === at || (at === "next" && problem?.at === "confirm")) setProblem(null);
  };
  const errorAt = (at: Slot) => (problem?.at === at ? problem.text : undefined);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (current && !cur) return fail("current", t("vault.enterField", { label: getLang() === "en" ? currentLabel.toLowerCase() : currentLabel }));
    const bad = next && pw.check();
    if (bad) return fail(...bad);
    setBusy(true);
    setProblem(null);
    try {
      await onSubmit({ current: cur, next: pw.nw });
      setCur("");
      pw.clear();
      onDone();
    } catch (err) {
      const e2 = asError(err);
      if (e2.kind === "wrongPassword") setCur("");
      if (e2.kind !== "cancelled") fail(e2.kind === "wrongPassword" && current ? "current" : "form", e2.kind === "wrongPassword" ? (wrongText ?? t("ui.error.wrongPassword")) : friendly(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={form} onSubmit={submit} className={`flex flex-col gap-4 px-[22px] pb-5 ${shakes ? (shakes % 2 ? "shake" : "shake2") : ""}`}>
      <div className="text-fg-2">{text}</div>
      {current && (
        <PasswordField
          label={currentLabel}
          value={cur}
          onChange={edit("current", setCur)}
          autoComplete="current-password"
          error={errorAt("current")}
          withKey
          autoFocus
          peek={pw.peek}
          onPeek={pw.togglePeek}
        />
      )}
      {next && pw.fields({ edit, errorAt, label: nextLabel, withKey: !current, autoFocus: !current })}
      {problem?.at === "form" && <p role="alert" className="alert">{problem.text}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <Button onClick={onCancel} disabled={busy}>{cancelLabel}</Button>
        {/* Not disabled while busy: that would drop the keyboard focus. */}
        <Button type="submit" variant="primary" busy={busy} data-autofocus={(!current && !next) || undefined}>
          <Swap k={busy ? "busy" : "idle"}>{busy ? t("vault.working") : submitLabel}</Swap>
        </Button>
      </div>
    </form>
  );
}

export function PasswordDialog({ open, onClose, title, ...form }: Omit<FormProps, "onDone" | "onCancel" | "onBusy"> & { open: boolean; onClose: () => void; title: string }) {
  const [busy, setBusy] = useState(false);
  const opened = useOpenCount(open);
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Dialog open={open} onClose={close} title={title}>
      {open && (
        <Morph key={opened} axis="height">
          <PasswordForm {...form} onDone={onClose} onCancel={close} onBusy={setBusy} />
        </Morph>
      )}
    </Dialog>
  );
}

export function PasswordField({ label, value, onChange, onBlur, autoComplete, hint, error, withKey, autoFocus, peek, onPeek }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  autoComplete: string;
  hint?: string;
  error?: string;
  withKey?: boolean;
  autoFocus?: boolean;
  peek: boolean;
  onPeek: () => void;
}) {
  const peekLabel = t("vault.showPassword");
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy, invalid }) => {
        const input = (
          <input
            id={id}
            type={peek ? "text" : "password"}
            className={withKey ? undefined : "field"}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onBlur}
            autoComplete={autoComplete}
            spellCheck={false}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            data-autofocus={autoFocus || undefined}
          />
        );
        if (!withKey) return input;
        return (
          <div className="field vault-pw">
            {input}
            <button type="button" className="wc" aria-label={peekLabel} data-tip={peekLabel} aria-pressed={peek} onPointerDown={(e) => e.preventDefault()} onClick={onPeek}>
              <IconSwap name={peek ? "eyeOff" : "eye"} />
            </button>
          </div>
        );
      }}
    </Field>
  );
}
