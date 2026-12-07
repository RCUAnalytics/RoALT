// Roblox has no per-client frame cap that can be set without touching the client: a CPU cap is what lowers its load.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

static RELEASED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob, JOB_OBJECT_CPU_RATE_CONTROL, JOB_OBJECT_CPU_RATE_CONTROL_ENABLE,
    JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP, JOBOBJECT_CPU_RATE_CONTROL_INFORMATION, JOBOBJECT_CPU_RATE_CONTROL_INFORMATION_0,
    JobObjectCpuRateControlInformation, SetInformationJobObject,
};
use windows::Win32::System::ProcessStatus::K32EmptyWorkingSet;
use windows::Win32::System::SystemInformation::{CpuSetInformation, GetSystemCpuSetInformation, SYSTEM_CPU_SET_INFORMATION};
use windows::Win32::System::Threading::{
    BELOW_NORMAL_PRIORITY_CLASS, GetProcessAffinityMask, MEMORY_PRIORITY_INFORMATION, MEMORY_PRIORITY_NORMAL, MEMORY_PRIORITY_VERY_LOW, SetProcessAffinityMask, NORMAL_PRIORITY_CLASS,
    PROCESS_ACCESS_RIGHTS, PROCESS_POWER_THROTTLING_CURRENT_VERSION, PROCESS_POWER_THROTTLING_EXECUTION_SPEED, PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION,
    PROCESS_POWER_THROTTLING_STATE, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_INFORMATION, PROCESS_SET_QUOTA, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
    ProcessMemoryPriority, ProcessPowerThrottling, SetPriorityClass, SetProcessInformation,
};
use windows::core::{BOOL, Owned, PCWSTR};

use super::process::{open, started};
use crate::error::{AppError, Result};
use crate::model::{Limits, Settings};

#[link(name = "gdi32")]
unsafe extern "system" {
    fn D3DKMTSetProcessSchedulingPriorityClass(process: HANDLE, priority: i32) -> i32;
    #[cfg(test)]
    fn D3DKMTGetProcessSchedulingPriorityClass(process: HANDLE, priority: *mut i32) -> i32;
}
const GPU_BELOW_NORMAL: i32 = 1;
const GPU_NORMAL: i32 = 2;

const FIRST_TRIM: Duration = Duration::from_secs(120);
const REBOUND: Duration = Duration::from_secs(60);
const LOOK: Duration = Duration::from_secs(10);
const SETTLE: Duration = Duration::from_secs(60);
const STEADY_MB: u64 = 25;
const TRIM_GAP: Duration = Duration::from_secs(120);
const GROWTH_MB: u64 = 150;
const BUDGET: u32 = 75;
const FLOOR: u32 = 25;
const TRIM_RETRY: Duration = Duration::from_secs(60);
const TRIM_FOLLOW_SECS: [u64; 3] = [10, 60, 300];
const GONE_FOR: Duration = Duration::from_secs(300);

struct TrimFollow {
    why: &'static str,
    pid: u32,
    t0: u64,
    at: Instant,
    done: usize,
}

fn memory_line(r: &super::metrics::Reading) -> String {
    format!("working set {} MB, private working set {} MB, commit {} MB", r.working_set >> 20, r.memory >> 20, r.private >> 20)
}

pub(crate) struct Job(Owned<HANDLE>);
// SAFETY: a job handle may be used from any thread; it is only used under the Limiter's lock.
unsafe impl Send for Job {}

struct Applied {
    pid: u32,
    t0: u64,
    job: Option<Job>,
    limits: Limits,
    next_trim: Instant,
    last_trim: Option<Instant>,
    baseline: Option<u64>,
    steady: Option<(Instant, u64)>,
    look_at: Instant,
    gap: Duration,
    regrew: bool,
    failed: Option<Limits>,
    cap_failed: bool,
    changed: Option<Instant>,
    trimmed_at: Option<Instant>,
}

impl Applied {
    fn new(pid: u32, t0: u64) -> Applied {
        let now = Instant::now();
        Applied {
            pid,
            t0,
            job: None,
            limits: Limits::default(),
            next_trim: now,
            last_trim: None,
            baseline: None,
            steady: None,
            look_at: now,
            gap: TRIM_GAP,
            regrew: false,
            failed: None,
            cap_failed: false,
            changed: None,
            trimmed_at: None,
        }
    }

    fn trimmed(&mut self, now: Instant, every: u32) {
        self.next_trim = now + Duration::from_secs(u64::from(every) * 60);
        self.last_trim = Some(now);
        self.look_at = now + REBOUND;
        self.forget_memory();
        self.regrew = false;
    }

    fn forget_memory(&mut self) {
        self.baseline = None;
        self.steady = None;
    }

    fn set_job_cap(&mut self, cap: Option<u8>) -> Result<()> {
        if let Some(job) = &self.job {
            return set_cap(job, cap);
        }
        let (pid, t0) = (self.pid, self.t0);
        let h = client(pid, t0, PROCESS_SET_QUOTA | PROCESS_TERMINATE)?;
        let job = new_job()?;
        set_cap(&job, cap)?;
        // SAFETY: both handles are live; the process handle closes on drop.
        unsafe { AssignProcessToJobObject(*job.0, *h) }.map_err(|e| failed(pid, e))?;
        self.job = Some(job);
        Ok(())
    }
}

pub struct Limiter {
    applied: Mutex<HashMap<String, Applied>>,
    free: Mutex<(Vec<String>, Option<u32>)>,
    follows: Mutex<Vec<TrimFollow>>,
    old_jobs: Mutex<Vec<u32>>,
    gone: Mutex<HashMap<String, (Instant, String)>>,
}

impl Limiter {
    pub fn new() -> Limiter {
        Limiter {
            applied: Mutex::new(HashMap::new()),
            free: Mutex::new((Vec::new(), None)),
            follows: Mutex::new(Vec::new()),
            old_jobs: Mutex::new(Vec::new()),
            gone: Mutex::new(HashMap::new()),
        }
    }

    pub fn mark_old_job(&self, pid: u32) {
        self.old_jobs.lock().unwrap_or_else(|e| e.into_inner()).push(pid);
    }

    pub fn at_end(&self, id: &str, pid: u32) -> String {
        if let Some((_, s)) = self.gone.lock().unwrap_or_else(|e| e.into_inner()).remove(id) {
            return s;
        }
        let map = self.applied.lock().unwrap_or_else(|e| e.into_inner());
        self.summary_of(id, pid, map.get(id), Instant::now())
    }

    fn summary_of(&self, id: &str, pid: u32, a: Option<&Applied>, now: Instant) -> String {
        let old_job = self.old_jobs.lock().unwrap_or_else(|e| e.into_inner()).contains(&pid);
        let free = {
            let f = self.free.lock().unwrap_or_else(|e| e.into_inner());
            f.1 == Some(pid) || f.0.iter().any(|x| x == id)
        };
        summary(a, old_job, free, now)
    }

    pub fn logged_trim(&self, why: &'static str, pid: u32, t0: u64) -> Result<(u64, u64)> {
        let read = || super::metrics::read(pid, t0);
        let before = read();
        trim(pid, t0).inspect_err(|e| log::warn!("trim of client {pid} ({why}) failed: {e}"))?;
        if let Some(a) = self.applied.lock().unwrap_or_else(|e| e.into_inner()).values_mut().find(|a| (a.pid, a.t0) == (pid, t0)) {
            a.trimmed_at = Some(Instant::now());
        }
        let after = read();
        let line = |r: &Option<super::metrics::Reading>| r.as_ref().map_or_else(|| "unreadable".to_owned(), memory_line);
        log::info!("trim of client {pid} ({why}): before: {}; right after: {}", line(&before), line(&after));
        self.follows.lock().unwrap_or_else(|e| e.into_inner()).push(TrimFollow { why, pid, t0, at: Instant::now(), done: 0 });
        let mb = |r: Option<super::metrics::Reading>| r.map_or(0, |r| r.memory >> 20);
        Ok((mb(before), mb(after)))
    }

    fn follow_trims(&self, now: Instant, read: impl Fn(u32, u64) -> Option<super::metrics::Reading>) {
        self.follows.lock().unwrap_or_else(|e| e.into_inner()).retain_mut(|f| {
            let secs = TRIM_FOLLOW_SECS[f.done];
            if now < f.at + Duration::from_secs(secs) {
                return true;
            }
            let Some(r) = read(f.pid, f.t0) else { return false };
            log::info!("trim of client {} ({}): {secs} s later: {}", f.pid, f.why, memory_line(&r));
            f.done += 1;
            f.done < TRIM_FOLLOW_SECS.len()
        });
    }

    fn trim_failed(&self, pid: u32, t0: u64, now: Instant) {
        let mut map = self.applied.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(a) = map.values_mut().find(|a| (a.pid, a.t0) == (pid, t0)) {
            a.next_trim = now + TRIM_RETRY;
        }
    }

    pub fn in_force(&self) -> Vec<(String, Limits)> {
        self.applied.lock().unwrap_or_else(|e| e.into_inner()).iter().map(|(id, a)| (id.clone(), a.limits)).collect()
    }

    pub fn apply(&self, id: &str, pid: u32, t0: u64, limits: Limits) -> Result<()> {
        let mut map = self.applied.lock().unwrap_or_else(|e| e.into_inner());
        let a = map.entry(id.to_owned()).or_insert_with(|| Applied::new(pid, t0));
        if (a.pid, a.t0) != (pid, t0) {
            *a = Applied::new(pid, t0);
        }
        let mut r = Ok(());
        if limits.cpu_cap.is_none() {
            a.cap_failed = false;
        }
        if (limits.cpu_cap, limits.eco, limits.affinity) != (a.limits.cpu_cap, a.limits.eco, a.limits.affinity) {
            a.changed = Some(Instant::now());
        }
        if limits.cpu_cap != a.limits.cpu_cap {
            let done = a.set_job_cap(limits.cpu_cap);
            a.cap_failed = done.is_err();
            if done.is_ok() {
                a.limits.cpu_cap = limits.cpu_cap;
            }
            r = r.and(done);
        }
        if limits.eco != a.limits.eco {
            let done = set_eco(pid, t0, limits.eco);
            if done.is_ok() {
                a.limits.eco = limits.eco;
            }
            r = r.and(done);
        }
        if limits.affinity != a.limits.affinity {
            let done = set_affinity(pid, t0, limits.affinity);
            if done.is_ok() {
                a.limits.affinity = limits.affinity;
            }
            r = r.and(done);
        }
        if limits.trim_every_min != a.limits.trim_every_min {
            let now = Instant::now();
            a.limits.trim_every_min = limits.trim_every_min;
            a.next_trim = next_trim(now, a.last_trim, limits.trim_every_min);
        }
        r
    }

    pub fn uncapped(&self) -> Vec<String> {
        self.applied.lock().unwrap_or_else(|e| e.into_inner()).iter().filter(|(_, a)| a.cap_failed).map(|(id, _)| id.clone()).collect()
    }

    fn due_trim(&self, now: Instant) -> Option<(u32, u64)> {
        let mut map = self.applied.lock().unwrap_or_else(|e| e.into_inner());
        map.values_mut().find_map(|a| {
            let m = a.limits.trim_every_min.filter(|&m| m > 0 && now >= a.next_trim)?;
            if !a.regrew {
                a.gap = TRIM_GAP;
            }
            a.trimmed(now, m);
            Some((a.pid, a.t0))
        })
    }

    fn grown_trim(&self, now: Instant, free: impl Fn(&str, u32) -> bool, read: impl Fn(u32, u64) -> Option<u64>) -> Option<(u32, u64)> {
        let mut map = self.applied.lock().unwrap_or_else(|e| e.into_inner());
        for (id, a) in map.iter_mut() {
            let (Some(m), Some(last)) = (a.limits.trim_every_min.filter(|&m| m > 0), a.last_trim) else { continue };
            if free(id, a.pid) {
                a.forget_memory();
                a.look_at = now + FIRST_TRIM;
                continue;
            }
            if now < a.look_at {
                continue;
            }
            a.look_at = now + LOOK;
            let Some(memory) = read(a.pid, a.t0) else { continue };
            let steady = |base: u64| memory.abs_diff(base) <= (base / 20).max(STEADY_MB * 1024 * 1024);
            match a.baseline {
                Some(base) if grew(memory, base) => {
                    if now >= last + a.gap {
                        a.gap = (a.gap * 2).min(Duration::from_secs(u64::from(m) * 60));
                        a.trimmed(now, m);
                        return Some((a.pid, a.t0));
                    }
                    a.regrew = true;
                }
                Some(base) if memory < base && !steady(base) => a.forget_memory(),
                Some(_) => {}
                None => match a.steady {
                    Some((since, from)) if steady(from) => {
                        if now >= since + SETTLE {
                            a.baseline = Some(memory);
                        }
                    }
                    _ => a.steady = Some((now, memory)),
                },
            }
        }
        None
    }

    fn note_free(&self, ids: &[String], front: Option<u32>) {
        *self.free.lock().unwrap_or_else(|e| e.into_inner()) = (ids.to_vec(), front);
    }

    pub fn release_all(&self) {
        RELEASED.store(true, std::sync::atomic::Ordering::Relaxed);
        let applied = std::mem::take(&mut *self.applied.lock().unwrap_or_else(|e| e.into_inner()));
        for (id, a) in applied {
            let mut r = Ok(());
            if let Some(job) = a.job.as_ref().filter(|_| a.limits.cpu_cap.is_some()) {
                r = r.and(set_cap(job, None).inspect_err(|e| log::debug!("instance {id}: CPU cap not taken off: {e}")));
            }
            if a.limits.eco {
                r = r.and(set_eco(a.pid, a.t0, false).inspect_err(|e| log::debug!("instance {id}: efficiency mode not taken off: {e}")));
            }
            if a.limits.affinity.is_some() {
                r = r.and(set_affinity(a.pid, a.t0, None).inspect_err(|e| log::debug!("instance {id}: cores not given back: {e}")));
            }
            if let Err(e) = r {
                log::warn!("could not take the limits off instance {id}: {e}");
            }
        }
    }

    pub fn sync(&self, clients: &[(String, u32, u64, Limits)]) {
        if RELEASED.load(std::sync::atomic::Ordering::Relaxed) {
            return;
        }
        let now = Instant::now();
        {
            let mut map = self.applied.lock().unwrap_or_else(|e| e.into_inner());
            let running = |id: &str| clients.iter().any(|c| c.0 == id);
            let mut gone = self.gone.lock().unwrap_or_else(|e| e.into_inner());
            gone.retain(|_, (at, _)| now.saturating_duration_since(*at) < GONE_FOR);
            for (id, a) in map.iter().filter(|(id, _)| !running(id)) {
                gone.insert(id.clone(), (now, self.summary_of(id, a.pid, Some(a), now)));
            }
            drop(gone);
            map.retain(|id, _| running(id));
        }
        self.old_jobs.lock().unwrap_or_else(|e| e.into_inner()).retain(|pid| clients.iter().any(|c| c.1 == *pid));
        for (id, pid, t0, limits) in clients {
            let failed = {
                let map = self.applied.lock().unwrap_or_else(|e| e.into_inner());
                map.get(id).is_some_and(|a| a.pid == *pid && a.failed == Some(*limits))
            };
            if failed {
                continue;
            }
            let r = self.apply(id, *pid, *t0, *limits);
            if let Err(e) = &r {
                log::warn!("could not apply limits to instance {id}: {e}");
            }
            if let Some(a) = self.applied.lock().unwrap_or_else(|e| e.into_inner()).get_mut(id) {
                a.failed = r.is_err().then_some(*limits);
            }
        }
        let free = self.free.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let is_free = |id: &str, pid: u32| free.1 == Some(pid) || free.0.iter().any(|f| f == id);
        if let Some((pid, t0)) = self.due_trim(now).or_else(|| self.grown_trim(now, is_free, |pid, t0| super::metrics::read(pid, t0).map(|r| r.memory)))
            && self.logged_trim("scheduled", pid, t0).is_err()
        {
            self.trim_failed(pid, t0, now);
        }
        self.follow_trims(now, super::metrics::read);
    }
}

// A cap can't be reset: Windows can't reach a process's job without the handle that went with the old
// RoALT, and being in a job doesn't prove a cap (one taken off leaves its job behind).
pub fn reset_followed(pid: u32, t0: u64) -> bool {
    if let Err(e) = set_eco(pid, t0, false).and_then(|()| set_affinity(pid, t0, None)) {
        log::warn!("could not reset the limits of client {pid}: {e}");
    }
    let Ok(h) = client(pid, t0, PROCESS_QUERY_LIMITED_INFORMATION) else { return false };
    let mut inside = BOOL(0);
    // SAFETY: `h` is live; `inside` is a local.
    let inside = unsafe { IsProcessInJob(*h, None, &mut inside) }.is_ok() && inside.as_bool();
    if inside {
        log::info!("client {pid} is already in a job: a CPU cap from before RoALT restarted may stay on until it closes");
    }
    inside
}

fn summary(a: Option<&Applied>, old_job: bool, free: bool, now: Instant) -> String {
    let ago = |t: Option<Instant>| t.map_or_else(|| "never".to_owned(), |t| format!("{} s before", now.saturating_duration_since(t).as_secs()));
    let l = a.map(|a| a.limits).unwrap_or_default();
    format!(
        "CPU cap {}, efficiency mode {}, cores {}, trim every {}; limits last set {}, last trimmed {}; in a job from before a RoALT restart: {old_job}; in front or played: {free}",
        l.cpu_cap.map_or_else(|| "none".to_owned(), |c| format!("{c} %")),
        if l.eco { "on" } else { "off" },
        l.affinity.map_or_else(|| "all".to_owned(), |m| format!("{m:#x}")),
        l.trim_every_min.filter(|&m| m > 0).map_or_else(|| "off".to_owned(), |m| format!("{m} min")),
        ago(a.and_then(|a| a.changed)),
        ago(a.and_then(|a| a.trimmed_at)),
    )
}

pub fn played(s: &crate::App) -> Vec<i64> {
    s.db.full_quality_accounts().unwrap_or_else(|e| {
        log::debug!("could not read the Full quality accounts: {e}");
        Vec::new()
    })
}

pub fn plan_now(s: &crate::App, v: &Settings, clients: &[(String, u32, u64, Limits)], throttled: &[String]) -> Vec<(String, u32, u64, Limits)> {
    let full_quality = played(s);
    let free = s.tracker.free(&full_quality, crate::commands::now_ms());
    let front = super::process::foreground_pid();
    s.limiter.note_free(&free, front);
    let profiles = s.db.account_profiles().unwrap_or_else(|e| {
        log::debug!("could not read the accounts' profiles: {e}");
        HashMap::new()
    });
    let rules = s.db.game_rules().unwrap_or_else(|e| {
        log::debug!("could not read the game rules: {e}");
        HashMap::new()
    });
    let own = clients
        .iter()
        .filter_map(|c| {
            let i = s.tracker.get(&c.0)?;
            let (rule, p) = (i.universe_id.and_then(|u| rules.get(&u)).map(|r| &r.profile), profiles.get(&i.account_id));
            (rule.is_some() || p.is_some()).then(|| (c.0.clone(), crate::performance::layered(v, rule, p).into_owned()))
        })
        .collect();
    let shield = v.load_shield && s.tracker.first_loading(crate::commands::now_ms());
    plan(clients, v, front, crate::commands::cores(), throttled, &free, &s.limiter.uncapped(), &own, shield)
}

#[allow(clippy::too_many_arguments)]
pub fn plan(
    clients: &[(String, u32, u64, Limits)],
    v: &Settings,
    foreground: Option<u32>,
    cores: u32,
    throttled: &[String],
    free: &[String],
    uncapped: &[String],
    own: &HashMap<String, Settings>,
    shield: bool,
) -> Vec<(String, u32, u64, Limits)> {
    let n = clients.len() as u32;
    let fair = v.fair_cap.then(|| fair_cap(n, cores));
    clients
        .iter()
        .enumerate()
        .map(|(i, (id, pid, t0, manual))| {
            let i = i as u32;
            let share = match v.auto_spread && n > 1 {
                true if uncapped.contains(id) => Some(pin(i, n, cores)),
                true => share(i, n, cores),
                false => None,
            };
            let is_free = foreground == Some(*pid) || free.contains(id);
            let mut l = effective(*manual, is_free, own.get(id).unwrap_or(v), share, fair);
            if v.mem_throttle.mb > 0 && throttled.contains(id) {
                l.cpu_cap = Some(throttle_cap(l.cpu_cap, v.mem_throttle.cpu_cap));
            }
            if shield && !is_free && manual.cpu_cap.is_none() {
                l.cpu_cap = Some(throttle_cap(l.cpu_cap, shield_cap(n, cores)));
            }
            (id.clone(), *pid, *t0, l)
        })
        .collect()
}

pub fn effective(manual: Limits, free: bool, v: &Settings, share: Option<u64>, fair: Option<u8>) -> Limits {
    if free {
        return manual;
    }
    let bg = if v.adaptive.enabled { v.adaptive.background } else { Limits::default() };
    let mut l = Limits {
        cpu_cap: manual.cpu_cap.or(bg.cpu_cap),
        eco: manual.eco || bg.eco,
        affinity: manual.affinity.or(bg.affinity),
        trim_every_min: manual.trim_every_min.or(bg.trim_every_min),
    };
    if l.trim_every_min.is_none() && v.trim_every_min > 0 {
        l.trim_every_min = Some(v.trim_every_min);
    }
    if l.affinity.is_none() {
        l.affinity = share;
    }
    if let Some(f) = fair.filter(|_| manual.cpu_cap.is_none()) {
        l.cpu_cap = Some(throttle_cap(l.cpu_cap, f));
    }
    l
}

pub fn throttle_cap(own: Option<u8>, throttle: u8) -> u8 {
    own.map_or(throttle, |c| c.min(throttle))
}

pub fn fair_cap(n: u32, cores: u32) -> u8 {
    (BUDGET / n.max(1)).max(FLOOR.div_ceil(cores.max(1))).clamp(1, 100) as u8
}

pub fn shield_cap(n: u32, cores: u32) -> u8 {
    fair_cap(n.saturating_mul(2), cores)
}

fn next_trim(now: Instant, last: Option<Instant>, every: Option<u32>) -> Instant {
    let settled = now + FIRST_TRIM;
    match (last, every) {
        (Some(t), Some(m)) => settled.max(t + Duration::from_secs(u64::from(m) * 60)),
        _ => settled,
    }
}

fn grew(memory: u64, base: u64) -> bool {
    memory > base + (base / 4).max(GROWTH_MB * 1024 * 1024)
}

pub fn spread(i: u32, n: u32, cores: u32) -> Option<u64> {
    (n.saturating_mul(2) <= cores.clamp(1, 64)).then(|| pin(i, n, cores))
}

fn pin(i: u32, n: u32, cores: u32) -> u64 {
    let cores = cores.clamp(1, 64);
    if n >= cores {
        return 1 << (i % cores);
    }
    (0..cores).filter(|c| c % n == i % n).fold(0, |m, c| m | 1 << c)
}

struct Lp {
    index: u32,
    core: u8,
    class: u8,
}

fn topology() -> &'static Option<Vec<Lp>> {
    static TOPOLOGY: OnceLock<Option<Vec<Lp>>> = OnceLock::new();
    TOPOLOGY.get_or_init(|| {
        let mut len = 0u32;
        let _ = unsafe { GetSystemCpuSetInformation(None, 0, &mut len, None, None) };
        let mut buf = vec![0u8; len as usize];
        if !unsafe { GetSystemCpuSetInformation(Some(buf.as_mut_ptr().cast()), len, &mut len, None, None) }.as_bool() {
            return None;
        }
        let mut lps = Vec::new();
        let mut off = 0;
        while off + size_of::<SYSTEM_CPU_SET_INFORMATION>() <= (len as usize).min(buf.len()) {
            let e = unsafe { buf.as_ptr().add(off).cast::<SYSTEM_CPU_SET_INFORMATION>().read_unaligned() };
            if e.Size == 0 {
                break;
            }
            off += e.Size as usize;
            let c = unsafe { e.Anonymous.CpuSet };
            if e.Type == CpuSetInformation && c.Group == 0 && c.LogicalProcessorIndex < 64 {
                lps.push(Lp { index: c.LogicalProcessorIndex.into(), core: c.CoreIndex, class: c.EfficiencyClass });
            }
        }
        lps.iter().any(|l| l.class != lps[0].class).then_some(lps)
    })
}

pub fn efficiency_classes() -> Vec<u8> {
    let Some(t) = topology() else { return Vec::new() };
    let mut classes = vec![0; t.iter().map(|l| l.index as usize + 1).max().unwrap_or(0)];
    for l in t {
        classes[l.index as usize] = l.class;
    }
    classes
}

fn hybrid_order(lps: &[Lp]) -> (Vec<u32>, usize) {
    let e = lps.iter().map(|l| l.class).min().unwrap_or(0);
    let mut by_index: Vec<&Lp> = lps.iter().collect();
    by_index.sort_by_key(|l| l.index);
    let mut seen = std::collections::HashSet::new();
    let mut ranked: Vec<(u8, u32)> = by_index
        .iter()
        .map(|l| (if l.class == e { 0 } else if seen.insert(l.core) { 1 } else { 2 }, l.index))
        .collect();
    ranked.sort();
    let e_count = ranked.iter().filter(|r| r.0 == 0).count();
    (ranked.into_iter().map(|(_, i)| i).collect(), e_count)
}

fn spread_on(i: u32, n: u32, order: &[u32], e_count: usize) -> Option<u64> {
    let two = n.saturating_mul(2) as usize;
    (two <= order.len()).then(|| {
        order.iter().take(two.max(e_count)).enumerate().filter(|(j, _)| *j as u32 % n == i % n).fold(0, |m, (_, &c)| m | 1 << c)
    })
}

fn share(i: u32, n: u32, cores: u32) -> Option<u64> {
    match topology().as_deref().filter(|t| t.len() == cores as usize) {
        Some(t) => {
            let (order, e_count) = hybrid_order(t);
            spread_on(i, n, &order, e_count)
        }
        None => spread(i, n, cores),
    }
}

pub fn clamp_affinity(mask: u64, system: u64) -> Option<u64> {
    Some(mask & system).filter(|&m| m != 0)
}

pub fn trim(pid: u32, t0: u64) -> Result<()> {
    let h = client(pid, t0, PROCESS_SET_QUOTA)?;
    // SAFETY: `h` is live with PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION.
    unsafe { K32EmptyWorkingSet(*h) }
        .ok()
        .map_err(|e| AppError::Internal(tr!("Could not trim Roblox (process {pid}): {why}", pid = pid, why = e.message())))
}

fn set_affinity(pid: u32, t0: u64, mask: Option<u64>) -> Result<()> {
    let h = client(pid, t0, PROCESS_SET_INFORMATION)?;
    let (mut own, mut system) = (0usize, 0usize);
    // SAFETY: `h` is live with PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION; the out pointers are locals.
    unsafe { GetProcessAffinityMask(*h, &mut own, &mut system) }.map_err(|e| failed(pid, e))?;
    let mask = match mask {
        Some(m) => clamp_affinity(m, system as u64).ok_or_else(|| AppError::Invalid(tr!("None of those CPU cores exist here.")))?,
        None => system as u64,
    };
    // SAFETY: as above; `mask` is a subset of the system mask.
    unsafe { SetProcessAffinityMask(*h, mask as usize) }.map_err(|e| failed(pid, e))
}

pub(crate) fn new_job() -> Result<Job> {
    // SAFETY: default security, no name; Owned closes the handle on drop.
    unsafe { CreateJobObjectW(None, PCWSTR::null()) }.map(|h| Job(unsafe { Owned::new(h) })).map_err(|e| AppError::Internal(e.message()))
}

fn set_cap(job: &Job, cap: Option<u8>) -> Result<()> {
    let info = JOBOBJECT_CPU_RATE_CONTROL_INFORMATION {
        ControlFlags: match cap {
            Some(_) => JOB_OBJECT_CPU_RATE_CONTROL_ENABLE | JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP,
            None => JOB_OBJECT_CPU_RATE_CONTROL(0),
        },
        // In 1/100 of a percent of all processors.
        Anonymous: JOBOBJECT_CPU_RATE_CONTROL_INFORMATION_0 { CpuRate: u32::from(cap.unwrap_or(100)) * 100 },
    };
    // SAFETY: `info` is a local of the size passed.
    unsafe {
        SetInformationJobObject(
            *job.0,
            JobObjectCpuRateControlInformation,
            (&raw const info).cast(),
            size_of::<JOBOBJECT_CPU_RATE_CONTROL_INFORMATION>() as u32,
        )
    }
    .map_err(|e| AppError::Internal(tr!("Could not set the CPU limit: {why}", why = e.message())))
}

// A control mask of 0 is the documented way back to what the system manages.
fn set_eco(pid: u32, t0: u64, on: bool) -> Result<()> {
    let h = client(pid, t0, PROCESS_SET_INFORMATION)?;
    let throttling = |mask: u32| {
        let state = PROCESS_POWER_THROTTLING_STATE { Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION, ControlMask: mask, StateMask: mask };
        // SAFETY: `h` is live with PROCESS_SET_INFORMATION; `state` is a local of the size passed.
        unsafe { SetProcessInformation(*h, ProcessPowerThrottling, (&raw const state).cast(), size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32) }
    };
    let memory = MEMORY_PRIORITY_INFORMATION { MemoryPriority: if on { MEMORY_PRIORITY_VERY_LOW } else { MEMORY_PRIORITY_NORMAL } };
    // SAFETY: as above, for `memory`.
    let memory = unsafe { SetProcessInformation(*h, ProcessMemoryPriority, (&raw const memory).cast(), size_of::<MEMORY_PRIORITY_INFORMATION>() as u32) };
    match memory {
        Err(e) if on => return Err(failed(pid, e)),
        Err(e) => log::warn!("process {pid}: memory priority not put back: {e}"),
        Ok(()) => {}
    }
    // In one call: each replaces both masks of the one before.
    let done = match on {
        true => throttling(PROCESS_POWER_THROTTLING_EXECUTION_SPEED | PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION).or_else(|e| {
            log::debug!("process {pid}: timer resolution requests not ignored: {e}");
            throttling(PROCESS_POWER_THROTTLING_EXECUTION_SPEED)
        }),
        false => throttling(0),
    };
    done.map_err(|e| failed(pid, e))?;
    // SAFETY: as above.
    unsafe { SetPriorityClass(*h, if on { BELOW_NORMAL_PRIORITY_CLASS } else { NORMAL_PRIORITY_CLASS }) }.map_err(|e| failed(pid, e))?;
    let st = unsafe { D3DKMTSetProcessSchedulingPriorityClass(*h, if on { GPU_BELOW_NORMAL } else { GPU_NORMAL }) };
    if st < 0 {
        log::debug!("process {pid}: GPU priority not set: {st:#x}");
    }
    Ok(())
}

fn client(pid: u32, t0: u64, rights: PROCESS_ACCESS_RIGHTS) -> Result<Owned<HANDLE>> {
    let h = open(pid, rights | PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE)
        .ok_or_else(|| AppError::Internal(tr!("Could not reach Roblox (process {pid}).", pid = pid)))?;
    if started(*h) != Some(t0) {
        return Err(AppError::Invalid(tr!("That client has closed.")));
    }
    Ok(h)
}

fn failed(pid: u32, e: windows::core::Error) -> AppError {
    AppError::Internal(tr!("Could not limit Roblox (process {pid}): {why}", pid = pid, why = e.message()))
}

#[cfg(test)]
mod tests {
    use std::os::windows::process::CommandExt;
    use std::process::{Child, Command, Stdio};

    use windows::Win32::Foundation::E_INVALIDARG;
    use windows::Win32::System::Threading::GetProcessInformation;

    use super::*;
    use crate::instances::process::start_time;

    fn ping() -> (Child, u32, u64) {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        let child = Command::new(std::path::Path::new(&root).join(r"System32\PING.EXE"))
            .args(["-n", "30", "127.0.0.1"])
            .stdout(Stdio::null())
            .creation_flags(0x0800_0000)
            .spawn()
            .unwrap();
        let (pid, t0) = (child.id(), start_time(child.id()).unwrap());
        (child, pid, t0)
    }

    #[test]
    fn caps_and_frees_a_process() {
        let (mut child, pid, t0) = ping();
        let l = Limiter::new();
        let capped = Limits { cpu_cap: Some(15), eco: true, ..Limits::default() };
        l.apply("i", pid, t0, capped).unwrap();
        l.apply("i", pid, t0, Limits { cpu_cap: Some(50), ..Limits::default() }).unwrap();
        l.apply("i", pid, t0, Limits { affinity: Some(1), trim_every_min: Some(5), ..Limits::default() }).unwrap();
        assert_eq!(affinity(pid), 1);
        trim(pid, t0).unwrap();
        assert!(trim(pid, t0 - 10).is_err(), "a reused pid must not be trimmed");
        l.apply("i", pid, t0, Limits::default()).unwrap();
        assert_eq!(affinity(pid), system(), "back to every core");
        if system().count_ones() < 64 {
            assert!(set_affinity(pid, t0, Some(1 << 63)).is_err(), "only cores that don't exist");
        }
        assert!(l.apply("j", pid, t0 - 10, capped).is_err(), "a reused pid must not be limited");
        l.sync(&[]);
        assert!(l.applied.lock().unwrap().is_empty());
        l.apply("i", pid, t0, Limits { cpu_cap: Some(15), eco: true, affinity: Some(1), ..Limits::default() }).unwrap();
        l.release_all();
        assert_eq!(affinity(pid), system(), "every core again at exit");
        assert!(l.applied.lock().unwrap().is_empty());
        child.kill().unwrap();
        child.wait().unwrap();
    }

    fn system() -> u64 {
        let (mut own, mut system) = (0usize, 0usize);
        // SAFETY: the pseudo handle of this process; the out pointers are locals.
        unsafe { GetProcessAffinityMask(windows::Win32::System::Threading::GetCurrentProcess(), &mut own, &mut system) }.unwrap();
        system as u64
    }

    fn affinity(pid: u32) -> u64 {
        let h = open(pid, PROCESS_QUERY_LIMITED_INFORMATION).unwrap();
        let (mut own, mut system) = (0usize, 0usize);
        // SAFETY: `h` is live with PROCESS_QUERY_LIMITED_INFORMATION; the out pointers are locals.
        unsafe { GetProcessAffinityMask(*h, &mut own, &mut system) }.unwrap();
        own as u64
    }

    // Before Windows 11 these can't be read back, though they are still set.
    fn throttling(pid: u32) -> Option<(u32, u32)> {
        let h = open(pid, PROCESS_QUERY_LIMITED_INFORMATION).unwrap();
        let mut s = PROCESS_POWER_THROTTLING_STATE { Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION, ControlMask: 0, StateMask: 0 };
        // SAFETY: `h` is live with that right; `s` is a local of the size passed.
        match unsafe { GetProcessInformation(*h, ProcessPowerThrottling, (&raw mut s).cast(), size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32) } {
            Err(e) if e.code() == E_INVALIDARG => None,
            r => {
                r.unwrap();
                Some((s.ControlMask, s.StateMask))
            }
        }
    }

    fn gpu_class(pid: u32) -> Option<i32> {
        let h = open(pid, PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION).unwrap();
        let mut class = -1;
        let st = unsafe { D3DKMTGetProcessSchedulingPriorityClass(*h, &mut class) };
        (st >= 0).then_some(class)
    }

    #[test]
    fn efficiency_mode_holds_and_goes_back_to_the_system() {
        let (mut child, pid, t0) = ping();
        set_eco(pid, t0, true).unwrap();
        let both = PROCESS_POWER_THROTTLING_EXECUTION_SPEED | PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION;
        if let Some(masks) = throttling(pid) {
            assert_eq!(masks, (both, both));
        }
        assert!(matches!(gpu_class(pid), None | Some(GPU_BELOW_NORMAL)));
        set_eco(pid, t0, false).unwrap();
        if let Some(masks) = throttling(pid) {
            assert_eq!(masks, (0, 0));
        }
        assert!(matches!(gpu_class(pid), None | Some(GPU_NORMAL)));
        child.kill().unwrap();
        child.wait().unwrap();
    }

    #[test]
    fn a_followed_client_gets_its_efficiency_mode_and_cores_back() {
        let (mut child, pid, t0) = ping();
        Limiter::new().apply("i", pid, t0, Limits { eco: true, affinity: Some(1), ..Limits::default() }).unwrap();
        reset_followed(pid, t0);
        if let Some(masks) = throttling(pid) {
            assert_eq!(masks, (0, 0));
        }
        assert_eq!(affinity(pid), system());
        child.kill().unwrap();
        child.wait().unwrap();
    }

    #[test]
    fn a_client_back_from_the_front_keeps_its_trim_schedule() {
        let now = Instant::now();
        assert_eq!(next_trim(now, None, Some(15)), now + FIRST_TRIM, "never trimmed");
        let an_hour_ago = now.checked_sub(Duration::from_secs(3600)).unwrap();
        assert_eq!(next_trim(now, Some(an_hour_ago), Some(15)), now + FIRST_TRIM, "overdue, but it settles first");
        assert_eq!(next_trim(now, Some(now), Some(15)), now + Duration::from_secs(15 * 60), "trimmed just now");
        assert_eq!(next_trim(now, Some(now), None), now + FIRST_TRIM);
    }

    #[test]
    fn one_trim_per_sync_and_the_first_after_settling() {
        let l = Limiter::new();
        let every = |m| Limits { trim_every_min: Some(m), ..Limits::default() };
        let now = Instant::now();
        {
            let mut map = l.applied.lock().unwrap();
            for (id, pid, limits) in [("a", 1, every(15)), ("b", 2, every(15)), ("off", 3, every(0)), ("none", 4, Limits::default())] {
                map.insert(id.to_owned(), Applied { limits, next_trim: now, ..Applied::new(pid, 1) });
            }
        }
        let first = l.due_trim(now).unwrap().0;
        let second = l.due_trim(now).unwrap().0;
        assert!(first != second && first <= 2 && second <= 2, "one each, one a call");
        assert_eq!(l.due_trim(now), None, "not again until its interval has passed");
        assert!(l.due_trim(now + Duration::from_secs(15 * 60)).is_some());

        let (mut child, pid, t0) = ping();
        let l = Limiter::new();
        l.apply("i", pid, t0, every(1)).unwrap();
        let now = Instant::now();
        assert_eq!(l.due_trim(now), None);
        assert_eq!(l.due_trim(now + FIRST_TRIM), Some((pid, t0)));
        child.kill().unwrap();
        child.wait().unwrap();
    }

    #[test]
    fn memory_growth_trims_between_the_scheduled_ones() {
        const MB: u64 = 1024 * 1024;
        assert!(!grew(300 * MB, 200 * MB), "under 150 MB");
        assert!(grew(351 * MB, 200 * MB));
        assert!(!grew(1200 * MB, 1000 * MB), "under a quarter");
        assert!(grew(1251 * MB, 1000 * MB));

        let l = Limiter::new();
        let start = Instant::now();
        let every = Limits { trim_every_min: Some(15), ..Limits::default() };
        l.applied.lock().unwrap().insert("a".to_owned(), Applied { limits: every, next_trim: start + Duration::from_secs(3600), ..Applied::new(1, 1) });
        let at = |s: u64| start + Duration::from_secs(s);
        let busy = |_: &str, _: u32| false;
        let grown = |s: u64, mb: u64| l.grown_trim(at(s), busy, |_, _| Some(mb * MB));
        let settle = |s: u64, mb: u64| {
            assert_eq!(grown(s, mb), None);
            assert_eq!(grown(s + 60, mb), None);
            assert_eq!(l.applied.lock().unwrap()["a"].baseline, Some(mb * MB));
        };

        assert_eq!(grown(0, 900), None, "never trimmed yet: the schedule goes first");
        l.applied.lock().unwrap().get_mut("a").unwrap().trimmed(at(0), 15);
        assert_eq!(l.grown_trim(at(30), busy, |_, _| panic!("read while it gets its memory back")), None);

        for (s, mb) in [(60, 100), (70, 200), (80, 300), (90, 400), (100, 500), (110, 600), (120, 700)] {
            assert_eq!(grown(s, mb), None);
        }
        assert_eq!(l.applied.lock().unwrap()["a"].baseline, None);

        settle(130, 700);
        assert_eq!(l.grown_trim(at(195), busy, |_, _| panic!("read before the next look")), None);
        assert_eq!(grown(200, 850), None, "under a quarter");
        assert_eq!(grown(210, 850), None);
        assert_eq!(grown(220, 50), None);
        assert_eq!(l.applied.lock().unwrap()["a"].baseline, None);
        assert_eq!(grown(230, 900), None, "not growth");

        settle(240, 700);
        assert_eq!(grown(310, 1000), Some((1, 1)), "grown, 2 min after the last");
        assert_eq!(l.applied.lock().unwrap()["a"].gap, Duration::from_secs(240));

        settle(370, 700);
        assert_eq!(grown(440, 1000), None, "4 min, not 2");
        assert!(l.applied.lock().unwrap()["a"].regrew);
        assert_eq!(grown(550, 1000), Some((1, 1)));
        assert_eq!(l.applied.lock().unwrap()["a"].gap, Duration::from_secs(480));
        assert_eq!(l.applied.lock().unwrap()["a"].next_trim, at(550 + 15 * 60), "the schedule starts over");
        assert!(!l.applied.lock().unwrap()["a"].regrew);

        settle(610, 700);
        assert_eq!(grown(680, 1000), None);
        assert_eq!(l.due_trim(at(1450)), Some((1, 1)));
        assert_eq!(l.applied.lock().unwrap()["a"].gap, Duration::from_secs(480));
        assert_eq!(l.due_trim(at(2350)), Some((1, 1)));
        assert_eq!(l.applied.lock().unwrap()["a"].gap, TRIM_GAP);

        settle(2410, 700);
        assert_eq!(l.grown_trim(at(2480), |_, _| true, |_, _| panic!("free")), None);
        assert_eq!(l.applied.lock().unwrap()["a"].baseline, None);
        assert_eq!(l.grown_trim(at(2490), busy, |_, _| panic!("settling after the front")), None);

        l.applied.lock().unwrap().get_mut("a").unwrap().limits.trim_every_min = None;
        assert_eq!(l.grown_trim(at(9000), busy, |_, _| panic!("no trim set")), None);
    }

    #[test]
    fn a_refused_cap_keeps_the_other_limits_and_the_pin() {
        let (mut child, pid, t0) = ping();
        let l = Limiter::new();
        let bad = Limits { cpu_cap: Some(0), affinity: Some(1), trim_every_min: Some(5), eco: true };
        assert!(l.apply("i", pid, t0, bad).is_err());
        assert_eq!(l.uncapped(), ["i"]);
        assert_eq!(affinity(pid), 1, "cores set all the same");
        {
            let map = l.applied.lock().unwrap();
            let a = &map["i"];
            assert!(a.limits.eco && a.limits.cpu_cap.is_none() && a.limits.trim_every_min == Some(5));
        }
        l.apply("i", pid, t0, Limits { cpu_cap: None, ..bad }).unwrap();
        assert!(l.uncapped().is_empty());
        assert!(l.apply("i", pid, t0, bad).is_err());
        l.apply("i", pid, t0, Limits { cpu_cap: Some(50), ..bad }).unwrap();
        assert!(l.uncapped().is_empty());
        child.kill().unwrap();
        child.wait().unwrap();
    }

    #[test]
    fn affinity_masks_are_clamped() {
        assert_eq!(clamp_affinity(0b1111, 0b0011), Some(0b0011));
        assert_eq!(clamp_affinity(0b1100, 0b0011), None, "no such core");
        assert_eq!(clamp_affinity(0, u64::MAX), None);
        assert_eq!(clamp_affinity(u64::MAX, u64::MAX), Some(u64::MAX));
    }

    #[test]
    fn hybrid_spread_fills_e_cores_first() {
        let p = (0..12).map(|i| Lp { index: i, core: (i / 2 * 2) as u8, class: 1 });
        let e = (12..20).map(|i| Lp { index: i, core: i as u8, class: 0 });
        let lps: Vec<Lp> = p.chain(e).collect();
        let (order, e_count) = hybrid_order(&lps);
        assert_eq!(e_count, 8);
        assert_eq!(order, [12, 13, 14, 15, 16, 17, 18, 19, 0, 2, 4, 6, 8, 10, 1, 3, 5, 7, 9, 11]);

        let four: Vec<u64> = (0..4).map(|i| spread_on(i, 4, &order, e_count).unwrap()).collect();
        assert!(four.iter().all(|m| m.count_ones() == 2 && m & 0xFFF == 0), "E-cores only, two each");
        assert_eq!(four.iter().fold(0, |m, s| m | s), 0xFF << 12);
        assert_eq!(spread_on(0, 2, &order, e_count), Some(0b0101_0101 << 12), "two clients share all E-cores");

        let ten: Vec<u64> = (0..10).map(|i| spread_on(i, 10, &order, e_count).unwrap()).collect();
        assert_eq!(ten.iter().fold(0, |m, s| m | s), 0xF_FFFF);
        assert_eq!(ten.iter().map(|s| s.count_ones()).sum::<u32>(), 20, "no core twice");
        assert_eq!(ten[0], 1 << 12 | 1 << 4, "an E-core, then a P-core's first thread");
        assert_eq!(spread_on(0, 11, &order, e_count), None);
    }

    #[test]
    fn the_cpu_topology_reads() {
        let n = std::thread::available_parallelism().map_or(1, |n| n.get());
        assert!(topology().as_ref().is_none_or(|t| t.len() <= n));
        assert!(efficiency_classes().len() <= 64);
    }

    #[test]
    fn auto_spread_shares_cores_round_robin() {
        assert_eq!(spread(0, 2, 8), Some(0b0101_0101));
        assert_eq!(spread(1, 2, 8), Some(0b1010_1010));
        assert_eq!(spread(0, 3, 6), Some(0b00_1001));
        assert_eq!((spread(2, 3, 4), spread(0, 3, 5), spread(4, 6, 4), spread(0, u32::MAX, 8)), (None, None, None, None));
        assert_eq!(spread(1, 32, 200), Some(0b10 | 1 << 33), "at most 64 cores");
        assert_eq!(spread(1, 33, 200), None);
        let all: Vec<u64> = (0..3).map(|i| spread(i, 3, 12).unwrap()).collect();
        assert_eq!(all.iter().fold(0, |m, s| m | s), 0xFFF);
        assert_eq!(all.iter().map(|s| s.count_ones()).sum::<u32>(), 12);
        assert_eq!(pin(2, 3, 4), 0b0100);
        assert_eq!(pin(0, 3, 4), 0b1001);
        assert_eq!((pin(0, 6, 4), pin(4, 6, 4), pin(5, 6, 4)), (1, 1, 2));
        assert_eq!(pin(63, 100, 200), 1 << 63, "at most 64 cores");
    }

    #[test]
    fn the_summary_says_what_was_done_to_a_client_and_when() {
        let now = Instant::now() + Duration::from_secs(1000);
        assert_eq!(
            summary(None, false, true, now),
            "CPU cap none, efficiency mode off, cores all, trim every off; limits last set never, last trimmed never; in a job from before a RoALT restart: false; in front or played: true"
        );
        let mut a = Applied::new(7, 9);
        a.limits = Limits { cpu_cap: Some(25), eco: true, affinity: Some(0xF), trim_every_min: Some(10) };
        (a.changed, a.trimmed_at) = (Some(now - Duration::from_secs(312)), Some(now - Duration::from_secs(4)));
        assert_eq!(
            summary(Some(&a), true, false, now),
            "CPU cap 25 %, efficiency mode on, cores 0xf, trim every 10 min; limits last set 312 s before, last trimmed 4 s before; in a job from before a RoALT restart: true; in front or played: false"
        );
    }

    #[test]
    fn a_client_sync_forgets_is_summed_up_once_while_the_tracker_waits_to_give_it_up() {
        let l = Limiter::new();
        let mut a = Applied::new(7, 9);
        a.limits.cpu_cap = Some(40);
        l.applied.lock().unwrap().insert("i".into(), a);
        l.mark_old_job(7);
        assert!(l.at_end("i", 7).starts_with("CPU cap 40 %") && l.at_end("i", 7).contains("restart: true"), "still running");
        for _ in 0..3 {
            l.sync(&[]);
        }
        assert!(l.applied.lock().unwrap().is_empty() && l.old_jobs.lock().unwrap().is_empty());
        let end = l.at_end("i", 7);
        assert!(end.starts_with("CPU cap 40 %") && end.contains("restart: true"), "{end}");
        assert!(l.at_end("i", 7).starts_with("CPU cap none"), "taken once");
        l.gone.lock().unwrap().insert("j".into(), (Instant::now() - GONE_FOR, "old".into()));
        l.sync(&[]);
        assert!(l.gone.lock().unwrap().is_empty());
    }

    #[test]
    fn a_failed_trim_comes_again_soon() {
        let limiter = Limiter::new();
        let mut a = Applied::new(7, 9);
        a.limits.trim_every_min = Some(60);
        let now = Instant::now();
        a.next_trim = now;
        limiter.applied.lock().unwrap().insert("i".into(), a);
        assert_eq!(limiter.due_trim(now), Some((7, 9)));
        assert_eq!(limiter.due_trim(now + TRIM_RETRY), None, "the next is an interval away");
        limiter.trim_failed(7, 9, now);
        assert_eq!(limiter.due_trim(now + TRIM_RETRY), Some((7, 9)), "sooner after a failure");
    }

    #[test]
    fn a_trim_is_followed_until_its_last_measurement() {
        let limiter = Limiter::new();
        let at = Instant::now();
        limiter.follows.lock().unwrap().push(TrimFollow { why: "test", pid: 1, t0: 2, at, done: 0 });
        let r = super::super::metrics::Reading { cpu: 0, memory: 2 << 20, working_set: 3 << 20, private: 5 << 20, read: 0, write: 0 };
        assert_eq!(memory_line(&r), "working set 3 MB, private working set 2 MB, commit 5 MB");
        let left = || limiter.follows.lock().unwrap().first().map(|f| f.done);
        limiter.follow_trims(at + Duration::from_secs(9), |_, _| Some(r));
        assert_eq!(left(), Some(0), "not yet");
        for (secs, done) in [(10, Some(1)), (60, Some(2)), (300, None)] {
            limiter.follow_trims(at + Duration::from_secs(secs), |_, _| Some(r));
            assert_eq!(left(), done, "at {secs} s");
        }
        limiter.follows.lock().unwrap().push(TrimFollow { why: "test", pid: 1, t0: 2, at, done: 0 });
        limiter.follow_trims(at + Duration::from_secs(10), |_, _| None);
        assert_eq!(left(), None);
    }

    #[test]
    fn the_fair_cap_divides_the_budget_above_a_floor() {
        assert_eq!(fair_cap(1, 8), 75);
        assert_eq!(fair_cap(3, 8), 25);
        assert_eq!(fair_cap(10, 8), 7);
        assert_eq!(fair_cap(50, 8), 4, "at least a quarter of a core: 3 % of 8 would be less");
        assert_eq!(fair_cap(50, 16), 2);
        assert_eq!(fair_cap(500, 64), 1, "never 0: Windows has no such rate");
        assert_eq!((fair_cap(0, 1), fair_cap(200, 1)), (75, 25));
    }

    #[test]
    fn adaptive_limits_background_clients_and_manual_ones_win() {
        let bg = Limits { cpu_cap: Some(25), eco: true, ..Limits::default() };
        let mut v = Settings { adaptive: crate::model::Adaptive { enabled: true, background: bg }, ..Settings::default() };
        let none = Limits::default();
        let mine = Limits { cpu_cap: Some(50), ..Limits::default() };
        assert_eq!(effective(none, false, &v, None, None), bg, "in the background");
        assert_eq!(effective(none, true, &v, None, None), none, "in front: lifted");
        assert_eq!(effective(mine, false, &v, None, None), Limits { cpu_cap: Some(50), eco: true, ..Limits::default() });
        let cores = Limits { affinity: Some(0b11), ..Limits::default() };
        assert_eq!(effective(cores, false, &v, None, None), Limits { cpu_cap: Some(25), eco: true, affinity: Some(0b11), ..Limits::default() });
        v.adaptive.enabled = false;
        assert_eq!(effective(mine, false, &v, None, None), mine, "adaptive off");
        assert_eq!(effective(none, false, &v, None, None), none, "off");

        v.trim_every_min = 15;
        let filled = effective(none, false, &v, Some(0b11), None);
        assert_eq!((filled.trim_every_min, filled.affinity), (Some(15), Some(0b11)));
        let own = Limits { trim_every_min: Some(0), affinity: Some(0b100), ..Limits::default() };
        assert_eq!(effective(own, false, &v, Some(0b11), None), own, "its own trim (off) and cores");

        assert_eq!(effective(none, true, &v, Some(0b11), Some(5)), none);
        assert_eq!(effective(mine, true, &v, Some(0b11), Some(5)), mine);

        assert_eq!(effective(none, false, &v, None, Some(5)).cpu_cap, Some(5));
        assert_eq!(effective(mine, false, &v, None, Some(5)).cpu_cap, Some(50));
        v.adaptive.enabled = true;
        assert_eq!(effective(none, false, &v, None, Some(5)).cpu_cap, Some(5));
        assert_eq!(effective(none, false, &v, None, Some(60)).cpu_cap, Some(25));

        v.auto_spread = true;
        let c = |id: &str, pid| (id.to_owned(), pid, 1, none);
        let no_own = HashMap::new();
        let lighter = Settings { adaptive: crate::model::Adaptive { enabled: true, background: Limits { cpu_cap: Some(10), ..none } }, ..v.clone() };
        let p = plan(&[c("a", 10), c("b", 20)], &v, None, 4, &[], &[], &[], &HashMap::from([("b".to_owned(), lighter)]), false);
        assert_eq!((p[0].3.cpu_cap, p[1].3.cpu_cap), (Some(25), Some(10)));
        let rule = crate::performance::Profile { adaptive: Some(crate::model::Adaptive { enabled: true, background: Limits { cpu_cap: Some(15), ..none } }), ..Default::default() };
        let ruled = crate::performance::layered(&v, Some(&rule), None).into_owned();
        let p = plan(&[c("a", 10), c("b", 20)], &v, None, 4, &[], &[], &[], &HashMap::from([("a".to_owned(), ruled)]), false);
        assert_eq!((p[0].3.cpu_cap, p[1].3.cpu_cap), (Some(15), Some(25)), "a game rule's background limits");
        let p = plan(&[c("a", 10), c("b", 20)], &v, Some(20), 4, &[], &[], &[], &no_own, false);
        assert_eq!(p[0].3, Limits { trim_every_min: Some(15), affinity: Some(0b0101), ..bg });
        assert_eq!(p[1].3, none);
        assert_eq!(plan(&[c("a", 10)], &v, None, 4, &[], &[], &[], &no_own, false)[0].3.affinity, None);

        v.fair_cap = true;
        let p = plan(&[c("a", 10), c("b", 20), c("c", 30)], &v, None, 6, &[], &["b".to_owned()], &[], &no_own, false);
        assert_eq!(p[0].3.cpu_cap, Some(25));
        assert_eq!(p[1].3, none);
        v.fair_cap = false;

        let three = [c("a", 10), c("b", 20), c("c", 30)];
        assert_eq!(plan(&three, &v, None, 4, &[], &[], &[], &no_own, false)[0].3.affinity, None);
        assert_eq!(plan(&three, &v, None, 4, &[], &[], &["a".to_owned()], &no_own, false)[0].3.affinity, Some(0b1001));

        v.mem_throttle = crate::model::MemThrottle { mb: 4_096, cpu_cap: 10 };
        let held = ["b".to_owned()];
        let p = plan(&[c("a", 10), c("b", 20)], &v, Some(20), 4, &held, &[], &[], &no_own, false);
        assert_eq!((p[0].3.cpu_cap, p[1].3.cpu_cap), (Some(25), Some(10)));
        let tight = Limits { cpu_cap: Some(5), ..none };
        assert_eq!(plan(&[("b".to_owned(), 20, 1, tight)], &v, None, 4, &held, &[], &[], &no_own, false)[0].3.cpu_cap, Some(5), "its own tighter cap");
        v.mem_throttle.mb = 0;
        assert_eq!(plan(&[c("b", 20)], &v, Some(20), 4, &held, &[], &[], &no_own, false)[0].3.cpu_cap, None, "off");
    }

    #[test]
    fn the_load_shield_tightens_only_the_clients_that_are_not_free() {
        for (n, cores) in [(1, 1), (1, 4), (2, 4), (7, 4), (7, 16), (40, 64), (u32::MAX, 2)] {
            let s = shield_cap(n, cores);
            assert!(s <= fair_cap(n, cores) && (1..=100).contains(&s));
            assert!(u32::from(s) >= FLOOR.div_ceil(cores).min(100));
        }
        let v = Settings::default();
        let none = Limits::default();
        let own = Limits { cpu_cap: Some(80), ..none };
        let clients = [("a".to_owned(), 10, 1, none), ("front".to_owned(), 20, 1, none), ("free".to_owned(), 30, 1, none), ("own".to_owned(), 40, 1, own)];
        let free = ["free".to_owned()];
        let off = plan(&clients, &v, Some(20), 4, &[], &free, &[], &HashMap::new(), false);
        let on = plan(&clients, &v, Some(20), 4, &[], &free, &[], &HashMap::new(), true);
        assert_eq!(off[0].3.cpu_cap, None);
        assert_eq!(on[0].3.cpu_cap, Some(shield_cap(4, 4)));
        assert_eq!(on[1..], off[1..], "front, free and own caps as they were");
        let mut fair = v.clone();
        fair.fair_cap = true;
        assert_eq!(plan(&clients, &fair, None, 4, &[], &free, &[], &HashMap::new(), true)[0].3.cpu_cap, Some(shield_cap(4, 4)), "tighter than the fair cap");
    }

    #[test]
    fn throttle_cap_only_tightens() {
        assert_eq!((throttle_cap(None, 10), throttle_cap(Some(50), 10), throttle_cap(Some(5), 10)), (10, 10, 5));
    }
}
