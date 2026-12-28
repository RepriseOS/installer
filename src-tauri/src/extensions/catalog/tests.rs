use super::*;
use ed25519_dalek::{Signer, SigningKey};
use reqwest::blocking::Client;
use std::{collections::BTreeSet, fs};

fn record(id: &str, v: &str, sdk: &str) -> Value {
    let sha = "a".repeat(64);
    json!({"version":v,"package":{"size":20,"sha256":sha,"url":format!("assets/{id}/{sha}/{id}.rvx")},
        "status":"available","channel":"stable","api":"2.12","firmware_id":"660eb6ff",
        "category":"system","requires":[],"rvx":{"sdk":sdk,"manifest_version":5,"imports":{},"exports":[]}})
}

fn document(revision: u64) -> Value {
    json!({"schema_version":2,"revision":revision,"extensions":[
        {"id":"app","releases":[record("app", "1.0.0", "2.20")]}]})
}

#[test]
fn configured_key_is_valid() {
    if Store::configured() {
        let tmp = tempfile::tempdir().unwrap();
        Store::new(tmp.path().into()).unwrap();
    }
}

fn target() -> Target {
    Target {
        api: 0x20014,
        floor: 0x2000c,
        firmware: 0x660eb6ff,
        version: Some(Version::new(0, 6, 0)),
    }
}

#[test]
fn rejects_stale_conflicting_or_corrupt_index() {
    let tmp = tempfile::tempdir().unwrap();
    let signer = SigningKey::from_bytes(&[9; 32]);
    let store = Store {
        root: tmp.path().into(),
        key: signer.verifying_key(),
        client: Client::new(),
    };
    let signed = |doc: &Value| {
        let raw = serde_json::to_vec(doc).unwrap();
        [signer.sign(&raw).to_bytes().as_slice(), &raw].concat()
    };
    let mut bytes = signed(&document(2));
    store.accept(&bytes).unwrap();
    bytes[70] ^= 1;
    assert!(store.accept(&bytes).is_err());
    assert!(store.accept(&signed(&document(1))).is_err());
    let mut conflict = document(2);
    conflict["extra"] = json!(true);
    assert!(store.accept(&signed(&conflict)).is_err());
    assert_eq!(store.cached().unwrap().revision, 2);
}

#[test]
#[ignore = "set REPRISE_CATALOG_FIXTURE to a signed v2 catalog and its assets"]
fn replay_signed_catalog() {
    let path = std::path::PathBuf::from(std::env::var("REPRISE_CATALOG_FIXTURE").unwrap());
    let tmp = tempfile::tempdir().unwrap();
    let store = Store::new(tmp.path().into()).unwrap();
    let mut bytes = fs::read(path.join("catalog-v2.json.sig")).unwrap();
    bytes.extend(fs::read(path.join("catalog-v2.json")).unwrap());
    let catalog = store.accept(&bytes).unwrap();
    let selected = catalog.select(Some(&target()), &BTreeSet::new());
    for (id, r) in &selected {
        let data = fs::read(path.join(&r.package.url)).unwrap();
        validate_package(r, id, &data).unwrap();
        fs::write(store.root.join(&r.package.sha256), &data).unwrap();
        assert_eq!(store.package(id, r).unwrap(), data);
    }
    assert!(selected.contains_key("equalizer"));
    assert!(selected.contains_key("dsp"));
    assert_eq!(selected.len(), catalog.extensions.len());
}

#[test]
fn firmware_prerelease_includes_beta_but_respects_policy_and_api() {
    let mut doc = document(1);
    let releases = doc["extensions"][0]["releases"].as_array_mut().unwrap();
    for (version, channel, api, status) in [
        ("1.1.0", "beta", "2.12", "available"),
        ("1.2.0", "beta", "2.21", "available"),
        ("1.3.0", "beta", "2.12", "withdrawn"),
        ("1.4.0", "nightly", "2.12", "available"),
    ] {
        let mut release = record("app", version, "2.21");
        release["channel"] = json!(channel);
        release["status"] = json!(status);
        release["api"] = json!(api);
        releases.insert(0, release);
    }
    let chosen = |t: Option<&Target>| {
        let catalog = for_target(serde_json::from_value(doc.clone()).unwrap(), t).unwrap();
        catalog.select(t, &BTreeSet::new())["app"].version.clone()
    };
    assert_eq!(chosen(None), "1.0.0");
    let mut device = target();
    assert_eq!(chosen(Some(&device)), "1.0.0");
    device.version = Some(Version::parse("0.6.0-beta.1").unwrap());
    assert_eq!(chosen(Some(&device)), "1.1.0");
}
