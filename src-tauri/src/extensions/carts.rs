//! PodBox Arcade games: single `.pbg` files the Homebrew extension opens.
//!
//! A cart is chunks: a tag of four letters, the payload's size, the payload and
//! its CRC-32, numbers little-endian. `PBG1` comes first and holds the game's
//! id. `META` holds texts, each a tag byte and a 16-bit length before it.
//!
//! The file has no field for a licence. RepriseOS Info reads it from a folder
//! named after the cart's id, which is written here beside each installed game.

use super::games::{exists, fetch, require_homebrew, safe_path, valid_game_id, Kind};
use super::{mounts, storage, EDIT};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const MAX_CART: u64 = 8 << 20;
const LICENCES: &str = "Reprise/Data/Extensions/homebrew/licences";
const LICENCE_FILES: [&str; 3] = ["Manifest.plist", "NOTICE", "COPYING"];
/// The first Homebrew extension that opens carts.
const HOMEBREW: semver::Version = semver::Version::new(0, 3, 0);

#[derive(Debug, PartialEq)]
struct Cart {
    id: String,
    name: String,
    version: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct InstalledCart {
    cart_id: String,
    kind: Kind,
    file: String,
    name: String,
    version: String,
    sha256: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CartLicence {
    cart_id: String,
    licence: String,
    repository: String,
    notice: String,
    text: String,
}

#[derive(Deserialize)]
pub(crate) struct CartDownload {
    id: String,
    url: String,
    size: u64,
    sha256: String,
}

fn valid_cart_id(id: &str) -> bool {
    id.len() == 16 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn crc32(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(!0, |crc, b| {
        (0..8).fold(crc ^ u32::from(*b), |crc, _| {
            crc >> 1 ^ (0xedb8_8320 & (crc & 1).wrapping_neg())
        })
    })
}

fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .to_owned()
}

/// Reads a whole cart; every chunk has to be complete and undamaged.
fn parse(mut data: &[u8]) -> Result<Cart> {
    let mut cart: Option<Cart> = None;
    while !data.is_empty() {
        let damaged = "The game file is damaged";
        let (head, rest) = data.split_at_checked(8).ok_or(damaged)?;
        let size = u32::from_le_bytes(head[4..].try_into()?) as usize;
        let (payload, rest) = rest.split_at_checked(size).ok_or(damaged)?;
        let (crc, rest) = rest.split_at_checked(4).ok_or(damaged)?;
        if u32::from_le_bytes(crc.try_into()?) != crc32(payload) {
            return Err(damaged.into());
        }
        data = rest;
        match &mut cart {
            None => {
                let id = payload.get(12..20).filter(|_| &head[..4] == b"PBG1");
                let id = id.ok_or("The file is not an Arcade game")?;
                cart = Some(Cart {
                    id: id.iter().map(|b| format!("{b:02x}")).collect(),
                    name: String::new(),
                    version: String::new(),
                });
            }
            Some(cart) if &head[..4] == b"META" => {
                let mut fields = payload;
                while let Some((head, rest)) = fields.split_at_checked(3) {
                    let length = usize::from(u16::from_le_bytes([head[1], head[2]]));
                    let (value, rest) = rest.split_at_checked(length).ok_or(damaged)?;
                    match head[0] {
                        1 => cart.name = text(value),
                        3 => cart.version = text(value),
                        _ => (),
                    }
                    fields = rest;
                }
            }
            Some(_) => (),
        }
    }
    cart.ok_or_else(|| "The game file is empty".into())
}

fn is_cart_name(name: &str) -> bool {
    !name.starts_with('.')
        && Path::new(name)
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("pbg"))
}

/// The readable carts at the top of a library folder, in the order of their
/// file names. Homebrew lists the first of several with one id.
fn read_folder(folder: &Path) -> Result<Vec<(PathBuf, Cart, String)>> {
    let mut names = Vec::new();
    for entry in fs::read_dir(folder)? {
        if let Ok(name) = entry?.file_name().into_string() {
            if is_cart_name(&name) {
                names.push(name);
            }
        }
    }
    names.sort_by_key(|name| name.to_ascii_lowercase());
    let mut carts = Vec::new();
    for name in names {
        let path = folder.join(name);
        let Ok(file) = storage::regular(&path) else {
            continue;
        };
        let mut bytes = Vec::new();
        let read = file.take(MAX_CART + 1).read_to_end(&mut bytes);
        if read.is_err() || bytes.len() as u64 > MAX_CART {
            continue;
        }
        if let Ok(cart) = parse(&bytes) {
            carts.push((path, cart, format!("{:x}", Sha256::digest(&bytes))));
        }
    }
    Ok(carts)
}

/// What is left of a cart after an interrupted copy.
fn is_cut_short(path: &Path) -> bool {
    let mut bytes = Vec::new();
    let Ok(file) = storage::regular(path) else {
        return false;
    };
    if file.take(MAX_CART + 1).read_to_end(&mut bytes).is_err() || bytes.len() as u64 > MAX_CART {
        return false;
    }
    bytes.is_empty() || bytes.starts_with(b"PBG1") && parse(&bytes).is_err()
}

fn licence_folder(root: &Path, cart_id: &str) -> Result<Option<PathBuf>> {
    let folder = storage::checked_folder(root, LICENCES, false)?;
    Ok(folder
        .map(|folder| folder.join(cart_id))
        .filter(|folder| storage::directory(folder)))
}

pub(super) fn inventory(root: &Path) -> Result<Vec<InstalledCart>> {
    let mut installed: Vec<InstalledCart> = Vec::new();
    for kind in [Kind::Game, Kind::App] {
        let Some(folder) = storage::checked_folder(root, kind.folder(), false)? else {
            continue;
        };
        for (path, cart, sha256) in read_folder(&folder)? {
            if installed
                .iter()
                .any(|other| other.kind == kind && other.cart_id == cart.id)
            {
                continue;
            }
            let file = path.file_name().unwrap().to_string_lossy().into_owned();
            installed.push(InstalledCart {
                name: if cart.name.is_empty() {
                    file.clone()
                } else {
                    cart.name
                },
                cart_id: cart.id,
                kind,
                file,
                version: cart.version,
                sha256,
            });
        }
    }
    Ok(installed)
}

/// Writes a file beside its place and moves it there, so an interrupted copy
/// never stands in for a game. The name starts with a dot, which hides it from
/// the iPod's lists.
fn write(path: &Path, bytes: &[u8]) -> Result<()> {
    if exists(path)? && !storage::file(path) {
        return Err(format!("Expected an ordinary file: {}", path.display()).into());
    }
    let name = path.file_name().unwrap().to_string_lossy();
    let part = path.with_file_name(format!(".{name}.part"));
    if exists(&part)? {
        fs::remove_file(&part)?;
    }
    let written = (|| -> Result<()> {
        let mut out = fs::File::create_new(&part)?;
        out.write_all(bytes)?;
        out.sync_all()?;
        drop(out);
        fs::rename(&part, path)?;
        Ok(())
    })();
    if written.is_err() {
        let _ = fs::remove_file(&part);
    }
    written
}

fn write_licence(root: &Path, licence: &CartLicence) -> Result<()> {
    if !valid_cart_id(&licence.cart_id) || licence.licence.is_empty() || licence.text.is_empty() {
        return Err("Invalid game licence".into());
    }
    let folder = storage::checked_folder(root, LICENCES, true)?
        .unwrap()
        .join(&licence.cart_id);
    if !exists(&folder)? {
        fs::create_dir(&folder)?;
    } else if !storage::directory(&folder) {
        return Err("Unsafe licence folder".into());
    }
    let mut manifest = plist::Dictionary::new();
    manifest.insert("License".into(), licence.licence.clone().into());
    manifest.insert("Repository".into(), licence.repository.clone().into());
    let mut bytes = Vec::new();
    plist::to_writer_xml(&mut bytes, &manifest)?;
    for (name, bytes) in [
        ("COPYING", licence.text.as_bytes()),
        ("NOTICE", licence.notice.as_bytes()),
        ("Manifest.plist", &bytes),
    ] {
        let file = folder.join(name);
        if fs::read(&file).ok().as_deref() != Some(bytes) {
            write(&file, bytes)?;
        }
    }
    Ok(())
}

/// Brings the licence of a game on the iPod up to date with the catalog's.
fn refresh_licence(root: &Path, licence: &CartLicence) -> Result<()> {
    for kind in [Kind::Game, Kind::App] {
        let Some(folder) = storage::checked_folder(root, kind.folder(), false)? else {
            continue;
        };
        let carts = read_folder(&folder)?;
        if carts.iter().any(|(_, cart, _)| cart.id == licence.cart_id) {
            return write_licence(root, licence);
        }
    }
    Ok(())
}

fn install(root: &Path, kind: Kind, id: &str, bytes: &[u8], licence: &CartLicence) -> Result<()> {
    if !valid_game_id(id) || !safe_path(id) {
        return Err("Invalid game ID".into());
    }
    if parse(bytes)?.id != licence.cart_id {
        return Err("The game file is not the one in the catalog".into());
    }
    let folder = storage::checked_folder(root, kind.folder(), true)?.unwrap();
    let found = read_folder(&folder)?
        .into_iter()
        .find(|(_, cart, _)| cart.id == licence.cart_id);
    let target = match found {
        // A copy the user renamed keeps its name.
        Some((path, ..)) => path,
        None => {
            let path = folder.join(format!("{id}.pbg"));
            if exists(&path)? && !is_cut_short(&path) {
                return Err(format!("Another file has the name {id}.pbg").into());
            }
            path
        }
    };
    write_licence(root, licence)?;
    write(&target, bytes)
}

fn remove(root: &Path, kind: Kind, cart_id: &str) -> Result<()> {
    if !valid_cart_id(cart_id) {
        return Err("Invalid game ID".into());
    }
    let mut kept = false;
    for library in [Kind::Game, Kind::App] {
        let Some(folder) = storage::checked_folder(root, library.folder(), false)? else {
            continue;
        };
        for (path, cart, _) in read_folder(&folder)? {
            if cart.id == cart_id {
                if library == kind {
                    fs::remove_file(path)?;
                } else {
                    kept = true;
                }
            }
        }
    }
    if let Some(folder) = licence_folder(root, cart_id)?.filter(|_| !kept) {
        for name in LICENCE_FILES {
            let file = folder.join(name);
            if storage::file(&file) {
                fs::remove_file(file)?;
            }
        }
        // Stays if it holds anything else.
        let _ = fs::remove_dir(folder);
    }
    Ok(())
}

async fn run(work: impl FnOnce() -> Result<()> + Send + 'static) -> super::Result<()> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn install_cart(
    token: String,
    kind: Kind,
    cart: CartDownload,
    licence: CartLicence,
) -> super::Result<()> {
    run(move || {
        let bytes = fetch(&cart.url, cart.size, &cart.sha256, MAX_CART)?;
        let _guard = EDIT.lock().map_err(|_| "Device is busy")?;
        let mount = mounts::selected(&token)?;
        require_homebrew(&mount, Some(&HOMEBREW))?;
        install(&mount.root, kind, &cart.id, &bytes, &licence)
    })
    .await
}

#[tauri::command]
pub async fn remove_cart(token: String, kind: Kind, cart_id: String) -> super::Result<()> {
    run(move || {
        let _guard = EDIT.lock().map_err(|_| "Device is busy")?;
        remove(&mounts::selected(&token)?.root, kind, &cart_id)
    })
    .await
}

/// For a catalog game the user copied by hand, or a licence that changed since.
#[tauri::command]
pub async fn license_cart(token: String, licence: CartLicence) -> super::Result<()> {
    run(move || {
        let _guard = EDIT.lock().map_err(|_| "Device is busy")?;
        refresh_licence(&mounts::selected(&token)?.root, &licence)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0123456789abcdef";

    fn chunk(tag: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut out = tag.to_vec();
        out.extend((payload.len() as u32).to_le_bytes());
        out.extend(payload);
        out.extend(crc32(payload).to_le_bytes());
        out
    }

    fn cart(id: &str, version: &str) -> Vec<u8> {
        let mut head = vec![0; 12];
        head.extend((0..8).map(|i| u8::from_str_radix(&id[i * 2..i * 2 + 2], 16).unwrap()));
        let mut meta = Vec::new();
        for (tag, value) in [(1, "Marbles"), (3, version)] {
            meta.push(tag);
            meta.extend((value.len() as u16).to_le_bytes());
            meta.extend(value.as_bytes());
        }
        [
            chunk(b"PBG1", &head),
            chunk(b"META", &meta),
            chunk(b"CODE", b"abc"),
        ]
        .concat()
    }

    fn licence(id: &str) -> CartLicence {
        CartLicence {
            cart_id: id.into(),
            licence: "0BSD, CC-BY-NC-SA-4.0".into(),
            repository: "https://example.test/marbles".into(),
            notice: "Marbles by Someone & Co".into(),
            text: "The licence".into(),
        }
    }

    fn put(root: &Path, bytes: &[u8]) -> Result<()> {
        install(root, Kind::Game, "marbles", bytes, &licence(ID))
    }

    #[test]
    fn reads_a_cart_and_refuses_damaged_ones() {
        assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
        let good = cart(ID, "1.0");
        let expected = Cart {
            id: ID.into(),
            name: "Marbles".into(),
            version: "1.0".into(),
        };
        assert_eq!(parse(&good).unwrap(), expected);
        for length in 0..good.len() {
            // Only a cut between two chunks leaves a shorter cart.
            let rest = &good[length..];
            let whole = rest.starts_with(b"META") || rest.starts_with(b"CODE");
            assert_eq!(parse(&good[..length]).is_ok(), whole, "{length}");
        }
        for at in [8, 27, good.len() - 5, good.len() - 1] {
            let mut bad = good.clone();
            bad[at] ^= 1;
            assert!(parse(&bad).is_err(), "{at}");
        }
        assert!(parse(&chunk(b"META", &[0; 20])).is_err());
        assert!(parse(&chunk(b"PBG1", &[0; 19])).is_err());
    }

    #[test]
    fn installs_updates_and_removes_with_the_licence() {
        let volume = tempfile::tempdir().unwrap();
        let root = volume.path();
        put(root, &cart(ID, "1.0")).unwrap();
        let file = root.join("Reprise/Games/marbles.pbg");
        let licences = root.join(LICENCES).join(ID);
        assert_eq!(fs::read(&file).unwrap(), cart(ID, "1.0"));
        assert_eq!(fs::read(licences.join("COPYING")).unwrap(), b"The licence");
        let manifest = fs::read_to_string(licences.join("Manifest.plist")).unwrap();
        assert!(manifest.contains("<key>License</key>"));
        assert!(manifest.contains("<string>0BSD, CC-BY-NC-SA-4.0</string>"));

        let renamed = root.join("Reprise/Games/My Marbles.PBG");
        fs::rename(&file, &renamed).unwrap();
        fs::write(root.join("Reprise/Games/._My Marbles.PBG"), b"x").unwrap();
        put(root, &cart(ID, "1.1")).unwrap();
        assert!(!file.exists());
        let installed = inventory(root).unwrap();
        assert_eq!(installed.len(), 1);
        assert_eq!(installed[0].file, "My Marbles.PBG");
        assert_eq!(installed[0].version, "1.1");

        fs::create_dir_all(root.join("Reprise/Apps")).unwrap();
        fs::copy(&renamed, root.join("Reprise/Apps/copy.pbg")).unwrap();
        remove(root, Kind::Game, ID).unwrap();
        assert!(!renamed.exists() && licences.exists());
        remove(root, Kind::App, ID).unwrap();
        assert!(!licences.exists());
        assert!(inventory(root).unwrap().is_empty());
    }

    #[test]
    fn a_copy_by_hand_counts_and_gets_its_licence() {
        let volume = tempfile::tempdir().unwrap();
        let root = volume.path();
        fs::create_dir_all(root.join("Reprise/Games")).unwrap();
        fs::write(root.join("Reprise/Games/a.pbg"), cart(ID, "1.0")).unwrap();
        fs::write(root.join("Reprise/Games/bad.pbg"), &cart(ID, "1.0")[..30]).unwrap();
        assert_eq!(inventory(root).unwrap().len(), 1);
        let notice = root.join(LICENCES).join(ID).join("NOTICE");
        refresh_licence(root, &licence(ID)).unwrap();
        assert_eq!(fs::read(&notice).unwrap(), b"Marbles by Someone & Co");
        let mut changed = licence(ID);
        changed.notice = "Marbles by Someone Else".into();
        refresh_licence(root, &changed).unwrap();
        assert_eq!(fs::read(&notice).unwrap(), b"Marbles by Someone Else");

        let gone = "ffffffffffffffff";
        refresh_licence(root, &licence(gone)).unwrap();
        assert!(!root.join(LICENCES).join(gone).exists());
    }

    #[test]
    fn a_copy_cut_short_is_replaced() {
        let volume = tempfile::tempdir().unwrap();
        let root = volume.path();
        let file = root.join("Reprise/Games/marbles.pbg");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        for length in [0, 30] {
            fs::write(&file, &cart(ID, "1.0")[..length]).unwrap();
            put(root, &cart(ID, "1.0")).unwrap();
            assert_eq!(fs::read(&file).unwrap(), cart(ID, "1.0"));
        }
        fs::write(&file, b"something else").unwrap();
        assert!(put(root, &cart(ID, "1.0")).is_err());
    }

    #[test]
    fn leaves_the_disk_alone_when_it_refuses() {
        let volume = tempfile::tempdir().unwrap();
        let root = volume.path();
        assert!(put(root, &cart("ffffffffffffffff", "1.0")).is_err());
        assert!(put(root, b"PBG1").is_err());
        assert!(!root.join("Reprise").exists());

        let games = root.join("Reprise/Games");
        fs::create_dir_all(&games).unwrap();
        fs::write(games.join("marbles.pbg"), cart("ffffffffffffffff", "1.0")).unwrap();
        assert!(put(root, &cart(ID, "1.0")).is_err());
        assert_eq!(
            fs::read(games.join("marbles.pbg")).unwrap(),
            cart("ffffffffffffffff", "1.0")
        );
        assert!(!root.join(LICENCES).exists());
        for id in ["", "../../../../etc", "0123456789ABCDEF", "0123456789abcde"] {
            assert!(remove(root, Kind::Game, id).is_err());
            assert!(write_licence(root, &licence(id)).is_err());
        }
    }

    #[test]
    fn a_leftover_of_an_interrupted_copy_is_replaced() {
        let volume = tempfile::tempdir().unwrap();
        let root = volume.path();
        let games = root.join("Reprise/Games");
        fs::create_dir_all(&games).unwrap();
        fs::write(games.join(".marbles.pbg.part"), b"half").unwrap();
        assert!(inventory(root).unwrap().is_empty());
        put(root, &cart(ID, "1.0")).unwrap();
        assert_eq!(fs::read_dir(games).unwrap().count(), 1);
    }

    #[test]
    #[ignore = "requires REPRISE_GAME_RELEASES containing the released catalog and .pbg files"]
    fn published_carts_install_and_remove() {
        let releases = PathBuf::from(std::env::var_os("REPRISE_GAME_RELEASES").unwrap());
        let catalog: serde_json::Value =
            serde_json::from_slice(&fs::read(releases.join("catalog.json")).unwrap()).unwrap();
        let carts = catalog["carts"].as_array().unwrap();
        assert!(!carts.is_empty());
        let volume = tempfile::tempdir().unwrap();
        let root = volume.path();
        let text = |value: &serde_json::Value| value.as_str().unwrap().to_owned();
        for entry in carts {
            let id = text(&entry["id"]);
            let bytes = fs::read(releases.join(format!("{id}.pbg"))).unwrap();
            let sha256 = format!("{:x}", Sha256::digest(&bytes));
            assert_eq!(sha256, entry["package"]["sha256"]);
            let names: Vec<_> = entry["license"]
                .as_array()
                .unwrap()
                .iter()
                .map(text)
                .collect();
            let licence = CartLicence {
                cart_id: text(&entry["cart_id"]),
                licence: names.join(", "),
                repository: format!("https://github.com/{}", text(&entry["repo"])),
                notice: text(&entry["notice"]),
                text: text(&entry["license_text"]),
            };
            install(root, Kind::Game, &id, &bytes, &licence).unwrap();
        }
        let installed = inventory(root).unwrap();
        assert_eq!(installed.len(), carts.len());
        for cart in installed {
            assert!(!cart.version.is_empty());
            assert!(licence_folder(root, &cart.cart_id).unwrap().is_some());
            remove(root, Kind::Game, &cart.cart_id).unwrap();
        }
        assert!(inventory(root).unwrap().is_empty());
    }
}
