// Windows may remember a mute for the next session of the same exe: every client gets set, unmuted when the setting is off.

use std::time::Duration;

use windows::Win32::Media::Audio::{
    DEVICE_STATE_ACTIVE, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, ISimpleAudioVolume,
    MMDeviceEnumerator, eRender,
};
use windows::Win32::System::Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx};
use windows::core::{Interface, Result};

// A client can open its audio session a moment after it reaches a game.
const TRIES: u32 = 5;
const STEP: Duration = Duration::from_secs(2);

pub fn set_mute(pid: u32, mute: bool) -> bool {
    for attempt in 1..=TRIES {
        match set_once(pid, mute) {
            Ok(n) if n > 0 => return true,
            Ok(_) => {}
            Err(e) => log::debug!("client {pid}: setting muted: {mute} failed (try {attempt}): {e}"),
        }
        if attempt < TRIES {
            std::thread::sleep(STEP);
        }
    }
    false
}

fn set_once(pid: u32, mute: bool) -> Result<u32> {
    // SAFETY: COM on this thread's own multithreaded apartment; every interface is released on drop.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let devices = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)?
            .EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        let mut muted = 0;
        for d in 0..devices.GetCount()? {
            let sessions = devices.Item(d)?.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None)?.GetSessionEnumerator()?;
            for i in 0..sessions.GetCount()? {
                let session = sessions.GetSession(i)?;
                if session.cast::<IAudioSessionControl2>()?.GetProcessId().is_ok_and(|p| p == pid) {
                    session.cast::<ISimpleAudioVolume>()?.SetMute(mute, std::ptr::null())?;
                    muted += 1;
                }
            }
        }
        Ok(muted)
    }
}
