use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes128Gcm, Nonce};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hkdf::Hkdf;
use p256::ecdh::diffie_hellman;
use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey};
use p256::{PublicKey, SecretKey};
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use tauri::{AppHandle, Manager};
use url::Url;
use zeroize::Zeroizing;

use super::crypto::{new_ephemeral_key, pubkey_bytes};
use super::protocol::RemoteEvent;
use crate::App;
use crate::commands::now_ms;
use crate::discord::Event;
use crate::error::{AppError, Result};
use crate::model::Feature;
use crate::vault::master::random_bytes;

const PUSH_HOSTS: [&str; 5] = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "push.services.mozilla.com", "web.push.apple.com", "notify.windows.com"];
const RECORD_SIZE: u32 = 4096;
const MAX_ENDPOINT: usize = 2048;
const MAX_TEXT: usize = 1000;
const BURST: f64 = 6.0;
const REFILL: Duration = Duration::from_secs(60);
const TTL_S: u64 = 86_400;
const VAPID_LIFE_S: u64 = 12 * 3600;
const PUSH_TOLD_UPDATE: &str = "pushToldUpdate";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PushSub {
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
    pub vapid: String,
}

struct Target {
    endpoint: Url,
    ua: [u8; 65],
    auth: [u8; 16],
    vapid: SigningKey,
}

fn decoded<const N: usize>(b64: &str) -> Option<Zeroizing<[u8; N]>> {
    let raw = Zeroizing::new(URL_SAFE_NO_PAD.decode(b64.trim_end_matches('=')).ok()?);
    Some(Zeroizing::new(raw.as_slice().try_into().ok()?))
}

impl PushSub {
    fn target(&self) -> Option<Target> {
        let endpoint = Some(&self.endpoint).filter(|e| e.len() <= MAX_ENDPOINT).and_then(|e| Url::parse(e).ok()).filter(allowed_endpoint)?;
        let ua = *decoded::<65>(&self.p256dh)?;
        PublicKey::from_sec1_bytes(&ua).ok()?;
        let auth = *decoded::<16>(&self.auth)?;
        let vapid = SigningKey::from_slice(decoded::<32>(&self.vapid)?.as_slice()).ok()?;
        Some(Target { endpoint, ua, auth, vapid })
    }
}

pub fn allowed_endpoint(u: &Url) -> bool {
    u.scheme() == "https"
        && u.port().is_none()
        && u.username().is_empty()
        && u.password().is_none()
        && u.host_str().is_some_and(|h| PUSH_HOSTS.iter().any(|d| h == *d || h.strip_suffix(d).is_some_and(|rest| rest.ends_with('.'))))
}

/// RFC 8291 §3.4: one aes128gcm record for `ua_public`, header and all.
pub fn encrypt(ua_public: &[u8; 65], auth: &[u8; 16], plaintext: &[u8], salt: [u8; 16], eph: &SecretKey) -> Option<Vec<u8>> {
    let ua = PublicKey::from_sec1_bytes(ua_public).ok()?;
    let as_public = pubkey_bytes(eph);
    let shared = diffie_hellman(eph.to_nonzero_scalar(), ua.as_affine());
    let mut ikm = Zeroizing::new([0u8; 32]);
    Hkdf::<Sha256>::new(Some(auth), shared.raw_secret_bytes().as_slice())
        .expand_multi_info(&[b"WebPush: info\0", ua_public, &as_public], ikm.as_mut())
        .ok()?;
    let hk = Hkdf::<Sha256>::new(Some(&salt), ikm.as_slice());
    let (mut cek, mut nonce) = (Zeroizing::new([0u8; 16]), [0u8; 12]);
    hk.expand(b"Content-Encoding: aes128gcm\0", cek.as_mut()).ok()?;
    hk.expand(b"Content-Encoding: nonce\0", &mut nonce).ok()?;
    let mut record = Zeroizing::new(plaintext.to_vec());
    record.push(0x02);
    let sealed = Aes128Gcm::new((&*cek).into()).encrypt(&Nonce::from(nonce), record.as_slice()).ok()?;
    let mut out = Vec::with_capacity(86 + sealed.len());
    out.extend_from_slice(&salt);
    out.extend_from_slice(&RECORD_SIZE.to_be_bytes());
    out.push(65);
    out.extend_from_slice(&as_public);
    out.extend_from_slice(&sealed);
    Some(out)
}

/// RFC 8292: `vapid t=<ES256 JWT for the endpoint's origin>, k=<public key>`.
pub fn vapid(endpoint: &Url, private: &SigningKey, now_s: u64) -> String {
    let b64 = |v: &[u8]| URL_SAFE_NO_PAD.encode(v);
    let header = b64(br#"{"typ":"JWT","alg":"ES256"}"#);
    let claims = serde_json::json!({ "aud": endpoint.origin().ascii_serialization(), "exp": now_s + VAPID_LIFE_S, "sub": "https://roalt.dev" });
    let signed = format!("{header}.{}", b64(claims.to_string().as_bytes()));
    let sig: Signature = private.sign(signed.as_bytes());
    let public = private.verifying_key().to_encoded_point(false);
    format!("vapid t={signed}.{}, k={}", b64(&sig.to_bytes()), b64(public.as_bytes()))
}

fn plain(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' => out.extend(chars.next()),
            '*' if chars.peek() == Some(&'*') => {
                chars.next();
            }
            c => out.push(c),
        }
    }
    out
}

#[derive(Clone, Copy)]
struct Bucket {
    tokens: f64,
    at: Instant,
    dropped: u32,
}

impl Bucket {
    fn full(now: Instant) -> Self {
        Self { tokens: BURST, at: now, dropped: 0 }
    }

    fn take(&mut self, now: Instant) -> Option<u32> {
        self.tokens = (self.tokens + now.saturating_duration_since(self.at).as_secs_f64() / REFILL.as_secs_f64()).min(BURST);
        self.at = now;
        if self.tokens < 1.0 {
            self.dropped = self.dropped.saturating_add(1);
            return None;
        }
        self.tokens -= 1.0;
        Some(std::mem::take(&mut self.dropped))
    }
}

static BUCKETS: LazyLock<Mutex<HashMap<String, Bucket>>> = LazyLock::new(Mutex::default);
static CLIENT: LazyLock<Option<reqwest::Client>> = LazyLock::new(|| crate::http::client("webpush"));

fn buckets() -> MutexGuard<'static, HashMap<String, Bucket>> {
    BUCKETS.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn notify(app: &AppHandle, event: &Event) {
    let db = &app.state::<App>().db;
    let Ok(v) = db.settings() else { return };
    if !v.remote.alerts || matches!(event, Event::Report { .. }) || !event.wanted(&v.discord) {
        return;
    }
    let update = match event {
        Event::Update { version } => Some(version.as_str()),
        _ => None,
    };
    if update.is_some() && db.setting_value(PUSH_TOLD_UPDATE).ok().flatten().as_deref() == update {
        return;
    }
    if send(app, None, &event.line(), event.severity() == 2) > 0
        && update.is_some()
        && let Err(e) = db.set_setting_value(PUSH_TOLD_UPDATE, update)
    {
        log::debug!("webpush: the pushed update isn't remembered: {e}");
    }
}

pub fn test(app: &AppHandle, device_id: &str) -> Result<()> {
    match send(app, Some(device_id), &tr!("This is a test alert from RoALT."), false) {
        0 => Err(AppError::Invalid(tr!("This device doesn't get alerts. Turn on alerts on the device first."))),
        _ => Ok(()),
    }
}

fn send(app: &AppHandle, only: Option<&str>, line: &str, urgent: bool) -> usize {
    let s = app.state::<App>();
    let subs: Vec<(String, Target)> = match s.db.remote_device_pushes() {
        Ok(rows) => rows
            .into_iter()
            .filter(|(id, _)| only.is_none_or(|o| o == id))
            .filter_map(|(id, raw)| Some((id, serde_json::from_str::<PushSub>(&raw).ok()?.target()?)))
            .collect(),
        Err(e) => {
            log::warn!("webpush: subscriptions unreadable: {e}");
            return 0;
        }
    };
    if subs.is_empty() {
        return 0;
    }
    let remote = s.db.settings().unwrap_or_default().remote;
    let pc = super::relay_identity(&s, &remote.relay_url).map(|i| i.pc_id.to_string()).unwrap_or_default();
    let title = format!("RoALT · {}", super::effective_pc_name(&remote));
    let text: String = plain(line).chars().take(MAX_TEXT).collect();
    let (now, at) = (Instant::now(), now_ms());
    let n = subs.len();
    let mut buckets = buckets();
    for (id, target) in subs {
        let Some(dropped) = buckets.entry(id.clone()).or_insert_with(|| Bucket::full(now)).take(now) else { continue };
        let body = if dropped > 0 { format!("{text} (+{dropped})") } else { text.clone() };
        let json = serde_json::json!({ "pc": pc, "title": title, "body": body, "at": at }).to_string();
        let app = app.clone();
        tauri::async_runtime::spawn(async move { post(&app, &id, &target, json.as_bytes(), urgent).await });
    }
    n
}

async fn post(app: &AppHandle, device_id: &str, t: &Target, plaintext: &[u8], urgent: bool) {
    let Some(client) = CLIENT.as_ref() else { return };
    let Some(body) = encrypt(&t.ua, &t.auth, plaintext, random_bytes::<16>(), &new_ephemeral_key()) else {
        log::warn!("webpush: alert not sealed for device {device_id}");
        return;
    };
    let now_s = u64::try_from(now_ms() / 1000).unwrap_or_default();
    crate::http::note(t.endpoint.as_str(), Feature::Push);
    let sent = client
        .post(t.endpoint.clone())
        .header("Content-Encoding", "aes128gcm")
        .header("Content-Type", "application/octet-stream")
        .header("TTL", TTL_S.to_string())
        .header("Urgency", if urgent { "high" } else { "normal" })
        .header("Authorization", vapid(&t.endpoint, &t.vapid, now_s))
        .body(body)
        .send()
        .await;
    match sent.map(|r| r.status()) {
        Ok(st) if st.is_success() => {}
        Ok(StatusCode::NOT_FOUND | StatusCode::GONE) => {
            log::info!("webpush: device {device_id}'s subscription is gone, cleared");
            if let Err(e) = app.state::<App>().db.remote_device_set_push(device_id, None) {
                log::warn!("webpush: subscription not cleared: {e}");
            }
            super::emit_changed(app);
        }
        Ok(st) => log::info!("webpush: push service answered HTTP {}", st.as_u16()),
        Err(e) => log::info!("webpush: push service unreachable: {}", e.without_url()),
    }
}

pub fn subscribe(app: &AppHandle, req_id: u32, device_id: &str, sub: Option<PushSub>) -> RemoteEvent {
    let s = app.state::<App>();
    if sub.is_some() && !s.db.settings().is_ok_and(|v| v.remote.alerts) {
        return super::rpc_error(req_id, "alerts_off", "Alerts to paired devices are off on this PC. Turn them on in RoALT Settings → Remote.".into());
    }
    if sub.as_ref().is_some_and(|p| p.target().is_none()) {
        return super::rpc_error(req_id, "bad_request", "This browser's push subscription can't be used.".into());
    }
    let json = sub.map(|p| serde_json::to_string(&p).unwrap_or_default());
    match s.db.remote_device_set_push(device_id, json.as_deref()) {
        Ok(_) => {
            super::emit_changed(app);
            RemoteEvent::RpcResult { req_id, ok: true, data: Some(serde_json::json!({ "alerts": json.is_some() })), error: None, code: None }
        }
        Err(e) => {
            log::warn!("webpush: subscription not saved: {e}");
            super::rpc_error(req_id, "internal", "RoALT couldn't save this.".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use p256::ecdsa::VerifyingKey;
    use p256::ecdsa::signature::Verifier;

    use super::*;

    fn b64(s: &str) -> Vec<u8> {
        URL_SAFE_NO_PAD.decode(s.replace([' ', '\n'], "")).unwrap()
    }

    #[test]
    fn rfc8291_appendix_a_vector() {
        let ua: [u8; 65] = b64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4").try_into().unwrap();
        let auth: [u8; 16] = b64("BTBZMqHH6r4Tts7J_aSIgg").try_into().unwrap();
        let salt: [u8; 16] = b64("DGv6ra1nlYgDCS1FRnbzlw").try_into().unwrap();
        let eph = SecretKey::from_slice(&b64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")).unwrap();
        let got = encrypt(&ua, &auth, b"When I grow up, I want to be a watermelon", salt, &eph).unwrap();
        let want = b64(
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
        );
        assert_eq!(got, want);
    }

    #[test]
    fn vapid_header_verifies() {
        let key = SigningKey::from_slice(&[7u8; 32]).unwrap();
        let endpoint = Url::parse("https://fcm.googleapis.com/wp/abc123").unwrap();
        let header = vapid(&endpoint, &key, 1_000);
        let (t, k) = header.strip_prefix("vapid t=").unwrap().split_once(", k=").unwrap();
        assert_eq!(b64(k), key.verifying_key().to_encoded_point(false).as_bytes());
        let (signed, sig) = t.rsplit_once('.').unwrap();
        let claims: serde_json::Value = serde_json::from_slice(&b64(signed.split_once('.').unwrap().1)).unwrap();
        assert_eq!(claims["aud"], "https://fcm.googleapis.com");
        let exp = claims["exp"].as_u64().unwrap();
        assert!(exp > 1_000 && exp <= 1_000 + 24 * 3600);
        let sig = Signature::from_slice(&b64(sig)).unwrap();
        VerifyingKey::from_sec1_bytes(&b64(k)).unwrap().verify(signed.as_bytes(), &sig).unwrap();
    }

    #[test]
    fn allowed_endpoint_takes_push_services_only() {
        let ok = |s: &str| allowed_endpoint(&Url::parse(s).unwrap());
        assert!(ok("https://fcm.googleapis.com/wp/abc"));
        assert!(ok("https://wns2-par02p.notify.windows.com/w/?token=x"));
        assert!(ok("https://web.push.apple.com/QH"));
        assert!(!ok("http://fcm.googleapis.com/wp/abc"));
        assert!(!ok("https://fcm.googleapis.com:8443/wp/abc"));
        assert!(!ok("https://user@fcm.googleapis.com/wp/abc"));
        assert!(!ok("https://evil.notify.windows.com.example/w"));
        assert!(!ok("https://evilnotify.windows.com/w"));
    }

    #[test]
    fn plain_drops_bold_and_escapes() {
        assert_eq!(plain(r"💥 **Bob \*star\* (@bob\_1)**: the client crashed."), "💥 Bob *star* (@bob_1): the client crashed.");
    }

    #[test]
    fn bucket_lets_six_through_then_one_a_minute_and_counts_the_rest() {
        let t0 = Instant::now();
        let mut b = Bucket::full(t0);
        assert!((0..6).all(|_| b.take(t0) == Some(0)));
        assert_eq!(b.take(t0), None);
        assert_eq!(b.take(t0), None);
        assert_eq!(b.take(t0 + REFILL), Some(2));
        assert_eq!(b.take(t0 + REFILL), None);
    }

    #[test]
    fn a_subscription_needs_valid_keys_and_a_push_host() {
        let ua = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
        let good = PushSub { endpoint: "https://fcm.googleapis.com/wp/x".into(), p256dh: ua.into(), auth: "BTBZMqHH6r4Tts7J_aSIgg".into(), vapid: URL_SAFE_NO_PAD.encode([7u8; 32]) };
        assert!(good.target().is_some());
        assert!(PushSub { endpoint: "https://example.com/x".into(), ..good.clone() }.target().is_none());
        assert!(PushSub { auth: "AAAA".into(), ..good.clone() }.target().is_none());
        assert!(PushSub { p256dh: URL_SAFE_NO_PAD.encode([4u8; 65]), ..good.clone() }.target().is_none());
        assert!(PushSub { vapid: URL_SAFE_NO_PAD.encode([0u8; 32]), ..good }.target().is_none());
    }
}
