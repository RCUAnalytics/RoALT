use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager};

use crate::App;
use crate::commands::now_ms;
use crate::error::{AppError, Result};
use crate::model::{AutoBackup, AutoBackupLast, AutoBackupStatus, BackupCounts};
use crate::vault::Secret;
use crate::vault::backup;

pub const PASSWORD_KEY: &str = "auto_backup_password";
const LAST_KEY: &str = "auto_backup_last";
const PASSWORD_AAD: &[u8] = b"roalt.autobackup.password";
const PREFIX: &str = "RoALT-auto-";
const TICK: Duration = Duration::from_secs(30 * 60);
const DAY_MS: i64 = 24 * 3_600_000;

static RUNNING: Mutex<()> = Mutex::new(());

pub fn spawn(app: AppHandle) {
    let _ = std::thread::Builder::new().name("auto-backup".into()).spawn(move || {
        std::thread::sleep(Duration::from_secs(5 * 60));
        loop {
            let s = app.state::<App>();
            let every = s.db.settings().map(|v| v.auto_backup.every_days).unwrap_or(0);
            let ok_at = last(&s).filter(|l| l.error.is_none()).map(|l| l.at);
            if !s.vault.is_locked() && due(ok_at, every, now_ms()) {
                match run(&s) {
                    Ok(l) if l.error.is_none() => log::info!("automatic backup written ({} bytes)", l.bytes),
                    Ok(l) => log::warn!("automatic backup failed: {}", l.error.unwrap_or_default()),
                    Err(e) => log::warn!("automatic backup not recorded: {e}"),
                }
            }
            std::thread::sleep(TICK);
        }
    });
}

fn due(last_ok_at: Option<i64>, every_days: u32, now: i64) -> bool {
    every_days > 0 && last_ok_at.is_none_or(|at| now - at >= every_days as i64 * DAY_MS - TICK.as_millis() as i64)
}

fn file_name(t: (u16, u16, u16, u16, u16, u16)) -> String {
    format!("{PREFIX}{}.roalt", crate::cookie_export::stamp(t))
}

fn is_auto(name: &str) -> bool {
    let Some(stamp) = name.strip_prefix(PREFIX).and_then(|n| n.strip_suffix(".roalt")) else { return false };
    let b = stamp.as_bytes();
    b.len() == 15 && b[8] == b'-' && b.iter().enumerate().all(|(i, c)| i == 8 || c.is_ascii_digit())
}

fn ours(names: &[String]) -> Vec<&String> {
    let mut v: Vec<&String> = names.iter().filter(|n| is_auto(n)).collect();
    v.sort();
    v
}

fn to_prune(names: &[String], keep: usize) -> Vec<String> {
    let v = ours(names);
    let stale = v.len().saturating_sub(keep);
    v.into_iter().take(stale).cloned().collect()
}

fn names_in(folder: &Path) -> Vec<String> {
    std::fs::read_dir(folder).map(|d| d.filter_map(|e| e.ok()?.file_name().into_string().ok()).collect()).unwrap_or_default()
}

fn last(s: &App) -> Option<AutoBackupLast> {
    s.db.setting_value(LAST_KEY).ok().flatten().and_then(|j| serde_json::from_str(&j).ok())
}

fn password(s: &App) -> Result<Secret> {
    let stored = s.db.setting_value(PASSWORD_KEY)?.ok_or_else(|| AppError::Invalid(tr!("Set up automatic backups first.")))?;
    s.vault.decrypt_secret(PASSWORD_AAD, &hex::decode(&stored).map_err(|_| AppError::Crypto)?)
}

pub fn status(s: &App) -> Result<AutoBackupStatus> {
    let cfg = s.db.settings()?.auto_backup;
    let kept = if cfg.folder.is_empty() { 0 } else { ours(&names_in(Path::new(&cfg.folder))).len() as u32 };
    Ok(AutoBackupStatus { last: last(s), kept })
}

pub fn check_folder(folder: &str) -> Result<()> {
    let dir = Path::new(folder);
    let probe = dir.join(".roalt-write-check");
    let writable = dir.is_absolute() && dir.is_dir() && std::fs::write(&probe, b"").is_ok();
    let _ = std::fs::remove_file(&probe);
    if writable { Ok(()) } else { Err(AppError::Invalid(tr!("RoALT can't write to that folder. Pick another one."))) }
}

pub fn configure(s: &App, cfg: AutoBackup, pw: Option<&str>) -> Result<()> {
    match pw {
        Some(pw) => s.db.set_setting_value(PASSWORD_KEY, Some(&hex::encode(&s.vault.encrypt(PASSWORD_AAD, pw.as_bytes())?)))?,
        None => {
            s.db.set_setting_value(PASSWORD_KEY, None)?;
            s.db.set_setting_value(LAST_KEY, None)?;
        }
    }
    let _change = s.db.settings_change();
    let mut v = s.db.settings()?;
    v.auto_backup = cfg;
    s.db.save_settings(&v)
}

pub fn run(s: &App) -> Result<AutoBackupLast> {
    let _one = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
    let written = write(s);
    if let Err(e) = &written {
        log::warn!("automatic backup: {e}");
    }
    let last = AutoBackupLast { at: now_ms(), bytes: *written.as_ref().unwrap_or(&0), error: written.err().map(|e| e.message()) };
    s.db.set_setting_value(LAST_KEY, Some(&serde_json::to_string(&last).map_err(|e| AppError::Internal(e.to_string()))?))?;
    Ok(last)
}

fn write(s: &App) -> Result<u64> {
    let cfg = s.db.settings()?.auto_backup;
    let pw = password(s)?;
    check_folder(&cfg.folder)?;
    let payload = crate::commands::backup_payload(s)?;
    let path = Path::new(&cfg.folder).join(file_name(crate::cookie_export::local_now()));
    backup::write(&path, pw.expose(), &payload)?;
    for name in to_prune(&names_in(Path::new(&cfg.folder)), cfg.keep.max(1) as usize) {
        if let Err(e) = std::fs::remove_file(Path::new(&cfg.folder).join(&name)) {
            log::warn!("old automatic backup {name} not deleted: {e}");
        }
    }
    Ok(std::fs::metadata(&path)?.len())
}

pub fn test(s: &App) -> Result<BackupCounts> {
    let folder = PathBuf::from(s.db.settings()?.auto_backup.folder);
    let newest = ours(&names_in(&folder)).last().map(|n| folder.join(n)).ok_or_else(|| AppError::Invalid(tr!("There's no automatic backup in that folder yet.")))?;
    let p = backup::read(&newest, password(s)?.expose())?;
    Ok(BackupCounts { accounts: p.accounts.len() as u32, groups: p.groups.len() as u32, favourites: p.favourites.len() as u32 })
}

pub fn reencrypt_password(s: &App, new_key: &[u8; 32]) -> Result<Option<String>> {
    let Some(stored) = s.db.setting_value(PASSWORD_KEY)? else { return Ok(None) };
    let blob = hex::decode(&stored).map_err(|_| AppError::Crypto)?;
    Ok(Some(hex::encode(&s.vault.reencrypt_with_key(new_key, PASSWORD_AAD, &blob)?)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::VaultMode;
    use crate::storage::Db;
    use crate::vault::Vault;

    const H: i64 = 3_600_000;

    #[test]
    fn due_by_the_last_good_run() {
        let now = 100 * DAY_MS;
        assert!(due(None, 1, now));
        assert!(!due(None, 0, now));
        assert!(!due(Some(now - 23 * H), 1, now));
        assert!(due(Some(now - 24 * H + 20 * 60_000), 1, now));
        assert!(!due(Some(now - 6 * DAY_MS), 7, now));
        assert!(due(Some(now - 7 * DAY_MS), 7, now));
        assert!(!due(Some(now - 30 * DAY_MS), 0, now));
    }

    #[test]
    fn names_its_files_in_local_time() {
        assert_eq!(file_name((2026, 12, 4, 9, 5, 7)), "RoALT-auto-20261204-090507.roalt");
        assert!(is_auto(&file_name((2026, 12, 4, 9, 5, 7))));
    }

    #[test]
    fn prunes_only_its_own_files_oldest_first() {
        let names: Vec<String> = [
            "RoALT-auto-20261203-020000.roalt",
            "RoALT-backup-2026-01-01.roalt",
            "notes.roalt",
            "RoALT-auto-20261201-020000.roalt",
            "RoALT-auto-20261202-020000.roalt",
            "RoALT-auto-2026120-020000.roalt",
            "RoALT-auto-20261204-020000.roalt.tmp",
        ]
        .map(String::from)
        .to_vec();
        assert_eq!(to_prune(&names, 2), ["RoALT-auto-20261201-020000.roalt"]);
        assert_eq!(to_prune(&names, 1), ["RoALT-auto-20261201-020000.roalt", "RoALT-auto-20261202-020000.roalt"]);
        assert!(to_prune(&names, 5).is_empty());
    }

    #[test]
    fn the_password_survives_a_key_rotation() {
        let db = Db::open_in_memory().unwrap();
        let (v, _) = Vault::create().unwrap();
        db.set_setting_value(PASSWORD_KEY, Some(&hex::encode(v.encrypt(PASSWORD_AAD, b"backup password").unwrap()))).unwrap();
        let (new_key, new_rec) = v.prepare_master_rotation(Some("strong master password")).unwrap();
        let blob = hex::decode(db.setting_value(PASSWORD_KEY).unwrap().unwrap()).unwrap();
        let rotated = hex::encode(v.reencrypt_with_key(&new_key, PASSWORD_AAD, &blob).unwrap());
        db.commit_key_rotation(&new_rec, &[], &[], &[(PASSWORD_KEY, Some(rotated))]).unwrap();
        v.commit_rotation(new_key, VaultMode::Master);
        let reopened = Vault::open(&db.vault_record().unwrap().unwrap()).unwrap();
        reopened.unlock(&new_rec, "strong master password").unwrap();
        let stored = hex::decode(db.setting_value(PASSWORD_KEY).unwrap().unwrap()).unwrap();
        assert_eq!(reopened.decrypt_secret(PASSWORD_AAD, &stored).unwrap().expose(), "backup password");
    }
}
