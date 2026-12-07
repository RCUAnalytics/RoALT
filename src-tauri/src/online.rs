use std::sync::LazyLock;

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

const ONLINE_URL: &str = "https://roalt-online.roalt-counterlive.workers.dev/ping";

static LAUNCH_ID: LazyLock<Uuid> = LazyLock::new(Uuid::new_v4);

#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq, Eq)]
#[ts(export)]
pub struct Online {
    pub online: u32,
    #[serde(default)]
    pub playing: Option<u32>,
    #[serde(default)]
    pub every: Option<u32>,
}

pub async fn ping(playing: usize) -> Option<Online> {
    let http = crate::http::client("online")?;
    crate::http::note(ONLINE_URL, crate::model::Feature::Online);
    let sent = http.post(ONLINE_URL).json(&serde_json::json!({ "id": *LAUNCH_ID, "playing": playing })).send().await;
    parse(&crate::http::text("online", sent, 10_000).await?)
}

fn parse(body: &str) -> Option<Online> {
    serde_json::from_str(body).inspect_err(|e| log::info!("online: counter's answer unreadable: {e}")).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answer() {
        assert_eq!(parse(r#"{"online":128,"playing":540,"every":300}"#), Some(Online { online: 128, playing: Some(540), every: Some(300) }));
        assert_eq!(parse(r#"{"online":128}"#), Some(Online { online: 128, playing: None, every: None }), "an older counter");
        assert_eq!(parse(r#"{"online":-1}"#), None);
        assert_eq!(parse("Not found"), None);
        assert_eq!(serde_json::json!({ "id": *LAUNCH_ID })["id"].as_str().map(str::len), Some(36), "a plain hyphenated uuid");
    }

    #[tokio::test]
    #[ignore]
    async fn live() {
        let n = ping(0).await;
        println!("online: {n:?}");
        assert!(n.is_some_and(|n| n.online >= 1));
    }
}
