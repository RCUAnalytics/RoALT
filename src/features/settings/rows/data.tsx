import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { open as openFile, save as saveFile } from "@tauri-apps/plugin-dialog";
import { api, asError, type ConflictPolicy, type ImportReport } from "../../../api";
import type { AutoBackupStatus } from "../../../bindings/AutoBackupStatus";
import type { ConfigDiff } from "../../../bindings/ConfigDiff";
import { qk, useAccounts, useSettings } from "../../../data";
import { fmtDate, fmtNum, fmtSize, t, tx } from "../../../i18n";
import { announce } from "../../../ui/a11y";
import { Skeleton } from "../../../ui/Bits";
import { Button } from "../../../ui/Button";
import { NumberField, Segmented, Switch } from "../../../ui/controls";
import { ConfirmDialog, Dialog, DialogSteps } from "../../../ui/Dialog";
import { Num } from "../../../ui/motion";
import { friendly } from "../../../ui/Toast";
import { PasswordDialog, PasswordForm } from "../../vault/PasswordDialog";
import { useOpenCount } from "../../vault/useOpenCount";
import { ActionButton } from "../kit/ActionButton";
import { useRow } from "../kit/rowError";
import { SettingRow } from "../kit/SettingRow";
import { ENTRIES, entry, type Field } from "../registry";

const backupFilter = () => [{ name: t("settings.backupFilter"), extensions: ["roalt"] }];

function FolderActions({ movable }: { movable: boolean }) {
  const row = useRow();
  const [to, setTo] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  async function pick() {
    const path = await openFile({ directory: true, multiple: false, title: t("settings.moveDialog") }).catch(row.fail);
    if (path) setTo(path);
  }
  const move = () => {
    setMoving(true);
    api.dataDirMove(to!).catch((e) => {
      row.fail(e);
      setMoving(false);
      setTo(null);
    });
  };
  return (
    <>
      <Button size="md" onClick={() => api.dataDirOpen().catch(row.fail)}>{t("common.open")}</Button>
      <Button size="md" data-tip={t("settings.openLogsHint")} onClick={() => api.logsOpen().catch(row.fail)}>{t("settings.openLogs")}</Button>
      {movable && <Button size="md" onClick={() => void pick()}>{t("settings.moveEllipsis")}</Button>}
      <ConfirmDialog
        open={!!to}
        onClose={() => !moving && setTo(null)}
        onConfirm={() => !moving && move()}
        busy={moving}
        title={t("settings.moveTitle")}
        text={tx("settings.moveText", { path: <span className="mono text-fg break-all">{to}</span> })}
        confirmLabel={moving ? t("settings.moving") : t("settings.moveRestart")}
        safe
      />
    </>
  );
}

export function DataFolderRow() {
  const dir = useQuery({ queryKey: qk.dataDir, queryFn: api.dataDirInfo });
  const d = dir.data;
  return (
    <SettingRow
      id="dataFolder"
      detail={
        d ? (
          <span className="mono block truncate selectable text-fg-2" title={d.path}>{d.path}</span>
        ) : dir.isError ? (
          <span className="alert">{friendly(asError(dir.error))}</span>
        ) : (
          <Skeleton width={260} height={12} className="mt-1" />
        )
      }
    >
      <FolderActions movable={!!d && !d.overridden} />
    </SettingRow>
  );
}

const COUNTS = [
  ["added", "settings.importAdded"],
  ["updated", "settings.importUpdated"],
  ["skipped", "settings.importSkipped"],
  ["failed", "settings.importFailed"],
] as const;

function ImportResult({ report, onDone }: { report: ImportReport; onDone: () => void }) {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    setArrived(true);
    announce(COUNTS.map(([k, label]) => `${fmtNum(report[k])} ${t(label)}`).join(", "));
  }, [report]);
  return (
    <div className="dlg-body flex flex-col gap-5">
      <dl className="well set-report">
        {COUNTS.map(([k, label]) => (
          <div key={k}>
            <dt className="meta">{t(label)}</dt>
            <dd className="set-count" style={k === "failed" && report.failed ? { color: "var(--attention)" } : undefined}>
              <Num value={arrived ? report[k] : 0} format={(n) => fmtNum(Math.round(n))} />
            </dd>
          </div>
        ))}
      </dl>
      {report.settings != null && (
        <p className={report.settings ? "text-fg-2" : "alert"}>{t(report.settings ? "settings.importSettingsDone" : "settings.importSettingsFailed")}</p>
      )}
      <div className="flex justify-end">
        <Button variant="primary" onClick={onDone} data-autofocus>{t("common.done")}</Button>
      </div>
    </div>
  );
}

function ImportFlow({ path, onClose }: { path: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [policy, setPolicy] = useState<ConflictPolicy>("skip");
  const empty = useAccounts().data?.length === 0;
  const [withSettings, setWithSettings] = useState<boolean | null>(null);
  const settings = withSettings ?? empty;
  const [report, setReport] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const got = useRef<ImportReport | null>(null);
  const close = () => !busy && onClose();
  return (
    <Dialog open={!!path} onClose={close} title={t("settings.importTitle")}>
      {path && (
        <DialogSteps step={report ? "report" : "form"}>
          {report ? (
            <ImportResult report={report} onDone={onClose} />
          ) : (
            <PasswordForm
              text={
                <div className="flex flex-col gap-4">
                  <p className="well mono text-[13px] break-all px-3 py-2.5 selectable">{path.split(/[\\/]/).pop()}</p>
                  <div className="flex flex-col gap-1.5">
                    <span className="label text-fg">{t("settings.importExisting")}</span>
                    <Segmented
                      label={t("settings.importExisting")}
                      value={policy}
                      options={[{ value: "skip", label: t("settings.importKeep") }, { value: "replace", label: t("settings.importReplace") }]}
                      onChange={setPolicy}
                    />
                  </div>
                  <label className="flex items-start gap-2.5">
                    <input type="checkbox" className="cb mt-0.5" checked={settings} onChange={(e) => setWithSettings(e.target.checked)} />
                    <span className="flex flex-col min-w-0">
                      <span className="font-medium">{t("settings.importSettings")}</span>
                      <span className="text-[13px] text-fg-2">{t("settings.importSettingsHint")}</span>
                    </span>
                  </label>
                </div>
              }
              submitLabel={t("settings.import")}
              current
              currentLabel={t("settings.backupPassword")}
              wrongText={t("settings.importWrongPassword")}
              onSubmit={async ({ current }) => {
                got.current = await api.backupImport(path, current, policy, settings);
                if (got.current.settings) void qc.invalidateQueries();
              }}
              onDone={() => setReport(got.current)}
              onCancel={close}
              onBusy={setBusy}
            />
          )}
        </DialogSteps>
      )}
    </Dialog>
  );
}

function ImportDialog({ path, onClose }: { path: string | null; onClose: () => void }) {
  const opened = useOpenCount(!!path);
  return <ImportFlow key={opened} path={path} onClose={onClose} />;
}

function BackupActions() {
  const row = useRow();
  const master = row.ctx.vault.mode === "master";
  const [importing, setImporting] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  async function pick() {
    const path = await openFile({ multiple: false, directory: false, filters: backupFilter() }).catch(row.fail);
    if (path) setImporting(path);
  }
  return (
    <>
      <Button size="md" icon="upload" onClick={() => void pick()}>{t("settings.importEllipsis")}</Button>
      <Button size="md" icon="download" onClick={() => setExporting(true)}>{t("settings.exportEllipsis")}</Button>
      <ImportDialog path={importing} onClose={() => setImporting(null)} />
      <PasswordDialog
        open={exporting}
        onClose={() => setExporting(false)}
        title={t("settings.exportTitle")}
        text={t("settings.exportText")}
        submitLabel={t("settings.exportSubmit")}
        current={master}
        currentLabel={t("settings.masterPassword")}
        next
        nextLabel={t("settings.backupPassword")}
        minLength={12}
        onSubmit={async ({ current, next }) => {
          const date = new Date().toISOString().slice(0, 10);
          const path = await saveFile({ defaultPath: `RoALT-backup-${date}.roalt`, filters: backupFilter() });
          if (!path) throw { kind: "cancelled", message: "" };
          row.setResult(t("settings.exported", { count: await api.backupExport(path, next, master ? current : undefined) }));
        }}
      />
    </>
  );
}

export function BackupRow() {
  return (
    <SettingRow id="backup">
      <BackupActions />
    </SettingRow>
  );
}

const configFilter = () => [{ name: t("settings.configFilter"), extensions: ["json"] }];

const fieldsOf = (f?: Field | readonly Field[]): readonly string[] => (f === undefined ? [] : typeof f === "string" ? [f] : f);

function settingLabel(key: string) {
  const own = ENTRIES.find((x) => fieldsOf(x.field).includes(key));
  const inner = ENTRIES.find((x) => fieldsOf(x.field).some((f) => f.startsWith(`${key}.`)));
  const e = own ?? (inner?.parent ? entry(inner.parent) : inner);
  return e ? t(e.label) : key;
}

type Preview = { path: string; diff: ConfigDiff };

function ConfigImportFlow({ preview, onClose }: { preview: Preview | null; onClose: () => void }) {
  const row = useRow();
  const qc = useQueryClient();
  const empty = useAccounts().data?.length === 0;
  const [withSettings, setWithSettings] = useState<boolean | null>(null);
  const settings = withSettings ?? empty;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = preview?.diff;
  const lists = d
    ? ([
        ["settings.configNewGroups", d.newGroups],
        ["settings.configNewFavourites", d.newFavourites],
        ["settings.configSkipped", d.skippedFavourites],
        ["settings.configSettings", d.settingsChanged.map(settingLabel)],
      ] as const).filter(([, items]) => items.length > 0)
    : [];
  const changes = !!d && d.newGroups.length + d.newFavourites.length + (settings ? d.settingsChanged.length : 0) > 0;
  const close = () => !busy && onClose();
  async function apply() {
    if (!preview || busy || !changes) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.configImport(preview.path, settings && preview.diff.settingsChanged.length > 0);
      void qc.invalidateQueries(r.settings ? undefined : { queryKey: qk.favourites });
      row.setError(r.settings === false ? t("settings.configSettingsFailed") : null);
      row.setResult(t("settings.configImported", { groups: preview.diff.newGroups.length, favourites: r.added }));
      onClose();
    } catch (e) {
      setError(friendly(asError(e)));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={!!preview} onClose={close} title={t("settings.configImportTitle")}>
      <div className="dlg-body flex flex-col gap-4">
        {lists.length === 0 && <p className="text-fg-2">{t("settings.configNothing")}</p>}
        {lists.map(([label, items]) => (
          <div key={label} className="flex flex-col gap-1">
            <span className="label text-fg">{t(label)}</span>
            <p className="text-fg-2 break-words selectable">{items.join(", ")}</p>
          </div>
        ))}
        {!!d?.settingsChanged.length && (
          <label className="flex items-start gap-2.5">
            <input type="checkbox" className="cb mt-0.5" checked={settings} onChange={(e) => setWithSettings(e.target.checked)} />
            <span className="font-medium">{t("settings.configAlso")}</span>
          </label>
        )}
        {error && <p role="alert" className="alert">{error}</p>}
      </div>
      <div className="dlg-foot">
        <Button onClick={close} disabled={busy}>{t("common.cancel")}</Button>
        <Button variant="primary" busy={busy} aria-disabled={!changes || undefined} onClick={() => void apply()} data-autofocus>
          {t("settings.configApply")}
        </Button>
      </div>
    </Dialog>
  );
}

function ConfigImport(props: { preview: Preview | null; onClose: () => void }) {
  const opened = useOpenCount(!!props.preview);
  return <ConfigImportFlow key={opened} {...props} />;
}

function ConfigActions() {
  const row = useRow();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  async function pick() {
    row.setError(null);
    row.setResult(null);
    try {
      const path = await openFile({ multiple: false, directory: false, filters: configFilter() });
      if (path) setPreview({ path, diff: await api.configPreview(path) });
    } catch (e) {
      row.fail(e);
    }
  }
  async function exportFile() {
    row.setError(null);
    row.setResult(null);
    const date = new Date().toISOString().slice(0, 10);
    const path = await saveFile({ defaultPath: `RoALT-settings-${date}.json`, filters: configFilter() }).catch(row.fail);
    if (!path) return;
    setBusy(true);
    try {
      const c = await api.configExport(path);
      row.setResult([t("settings.configExported", { groups: c.groups, favourites: c.favourites }), c.leftOut > 0 && t("settings.configLeftOut", { count: c.leftOut })].filter(Boolean).join(" "));
    } catch (e) {
      row.fail(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="md" icon="upload" onClick={() => void pick()}>{t("settings.importEllipsis")}</Button>
      <Button size="md" icon="download" busy={busy} onClick={() => !busy && void exportFile()}>{t("settings.exportEllipsis")}</Button>
      <ConfigImport preview={preview} onClose={() => setPreview(null)} />
    </>
  );
}

export function ConfigRow() {
  return (
    <SettingRow id="config">
      <ConfigActions />
    </SettingRow>
  );
}

const backupTime = (at: number) => fmtDate(at, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function AutoBackupSetupFlow({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (s: AutoBackupStatus) => void }) {
  const row = useRow();
  const cfg = row.ctx.s.autoBackup;
  const master = row.ctx.vault.mode === "master";
  const [folder, setFolder] = useState(cfg.folder);
  const [every, setEvery] = useState(cfg.everyDays || 1);
  const [keep, setKeep] = useState(cfg.keep);
  async function pick() {
    const path = await openFile({ directory: true, multiple: false, title: t("settings.autoBackupPickTitle") }).catch(row.fail);
    if (path) setFolder(path);
  }
  return (
    <PasswordDialog
      open={open}
      onClose={onClose}
      title={t("settings.autoBackup")}
      text={
        <div className="flex flex-col gap-4">
          <p>{t("settings.autoBackupText")}</p>
          <div className="flex flex-col gap-1.5">
            <span className="label text-fg">{t("settings.autoBackupFolder")}</span>
            <div className="flex items-center gap-2">
              <p className="well mono text-[13px] break-all px-3 py-2.5 selectable flex-1 min-w-0">{folder || t("settings.autoBackupNoFolder")}</p>
              <Button size="md" onClick={() => void pick()}>{t("settings.autoBackupPick")}</Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <div className="flex flex-col gap-1.5">
              <span className="label text-fg">{t("settings.autoBackupEvery")}</span>
              <Segmented
                label={t("settings.autoBackupEvery")}
                value={every}
                options={[{ value: 1, label: t("settings.autoBackupDay") }, { value: 7, label: t("settings.autoBackupWeek") }]}
                onChange={setEvery}
              />
            </div>
            <NumberField label={t("settings.autoBackupKeep")} unit={t("settings.autoBackupFiles")} short={t("settings.autoBackupFiles")} min={1} max={30} value={keep} onCommit={setKeep} />
          </div>
        </div>
      }
      submitLabel={t("settings.autoBackupSave")}
      current={master}
      currentLabel={t("settings.masterPassword")}
      next
      nextLabel={t("settings.backupPassword")}
      minLength={12}
      onSubmit={async ({ current, next }) => {
        if (!folder) throw { kind: "invalid", message: t("settings.autoBackupNoFolder") };
        onSaved(await api.autoBackupSet(folder, every, keep, next, master ? current : undefined));
      }}
    />
  );
}

function AutoBackupSetup(props: { open: boolean; onClose: () => void; onSaved: (s: AutoBackupStatus) => void }) {
  const opened = useOpenCount(props.open);
  return <AutoBackupSetupFlow key={opened} {...props} />;
}

function AutoBackupActions() {
  const row = useRow();
  const qc = useQueryClient();
  const on = row.ctx.s.autoBackup.everyDays > 0;
  const [setup, setSetup] = useState(false);
  const [off, setOff] = useState(false);
  const [busy, setBusy] = useState<"now" | "test" | "off" | null>(null);
  const saved = (st: AutoBackupStatus) => {
    qc.setQueryData(qk.autoBackup, st);
    void qc.invalidateQueries({ queryKey: qk.settings });
    row.setError(null);
    row.setResult(st.last && !st.last.error ? t("settings.autoBackupDone") : null);
  };
  const act = (what: "now" | "test" | "off", run: () => Promise<void>) => {
    setBusy(what);
    row.setError(null);
    row.setResult(null);
    run().catch(row.fail).finally(() => setBusy(null));
  };
  return (
    <>
      {on && (
        <>
          <ActionButton busy={busy === "now"} label={t("settings.autoBackupNow")} busyLabel={t("settings.autoBackupNowBusy")} onRun={() => act("now", () => api.autoBackupRun().then(saved))} />
          <ActionButton
            busy={busy === "test"}
            label={t("settings.autoBackupTest")}
            busyLabel={t("settings.autoBackupTesting")}
            onRun={() => act("test", () => api.autoBackupTest().then((c) => row.setResult(t("settings.autoBackupOpens", { ...c }))))}
          />
        </>
      )}
      <Button size="md" onClick={() => setSetup(true)}>{t(on ? "settings.autoBackupChange" : "settings.autoBackupSetUp")}</Button>
      {on && <Button size="md" onClick={() => setOff(true)}>{t("settings.autoBackupOff")}</Button>}
      <AutoBackupSetup open={setup} onClose={() => setSetup(false)} onSaved={saved} />
      <ConfirmDialog
        open={off}
        onClose={() => busy !== "off" && setOff(false)}
        onConfirm={() =>
          act("off", () =>
            api.autoBackupSet("", 0, 5).then((st) => {
              saved(st);
              setOff(false);
            }),
          )
        }
        busy={busy === "off"}
        title={t("settings.autoBackupOffTitle")}
        text={t("settings.autoBackupOffText")}
        confirmLabel={t("settings.autoBackupOff")}
      />
    </>
  );
}

export function AutoBackupRow() {
  const cfg = useSettings().data!.autoBackup;
  const st = useQuery({ queryKey: qk.autoBackup, queryFn: api.autoBackupStatus }).data;
  const last = st?.last;
  const detail = cfg.everyDays > 0 && (
    <>
      <span className="block truncate text-fg-2" title={cfg.folder}>
        {[
          t(cfg.everyDays === 1 ? "settings.autoBackupDaily" : "settings.autoBackupWeekly", { folder: cfg.folder }),
          last && !last.error && t("settings.autoBackupLast", { when: backupTime(last.at), size: fmtSize(last.bytes) }),
          st && t("settings.autoBackupKept", { kept: st.kept }),
        ].filter(Boolean).join(" · ")}
      </span>
      {last?.error && <span className="alert block">{t("settings.autoBackupFailed", { when: backupTime(last.at), why: last.error })}</span>}
    </>
  );
  return (
    <SettingRow id="autoBackup" detail={detail || undefined}>
      <AutoBackupActions />
    </SettingRow>
  );
}

function CleanLogs() {
  const row = useRow();
  const [busy, setBusy] = useState(false);
  const clean = () => {
    setBusy(true);
    row.setError(null);
    row.setResult(null);
    api
      .logsClean()
      .then(
        (r) =>
          row.setResult(
            r.files ? t("settings.logsDeleted", { count: r.files, mb: fmtNum(r.bytes / 1048576, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }) : t("settings.logsNone"),
          ),
        row.fail,
      )
      .finally(() => setBusy(false));
  };
  return (
    <>
      <ActionButton busy={busy} label={t("settings.cleanNow")} busyLabel={t("settings.cleaning")} onRun={clean} />
      <Switch label={t("settings.cleanLogs")} checked={row.ctx.s.cleanLogs} onChange={(cleanLogs) => void row.write({ cleanLogs })} describedBy={row.describedBy} />
    </>
  );
}

export function CleanLogsRow() {
  return (
    <SettingRow id="cleanLogs">
      <CleanLogs />
    </SettingRow>
  );
}

function ResetBrowserData() {
  const row = useRow();
  const [busy, setBusy] = useState(false);
  const reset = () => {
    setBusy(true);
    row.setError(null);
    row.setResult(null);
    api
      .browserDataReset()
      .then((done) => (done ? row.setResult(t("settings.browserDataDone")) : row.setError(t("settings.browserDataBusy"))), row.fail)
      .finally(() => setBusy(false));
  };
  // Not disabled while busy: that would drop the keyboard focus.
  return (
    <Button size="md" busy={busy} aria-describedby={row.describedBy} onClick={() => !busy && reset()}>
      {t("settings.browserDataReset")}
    </Button>
  );
}

export function BrowserDataRow() {
  return (
    <SettingRow id="browserData">
      <ResetBrowserData />
    </SettingRow>
  );
}
