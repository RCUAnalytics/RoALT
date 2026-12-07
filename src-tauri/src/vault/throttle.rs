use std::future::Future;
use std::time::Duration;

use tokio::sync::Mutex;

use crate::commands::now_ms;
use crate::error::{AppError, Result};
use crate::model::SecurityEventKind;
use crate::storage::Db;

const KEY: &str = "unlock_failures";
const FREE_TRIES: u32 = 3;
const MAX_WAIT: Duration = Duration::from_secs(300);

static TURN: Mutex<()> = Mutex::const_new(());

pub fn wait_for(failures: u32, last_ms: i64, now: i64) -> Option<Duration> {
    if failures < FREE_TRIES {
        return None;
    }
    let wait = (Duration::from_secs(2) * (1 << (failures - FREE_TRIES).min(8))).min(MAX_WAIT);
    let passed = Duration::from_millis((now - last_ms).max(0) as u64);
    wait.checked_sub(passed).filter(|left| !left.is_zero())
}

fn failures(db: &Db) -> Result<(u32, i64)> {
    let parse = |v: String| -> Option<(u32, i64)> {
        let (n, at) = v.split_once(',')?;
        Some((n.parse().ok()?, at.parse().ok()?))
    };
    Ok(db.setting_value(KEY)?.and_then(parse).unwrap_or((0, 0)))
}

pub async fn attempt<T>(db: &Db, check: impl Future<Output = Result<T>>) -> Result<(T, u32)> {
    let _turn = TURN.lock().await;
    let (n, last) = failures(db)?;
    if let Some(left) = wait_for(n, last, now_ms()) {
        return Err(AppError::Wait(tr!("Too many wrong tries. Try again in {seconds} s.", seconds = left.as_millis().div_ceil(1000))));
    }
    match check.await {
        Err(AppError::WrongPassword) => {
            db.set_setting_value(KEY, Some(&format!("{},{}", n + 1, now_ms())))?;
            record(db, SecurityEventKind::UnlockFailed, None, None);
            Err(AppError::WrongPassword)
        }
        Ok(v) => {
            if n > 0 && let Err(e) = db.set_setting_value(KEY, None) {
                log::warn!("vault: could not clear the wrong-try count: {e}");
            }
            Ok((v, n))
        }
        Err(e) => Err(e),
    }
}

pub fn record(db: &Db, kind: SecurityEventKind, account_id: Option<i64>, detail: Option<&str>) {
    if let Err(e) = db.add_security_event(kind, account_id, detail, now_ms()) {
        log::warn!("vault: could not log {}: {e}", kind.as_str());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_grow_after_three_free_tries() {
        let s = |secs| Some(Duration::from_secs(secs));
        assert_eq!([0, 1, 2].map(|n| wait_for(n, 1_000, 1_000)), [None; 3]);
        assert_eq!([3, 4, 5, 6].map(|n| wait_for(n, 0, 0)), [s(2), s(4), s(8), s(16)]);
        assert_eq!(wait_for(10, 0, 0), s(256));
        assert_eq!([11, 12, 40, u32::MAX].map(|n| wait_for(n, 0, 0)), [s(300); 4]);
        assert_eq!(wait_for(4, 0, 1_500), Some(Duration::from_millis(2_500)));
        assert_eq!(wait_for(4, 0, 4_000), None);
        assert_eq!(wait_for(4, 10_000, 0), s(4), "a clock set back waits the full time, no longer");
    }

    #[tokio::test]
    async fn wrong_tries_are_kept_and_a_right_one_clears_them() {
        let db = Db::open_in_memory().unwrap();
        for _ in 0..3 {
            assert!(matches!(attempt(&db, async { Err::<(), _>(AppError::WrongPassword) }).await, Err(AppError::WrongPassword)));
        }
        assert_eq!(failures(&db).unwrap().0, 3);
        assert!(matches!(attempt(&db, async { Ok(()) }).await, Err(AppError::Wait(_))), "the 4th waits, Argon2 not run");
        assert_eq!(failures(&db).unwrap().0, 3, "a refused try isn't counted");
        assert!(matches!(attempt(&db, async { Err::<(), _>(AppError::Locked) }).await, Err(AppError::Wait(_))));
        db.set_setting_value(KEY, Some("5,0")).unwrap();
        assert_eq!(attempt(&db, async { Ok(7) }).await.unwrap(), (7, 5));
        assert_eq!(failures(&db).unwrap(), (0, 0));
        assert_eq!(db.setting_value(KEY).unwrap(), None);
        let kinds: Vec<_> = db.security_events().unwrap().into_iter().map(|e| e.kind).collect();
        assert_eq!(kinds, [SecurityEventKind::UnlockFailed; 3]);
        assert!(matches!(attempt(&db, async { Err::<(), _>(AppError::Locked) }).await, Err(AppError::Locked)));
        assert_eq!(failures(&db).unwrap().0, 0, "only a wrong password counts");
    }
}
