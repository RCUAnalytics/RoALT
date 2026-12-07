use std::collections::{BTreeMap, BTreeSet};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager};

use crate::discord::{change_of, launched};
use crate::error::Result;
use crate::instances::Transition;
use crate::model::{ActivityEvent, ActivityKind, CrashKind, NightReport, NightRow};
use crate::storage::{Db, NewEvent};
use crate::App;

const AWAY_MIN_MS: i64 = 2 * 3_600_000;
const REPORT_DEFAULT_MS: i64 = 12 * 3_600_000;
const REPORT_SPAN_MS: i64 = 24 * 3_600_000;
const REPORT_MAX_ACCOUNTS: usize = 15;
const REPORT_DAY: &str = "report_day";
const REPORT_LAST_AT: &str = "report_last_at";

static MISSED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
static AWAY_FROM: Mutex<Option<i64>> = Mutex::new(None);
static PENDING: Mutex<Option<NightReport>> = Mutex::new(None);

pub fn record(app: &AppHandle, account_id: Option<i64>, instance_id: Option<&str>, kind: ActivityKind, detail: Option<&str>) {
    let e = NewEvent { at: crate::commands::now_ms(), account_id, instance_id, kind, detail };
    if let Err(err) = app.state::<App>().db.add_event(&e) {
        log::warn!("activity: could not record {}: {err}", kind.as_str());
    }
}

pub fn transitions(app: &AppHandle, moved: &[Transition]) {
    for t in moved {
        for (kind, detail) in kinds_of(t) {
            record(app, Some(t.after.account_id), Some(&t.after.id), kind, detail.as_deref());
        }
    }
}

fn kinds_of(t: &Transition) -> Vec<(ActivityKind, Option<String>)> {
    let mut out = Vec::new();
    if t.after.sign_in_problem && !t.before.sign_in_problem {
        out.push((ActivityKind::SignIn, t.after.note.clone()));
    }
    match change_of(t) {
        Some(CrashKind::Disconnect) => out.push((ActivityKind::Drop, t.reason.clone())),
        Some(CrashKind::Hang) => out.push((ActivityKind::Hang, None)),
        Some(_) => out.push((ActivityKind::Crash, t.reason.clone())),
        None if launched(t) => out.push((ActivityKind::Launch, t.after.place_id.map(|p| p.to_string()))),
        None => {}
    }
    out
}

pub fn afk_pressed(app: &AppHandle, instance_id: &str, pressed: bool) {
    let first = first_miss(&mut MISSED.lock().unwrap_or_else(|e| e.into_inner()), instance_id, pressed);
    if first {
        let account_id = app.state::<App>().tracker.get(instance_id).map(|i| i.account_id);
        record(app, account_id, Some(instance_id), ActivityKind::AfkMissed, None);
    }
}

fn first_miss(missed: &mut BTreeSet<String>, id: &str, pressed: bool) -> bool {
    if pressed {
        missed.remove(id);
        return false;
    }
    missed.insert(id.to_owned())
}

fn summarize(events: &[ActivityEvent]) -> Vec<NightRow> {
    let mut oldest_first: Vec<&ActivityEvent> = events.iter().collect();
    oldest_first.sort_by_key(|e| (e.at, e.id));
    let mut rows: BTreeMap<i64, NightRow> = BTreeMap::new();
    for e in oldest_first {
        let Some(account_id) = e.account_id else { continue };
        let r = rows.entry(account_id).or_insert_with(|| NightRow { account_id, ..NightRow::default() });
        match e.kind {
            ActivityKind::Drop => {
                r.drops += 1;
                r.last_reason.clone_from(&e.detail);
            }
            ActivityKind::Restart if e.detail.as_deref() == Some(CrashKind::Disconnect.as_str()) => {
                r.rejoined += 1;
                r.needs_you = false;
            }
            ActivityKind::Restart => {
                r.restarts += 1;
                r.needs_you = false;
            }
            ActivityKind::Launch => r.needs_you = false,
            ActivityKind::GaveUp | ActivityKind::Breaker => {
                r.gave_up += 1;
                r.needs_you = true;
            }
            ActivityKind::SignIn => {
                r.sign_in = true;
                r.needs_you = true;
            }
            _ => {}
        }
    }
    let mut out: Vec<NightRow> = rows.into_values().filter(|r| r.drops + r.rejoined + r.restarts + r.gave_up > 0 || r.sign_in).collect();
    out.sort_by_key(|r| !r.needs_you);
    out
}

pub fn report(db: &Db, from: i64, to: i64) -> Result<NightReport> {
    let events: Vec<ActivityEvent> = db.events(from)?.into_iter().filter(|e| e.at <= to).collect();
    Ok(NightReport { from, to, rows: summarize(&events) })
}

fn away_long(from: i64, now: i64) -> bool {
    now - from >= AWAY_MIN_MS
}

pub fn went_away(now: i64) {
    AWAY_FROM.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert(now);
}

pub fn came_back(app: &AppHandle, now: i64) {
    let Some(from) = AWAY_FROM.lock().unwrap_or_else(|e| e.into_inner()).take() else { return };
    if !away_long(from, now) {
        return;
    }
    let mut pending = PENDING.lock().unwrap_or_else(|e| e.into_inner());
    let from = pending.as_ref().map_or(from, |p| p.from.min(from));
    match report(&app.state::<App>().db, from, now) {
        Ok(r) if !r.rows.is_empty() => {
            *pending = Some(r);
            drop(pending);
            if let Err(e) = app.emit("app://away", ()) {
                log::debug!("activity: away not told to the page: {e}");
            }
        }
        Ok(_) => {}
        Err(e) => log::warn!("activity: away report not read: {e}"),
    }
}

pub fn pending() -> Option<NightReport> {
    PENDING.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

pub fn dismiss() {
    PENDING.lock().unwrap_or_else(|e| e.into_inner()).take();
}

fn clock(s: &str) -> Option<(u16, u16)> {
    let digits = s.len() == 5 && s.bytes().enumerate().all(|(i, b)| if i == 2 { b == b':' } else { b.is_ascii_digit() });
    let (h, m): (u16, u16) = (s.get(..2)?.parse().ok()?, s.get(3..)?.parse().ok()?);
    (digits && h < 24 && m < 60).then_some((h, m))
}

pub fn valid_clock(s: &str) -> bool {
    s.is_empty() || clock(s).is_some()
}

fn report_due(now: (u16, u16), at: &str, today: u32, sent_day: Option<u32>) -> bool {
    sent_day != Some(today) && clock(at).is_some_and(|at| now >= at)
}

pub fn queue_report(app: &AppHandle) {
    if let Err(e) = try_queue_report(app) {
        log::warn!("activity: night report not sent: {e}");
    }
}

fn try_queue_report(app: &AppHandle) -> Result<()> {
    let s = app.state::<App>();
    let at = s.db.settings()?.discord.report_at;
    if at.is_empty() {
        return Ok(());
    }
    let (y, mo, d, h, mi, _) = crate::cookie_export::local_now();
    let today = u32::from(y) * 10_000 + u32::from(mo) * 100 + u32::from(d);
    let sent_day = s.db.setting_value(REPORT_DAY)?.and_then(|d| d.parse().ok());
    if !report_due((h, mi), &at, today, sent_day) {
        return Ok(());
    }
    let now = crate::commands::now_ms();
    let last = s.db.setting_value(REPORT_LAST_AT)?.and_then(|t| t.parse().ok()).unwrap_or(now - REPORT_DEFAULT_MS);
    let r = report(&s.db, last.max(now - REPORT_SPAN_MS), now)?;
    let named: Vec<(String, &NightRow)> = r.rows.iter().filter_map(|row| Some((crate::discord::named(app, row.account_id)?, row))).collect();
    let sent = named.is_empty()
        || crate::discord::notify(
            app,
            crate::discord::Event::Report { lines: report_lines(r.from, &named), needs_you: named.iter().any(|(_, row)| row.needs_you) },
        );
    if sent {
        s.db.set_setting_value(REPORT_DAY, Some(&today.to_string()))?;
        s.db.set_setting_value(REPORT_LAST_AT, Some(&now.to_string()))?;
    }
    Ok(())
}

fn report_lines(from: i64, named: &[(String, &NightRow)]) -> Vec<String> {
    let mut lines = vec![format!("🌙 {}", tr!("Night report since {time}:", time = format!("<t:{}:t>", from / 1000)))];
    let shown = &named[..named.len().min(REPORT_MAX_ACCOUNTS)];
    lines.extend(shown.iter().map(|(name, row)| night_line(name, row)));
    if named.len() > shown.len() {
        lines.push(trn!(named.len() - shown.len(), "…and {n} more.", "…and {n} more."));
    }
    lines.extend(shown.iter().filter(|(_, row)| row.needs_you).map(|(name, _)| format!("⚠️ {}", tr!("{name} still needs you.", name = name))));
    lines
}

fn night_line(name: &str, r: &NightRow) -> String {
    let mut parts = Vec::new();
    if r.drops > 0 {
        let drops = trn!(r.drops, "{n} drop", "{n} drops");
        parts.push(match &r.last_reason {
            Some(why) => format!("{drops} ({})", crate::discord::reason_words(why)),
            None => drops,
        });
    }
    if r.rejoined > 0 {
        parts.push(trn!(r.rejoined, "{n} rejoin", "{n} rejoins"));
    }
    if r.restarts > 0 {
        parts.push(trn!(r.restarts, "{n} restart", "{n} restarts"));
    }
    if r.gave_up > 0 {
        parts.push(trn!(r.gave_up, "gave up {n} time", "gave up {n} times"));
    }
    if r.sign_in {
        parts.push(tr!("sign-in trouble"));
    }
    format!("**{name}**: {}", parts.join(", "))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Instance, InstanceState};

    fn inst(state: InstanceState) -> Instance {
        Instance { id: "i".into(), state, ..Instance::sample() }
    }

    fn moved(before: Instance, after: Instance, first_game: bool, reason: Option<&str>) -> Transition {
        Transition { before, after, first_game, reason: reason.map(Into::into) }
    }

    #[test]
    fn maps_drops_launches_and_sign_in_trouble() {
        use InstanceState::*;
        let reason = "Lost connection with reason : Error Code: 277";
        assert_eq!(kinds_of(&moved(inst(InGame), inst(Disconnected), false, Some(reason))), [(ActivityKind::Drop, Some(reason.into()))]);
        let game = Instance { place_id: Some(42), ..inst(InGame) };
        assert_eq!(kinds_of(&moved(inst(Joining), game, true, None)), [(ActivityKind::Launch, Some("42".into()))]);
        let trouble = Instance { sign_in_problem: true, note: Some("check".into()), ..inst(Starting) };
        assert_eq!(kinds_of(&moved(inst(Starting), trouble.clone(), false, None)), [(ActivityKind::SignIn, Some("check".into()))]);
        assert!(kinds_of(&moved(trouble.clone(), trouble, false, None)).is_empty());
        assert!(kinds_of(&moved(inst(InGame), inst(InGame), false, None)).is_empty());
    }

    #[test]
    fn a_miss_is_logged_once_until_a_good_press() {
        let mut set = BTreeSet::new();
        assert!(first_miss(&mut set, "a", false));
        assert!(!first_miss(&mut set, "a", false));
        assert!(first_miss(&mut set, "b", false));
        assert!(!first_miss(&mut set, "a", true));
        assert!(first_miss(&mut set, "a", false));
    }

    fn ev(id: i64, account: i64, kind: ActivityKind, detail: Option<&str>) -> ActivityEvent {
        ActivityEvent { id, at: id * 1000, account_id: Some(account), instance_id: None, kind, detail: detail.map(Into::into) }
    }

    #[test]
    fn summarizes_each_account() {
        use ActivityKind::*;
        assert!(summarize(&[]).is_empty());
        let mut events = vec![
            ev(1, 7, Drop, Some("first")),
            ev(2, 7, Restart, Some("disconnect")),
            ev(3, 7, Drop, Some("277")),
            ev(4, 7, Restart, Some("mem")),
            ev(5, 8, GaveUp, Some("no")),
            ev(6, 9, Breaker, Some("3/10 min")),
            ev(7, 9, Launch, Some("42")),
            ev(8, 10, Launch, None),
            ActivityEvent { account_id: None, ..ev(9, 0, Outage, Some("3")) },
        ];
        events.reverse();
        let rows = summarize(&events);
        assert_eq!(rows.len(), 3, "an account with only a launch is left out");
        assert_eq!(rows[0], NightRow { account_id: 8, gave_up: 1, needs_you: true, ..NightRow::default() });
        assert_eq!(rows[1], NightRow { account_id: 7, drops: 2, rejoined: 1, restarts: 1, last_reason: Some("277".into()), ..NightRow::default() });
        assert_eq!(rows[2], NightRow { account_id: 9, gave_up: 1, needs_you: false, ..NightRow::default() }, "a later launch clears it");
        let trouble = summarize(&[ev(1, 3, Restart, Some("crash")), ev(2, 3, SignIn, Some("check"))]);
        assert!(trouble[0].sign_in && trouble[0].needs_you);
    }

    #[test]
    fn away_counts_from_two_hours() {
        assert!(!away_long(0, AWAY_MIN_MS - 1));
        assert!(away_long(0, AWAY_MIN_MS));
    }

    #[test]
    fn clock_takes_only_hh_mm() {
        assert!(valid_clock(""));
        assert!(valid_clock("07:00"));
        assert!(valid_clock("23:59"));
        for bad in ["24:00", "7:00", "07:60", "+7:00", "07-00", "07:000", "ab:cd"] {
            assert!(!valid_clock(bad), "{bad}");
        }
    }

    #[test]
    fn report_is_due_once_a_day_after_its_hour() {
        assert!(!report_due((6, 59), "07:00", 20261205, None), "before the hour");
        assert!(report_due((7, 0), "07:00", 20261205, None));
        assert!(report_due((15, 30), "07:00", 20261205, Some(20261204)), "after it, not sent today");
        assert!(!report_due((15, 30), "07:00", 20261205, Some(20261205)), "sent today");
        assert!(!report_due((0, 10), "07:00", 20261206, Some(20261205)), "a new day, before the hour");
        assert!(!report_due((9, 0), "", 20261205, None), "off");
    }

    #[test]
    fn report_lines_cap_the_accounts_and_name_who_needs_you() {
        let row = NightRow { account_id: 1, drops: 2, rejoined: 2, last_reason: Some("Lost connection with reason : Error Code: 277".into()), ..NightRow::default() };
        let stuck = NightRow { account_id: 2, gave_up: 1, sign_in: true, needs_you: true, ..NightRow::default() };
        let mut named = vec![("Stuck".to_owned(), &stuck)];
        named.extend((0..16).map(|i| (format!("A{i}"), &row)));
        let lines = report_lines(3_600_000, &named);
        assert!(lines[0].contains("<t:3600:t>"));
        assert_eq!(lines[1], "**Stuck**: gave up 1 time, sign-in trouble");
        assert!(lines[2].starts_with("**A0**: 2 drops ("), "{}", lines[2]);
        assert!(lines[2].ends_with("), 2 rejoins"), "{}", lines[2]);
        assert_eq!(lines[16], "…and 2 more.");
        assert_eq!(lines[17], "⚠️ Stuck still needs you.");
        assert_eq!(lines.len(), 18);
    }
}
