//! Public-network guard. Windows files every network as Public, Private or Domain (the user
//! picks it when joining: a café or hotel Wi-Fi is Public). While a connected network with
//! internet access is Public and `Settings.allow_public_networks` is off (it is on by default):
//! - launches are refused (`blocked`, checked by `commands::launch_tracked`, so single launches,
//!   batches, auto-rejoin and the tray alike) and a running batch stops;
//! - a master-password vault locks (on joining such a network, not again while on it).
//!
//! Read through the Network List Manager every `TICK`. Only networks with internet access
//! count: Hyper-V, WSL and VPN adapters are often filed Public but reach nothing. The network's
//! name is never read: it would show on a streamer's screen and in the log.
//!
//! VPN hint: when Roblox refuses sign-ins, asks for human checks, limits requests or can't be
//! reached, `vpn_on` asks Windows which adapter internet traffic leaves through (a route lookup,
//! nothing is sent) and whether it looks like a VPN's; if so the message gets `vpn_hint`.

use std::sync::Mutex;
use std::thread::sleep;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::Foundation::ERROR_BUFFER_OVERFLOW;
use windows::Win32::NetworkManagement::IpHelper::{
    GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER, GAA_FLAG_SKIP_MULTICAST, GAA_FLAG_SKIP_UNICAST, GetAdaptersAddresses,
    GetBestInterface, IF_TYPE_PROP_VIRTUAL, IF_TYPE_TUNNEL, IP_ADAPTER_ADDRESSES_LH,
};
use windows::Win32::Networking::WinSock::AF_INET;
use windows::Win32::Networking::NetworkListManager::{
    INetworkListManager, NLM_CONNECTIVITY, NLM_CONNECTIVITY_IPV4_INTERNET, NLM_CONNECTIVITY_IPV6_INTERNET,
    NLM_ENUM_NETWORK_CONNECTED, NLM_NETWORK_CATEGORY, NLM_NETWORK_CATEGORY_PUBLIC, NetworkListManager,
};
use windows::Win32::System::Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx};

use crate::App;
use crate::commands::notice;
use crate::model::{NetworkStatus, VaultMode};

const TICK: Duration = Duration::from_secs(10);

/// The network status as last read (`App.network`).
pub struct Network(Mutex<NetworkStatus>);

impl Network {
    pub fn new() -> Self {
        Self(Mutex::new(scan()))
    }

    pub fn get(&self) -> NetworkStatus {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn is_public(&self) -> bool {
        self.get().public
    }

    fn set(&self, n: NetworkStatus) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = n;
    }
}

/// One connected network as Windows files it.
struct Seen {
    category: NLM_NETWORK_CATEGORY,
    connectivity: NLM_CONNECTIVITY,
}

/// Whether a connected network is Public and reaches the internet (pure).
fn public_of(nets: &[Seen]) -> bool {
    let internet = NLM_CONNECTIVITY_IPV4_INTERNET.0 | NLM_CONNECTIVITY_IPV6_INTERNET.0;
    nets.iter().any(|n| n.category == NLM_NETWORK_CATEGORY_PUBLIC && n.connectivity.0 & internet != 0)
}

/// Reads the connected networks; not public when Windows can't say (logged).
pub fn scan() -> NetworkStatus {
    // On its own thread: COM as multithreaded on the main thread breaks the window's
    // `OleInitialize` (RPC_E_CHANGED_MODE, the app doesn't start).
    let read = std::thread::spawn(networks).join().unwrap_or_else(|_| {
        log::warn!("network: COM thread panicked");
        Err(windows::core::Error::empty())
    });
    match read {
        Ok(nets) => NetworkStatus { public: public_of(&nets) },
        Err(e) => {
            log::warn!("couldn't read the network category: {e}");
            NetworkStatus { public: false }
        }
    }
}

fn networks() -> windows::core::Result<Vec<Seen>> {
    // SAFETY: COM on this thread (S_FALSE: already initialised, also fine); the manager and
    // the networks are COM objects released on drop.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let nlm: INetworkListManager = CoCreateInstance(&NetworkListManager, None, CLSCTX_ALL)?;
        let list = nlm.GetNetworks(NLM_ENUM_NETWORK_CONNECTED)?;
        let mut out = Vec::new();
        loop {
            let mut one = [None];
            let mut got = 0;
            list.Next(&mut one, Some(&mut got))?;
            let Some(net) = one[0].take().filter(|_| got == 1) else { break };
            out.push(Seen {
                category: net.GetCategory()?,
                connectivity: net.GetConnectivity()?,
            });
        }
        Ok(out)
    }
}

/// Why launching isn't allowed now; None when it is.
pub fn blocked(s: &App) -> Option<String> {
    if !s.network.get().public || s
        .db
        .settings()
        .inspect_err(|e| log::warn!("network: settings unreadable, public networks not allowed: {e}"))
        .is_ok_and(|v| v.allow_public_networks) {
        return None;
    }
    Some(tr!(
        "You're on a public network. RoALT doesn't launch there; join a private network, or allow public \
         networks in Settings, Security."
    ))
}

/// Runs for the app's lifetime on its own thread (COM calls block briefly).
pub fn spawn(app: AppHandle) {
    let started = std::thread::Builder::new().name("network".into()).spawn(move || {
        let mut was = blocked(&app.state::<App>()).is_some();
        loop {
            sleep(TICK);
            let s = app.state::<App>();
            let now = scan();
            if now != s.network.get() {
                log::info!("network: {}", if now.public { "public" } else { "not public" });
                s.network.set(now.clone());
                let _ = app.emit("app://network", now);
                s.remote.notify_network_changed();
            }
            let why = blocked(&s);
            if let (false, Some(why)) = (was, &why) {
                enforce(&app, why);
            }
            was = why.is_some();
        }
    });
    if let Err(e) = started {
        log::warn!("public-network guard not running: {e}");
    }
}

/// Joined a public network: what runs stops (see the module docs).
fn enforce(app: &AppHandle, why: &str) {
    let s = app.state::<App>();
    if let Some(batch) = s.bulk.current().filter(|b| !b.done)
        && let Err(e) = s.bulk.cancel(&batch.batch_id)
    {
        log::warn!("public network: could not stop batch {}: {e}", batch.batch_id);
    }
    let lock = s.vault.mode() == VaultMode::Master && !s.vault.is_locked();
    if lock {
        crate::commands::lock_vault(app);
        notice(app, true, tr!("{why} Meanwhile the vault locked.", why = why));
    }
    log::info!("public network: launches blocked{}", if lock { ", vault locked" } else { "" });
}

const VPN_WORDS: [&str; 6] = ["vpn", "tap-", "wintun", "wireguard", "nordlynx", "tunnel"];

/// Whether an adapter of this type and description looks like a VPN's (pure). PPP is left out:
/// PPPoE broadband dials as PPP too.
fn vpn_like(if_type: u32, description: &str) -> bool {
    let description = description.to_lowercase();
    matches!(if_type, IF_TYPE_PROP_VIRTUAL | IF_TYPE_TUNNEL) || VPN_WORDS.iter().any(|w| description.contains(w))
}

/// Whether internet traffic leaves through a VPN's adapter now. A VPN that leaves Roblox out
/// (split tunneling) still counts.
pub fn vpn_on() -> bool {
    let on = internet_adapter().is_some_and(|(if_type, description)| vpn_like(if_type, &description));
    if on {
        log::info!("network: a VPN seems to carry internet traffic");
    }
    on
}

/// The VPN hint, in the current language.
pub fn vpn_hint() -> String {
    tr!("A VPN seems to be on, and Roblox refuses VPN addresses more often. Try without it, or leave Roblox and RoALT out of it (split tunneling).")
}

/// `why`, with the VPN hint when a VPN is on.
pub fn with_vpn_hint(why: String) -> String {
    if vpn_on() { format!("{why} {}", vpn_hint()) } else { why }
}

/// The type and description of the adapter Windows routes internet traffic through.
fn internet_adapter() -> Option<(u32, String)> {
    let mut index = 0;
    // SAFETY: a route lookup into a local u32.
    if unsafe { GetBestInterface(u32::from_ne_bytes([1, 1, 1, 1]), &mut index) } != 0 {
        return None;
    }
    let flags = GAA_FLAG_SKIP_UNICAST | GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER;
    let mut size = 16 * 1024;
    for _ in 0..3 {
        let mut buf = vec![0u64; (size as usize).div_ceil(8)];
        let first = buf.as_mut_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>();
        // SAFETY: `buf` is `size` bytes, 8-aligned; on success Windows fills it with a list whose
        // links all point inside it, read only while `buf` lives.
        unsafe {
            match GetAdaptersAddresses(AF_INET.0.into(), flags, None, Some(first), &mut size) {
                0 => {}
                e if e == ERROR_BUFFER_OVERFLOW.0 => continue,
                e => {
                    log::debug!("network: GetAdaptersAddresses failed ({e})");
                    return None;
                }
            }
            let mut next = first.cast_const();
            while let Some(a) = next.as_ref() {
                if a.Anonymous1.Anonymous.IfIndex == index {
                    return Some((a.IfType, a.Description.to_string().unwrap_or_default()));
                }
                next = a.Next;
            }
        }
        return None;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::Networking::NetworkListManager::{
        NLM_CONNECTIVITY_DISCONNECTED, NLM_CONNECTIVITY_IPV4_LOCALNETWORK, NLM_NETWORK_CATEGORY_PRIVATE,
    };

    fn net(category: NLM_NETWORK_CATEGORY, connectivity: NLM_CONNECTIVITY) -> Seen {
        Seen { category, connectivity }
    }

    #[test]
    fn only_public_networks_with_internet_count() {
        let home = || net(NLM_NETWORK_CATEGORY_PRIVATE, NLM_CONNECTIVITY_IPV4_INTERNET);
        let hyperv = net(NLM_NETWORK_CATEGORY_PUBLIC, NLM_CONNECTIVITY_IPV4_LOCALNETWORK);
        let cafe = net(NLM_NETWORK_CATEGORY_PUBLIC, NLM_CONNECTIVITY_IPV6_INTERNET);
        let gone = net(NLM_NETWORK_CATEGORY_PUBLIC, NLM_CONNECTIVITY_DISCONNECTED);
        assert!(!public_of(&[]));
        assert!(!public_of(&[home(), hyperv, gone]));
        assert!(public_of(&[home(), cafe]));
        // Both IPv4 and IPv6 internet bits.
        let both = net(NLM_NETWORK_CATEGORY_PUBLIC, NLM_CONNECTIVITY(NLM_CONNECTIVITY_IPV4_INTERNET.0 | NLM_CONNECTIVITY_IPV6_INTERNET.0));
        assert!(public_of(&[both]));
    }

    #[test]
    fn vpn_adapters_by_type_or_name() {
        const ETHERNET: u32 = 6;
        const PPP: u32 = 23;
        assert!(vpn_like(IF_TYPE_PROP_VIRTUAL, "WireGuard Tunnel"));
        assert!(vpn_like(IF_TYPE_TUNNEL, ""));
        assert!(vpn_like(ETHERNET, "TAP-Windows Adapter V9"));
        assert!(vpn_like(ETHERNET, "TAP-NordVPN Windows Adapter V9"));
        assert!(vpn_like(PPP, "Work VPN"));
        assert!(!vpn_like(ETHERNET, "Realtek PCIe GbE Family Controller"));
        assert!(!vpn_like(ETHERNET, "Hyper-V Virtual Ethernet Adapter"));
        assert!(!vpn_like(PPP, "Broadband Connection"));
    }
}
