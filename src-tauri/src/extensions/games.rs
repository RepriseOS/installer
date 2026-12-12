use super::{mounts, storage, Mount, EDIT};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{self, Cursor, Read};
use std::path::{Path, PathBuf};
use zip::ZipArchive;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const MAX_ZIP: u64 = 128 << 20;
const MAX_EXPANDED: u64 = 256 << 20;
const MANIFEST: &str = "Manifest.plist";

#[derive(Deserialize)]
struct GameFile {
    #[serde(rename = "Path")]
    path: String,
    #[serde(rename = "Size")]
    size: u64,
}

#[derive(Deserialize)]
struct Manifest {
    #[serde(rename = "GUID")]
    id: String,
    #[serde(rename = "Version")]
    version: String,
    #[serde(rename = "Files")]
    files: Vec<GameFile>,
}

#[derive(Serialize)]
pub(super) struct InstalledGame {
    id: String,
    version: String,
}

#[derive(Deserialize)]
pub(crate) struct GameDownload {
    id: String,
    version: String,
    url: String,
    size: u64,
    sha256: String,
}

fn valid_game_id(id: &str) -> bool {
    let mut bytes = id.bytes();
    id.len() <= 32
        && matches!(bytes.next(), Some(b'a'..=b'z' | b'0'..=b'9'))
        && bytes.all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_'))
}

fn safe_path(name: &str) -> bool {
    name.split('/').all(|part| {
        let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
        !part.is_empty()
            && !part.ends_with(['.', ' '])
            && !part
                .bytes()
                .any(|b| b < 32 || b == 127 || b"\\:*?\"<>|".contains(&b))
            && !matches!(stem.as_str(), "CON" | "NUL" | "PRN" | "AUX")
            && !(stem.len() == 4
                && (stem.starts_with("COM") || stem.starts_with("LPT"))
                && stem.as_bytes()[3].is_ascii_digit())
    })
}

fn read_manifest(path: &Path, id: &str) -> Result<Manifest> {
    let file = storage::regular(&path.join(MANIFEST))?;
    if file.metadata()?.len() > 1024 * 1024 {
        return Err("Game manifest is too large".into());
    }
    let manifest: Manifest = plist::from_reader(file)?;
    if manifest.id != id
        || manifest.version.is_empty()
        || manifest.files.iter().any(|f| !safe_path(&f.path))
    {
        return Err("Game manifest identity or file list is invalid".into());
    }
    Ok(manifest)
}

fn exists(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

// Restore the previous installation if renaming the staged directory was interrupted.
fn recover(games: &Path, work: &Path, id: &str) -> Result<()> {
    let old = work.join(id);
    if exists(&old)? {
        if !storage::directory(&old) {
            return Err("Invalid game recovery folder".into());
        }
        if exists(&games.join(id))? {
            if !storage::directory(&games.join(id)) {
                return Err("Invalid game folder".into());
            }
            fs::remove_dir_all(old)?;
        } else {
            fs::rename(old, games.join(id))?;
        }
    }
    Ok(())
}

pub(super) fn inventory(root: &Path) -> Result<Vec<InstalledGame>> {
    let Some(games) = storage::checked_folder(root, "Reprise/Games", false)? else {
        return Ok(vec![]);
    };
    if let Some(work) = storage::checked_folder(root, "Reprise/Data/GameManager/Previous", false)? {
        for entry in fs::read_dir(&work)? {
            let id = entry?.file_name();
            if let Some(id) = id.to_str().filter(|id| valid_game_id(id)) {
                recover(&games, &work, id)?;
            }
        }
    }
    let mut installed = Vec::new();
    for entry in fs::read_dir(&games)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(id) = name.to_str().filter(|s| valid_game_id(s)) else {
            continue;
        };
        if storage::directory(&entry.path()) {
            if let Ok(manifest) = read_manifest(&entry.path(), id) {
                installed.push(InstalledGame {
                    id: manifest.id,
                    version: manifest.version,
                });
            }
        }
    }
    Ok(installed)
}

fn extract(bytes: &[u8], id: &str, version: &str, dest: &Path) -> Result<()> {
    let mut zip = ZipArchive::new(Cursor::new(bytes))?;
    let prefix = format!("Reprise/Games/{id}/");
    let mut files = BTreeMap::new();
    let mut expanded = 0u64;
    if zip.len() > 4096 {
        return Err("Game ZIP contains too many entries".into());
    }
    for i in 0..zip.len() {
        let mut item = zip.by_index(i)?;
        let name = item
            .name()
            .strip_prefix(&prefix)
            .ok_or("Unexpected game ZIP path")?
            .to_owned();
        if item.is_dir() {
            if !name.is_empty() && !safe_path(name.trim_end_matches('/')) {
                return Err("Invalid game directory".into());
            }
            continue;
        }
        expanded = expanded
            .checked_add(item.size())
            .ok_or("Game ZIP is too large")?;
        if expanded > MAX_EXPANDED
            || !safe_path(&name)
            || !item.is_file()
            || item.is_symlink()
            || files
                .insert(name.to_ascii_lowercase(), item.size())
                .is_some()
        {
            return Err("Invalid game ZIP entry".into());
        }
        let target = dest.join(&name);
        fs::create_dir_all(target.parent().unwrap())?;
        let mut out = fs::File::create_new(target)?;
        let size = item.size();
        if io::copy(&mut (&mut item).take(size + 1), &mut out)? != size {
            return Err("Game ZIP size mismatch".into());
        }
        out.sync_all()?;
    }
    let manifest = read_manifest(dest, id)?;
    files.remove("manifest.plist");
    if manifest.version != version
        || manifest.files.len() != files.len()
        || manifest
            .files
            .iter()
            .any(|f| files.remove(&f.path.to_ascii_lowercase()) != Some(f.size))
        || !files.is_empty()
    {
        return Err("Game ZIP contents differ from the manifest".into());
    }
    Ok(())
}

fn preserve_extra_files(
    from: &Path,
    stage: &Path,
    sub: &Path,
    managed: &BTreeSet<PathBuf>,
) -> Result<()> {
    for entry in fs::read_dir(from.join(sub))? {
        let entry = entry?;
        let path = sub.join(entry.file_name());
        let meta = fs::symlink_metadata(entry.path())?;
        if storage::link(&meta) {
            return Err("Game folder contains a link".into());
        }
        if meta.is_dir() {
            preserve_extra_files(from, stage, &path, managed)?;
        } else if !managed.contains(&path) {
            let to = stage.join(&path);
            if exists(&to)? || !meta.is_file() {
                return Err(
                    format!("User file conflicts with game package: {}", path.display()).into(),
                );
            }
            fs::create_dir_all(to.parent().unwrap())?;
            fs::copy(entry.path(), &to)?;
            fs::File::open(to)?.sync_all()?;
        }
    }
    Ok(())
}

fn replace(root: &Path, id: &str, package: Option<(&[u8], &str)>) -> Result<()> {
    if !valid_game_id(id) {
        return Err("Invalid game ID".into());
    }
    let games = storage::checked_folder(root, "Reprise/Games", true)?.unwrap();
    let work = storage::checked_folder(root, "Reprise/Data/GameManager/Previous", true)?.unwrap();
    recover(&games, &work, id)?;
    let dest = games.join(id);
    if package.is_none() && !exists(&dest.join(MANIFEST))? {
        return Ok(());
    }
    let backup = work.join(id);
    let stage = tempfile::tempdir_in(work.parent().unwrap())?;
    if let Some((bytes, version)) = package {
        extract(bytes, id, version, stage.path())?;
    }
    let old = exists(&dest)?;
    if old {
        if !storage::directory(&dest) {
            return Err("Unsafe game folder".into());
        }
        let mut managed = BTreeSet::new();
        if exists(&dest.join(MANIFEST))? {
            for f in read_manifest(&dest, id)?.files {
                managed.insert(PathBuf::from(f.path));
            }
            managed.insert(PathBuf::from(MANIFEST));
        }
        preserve_extra_files(&dest, stage.path(), Path::new(""), &managed)?;
        fs::rename(&dest, &backup)?;
    }
    // Even an empty directory marks a completed removal during crash recovery.
    if let Err(e) = fs::rename(stage.path(), &dest) {
        if old {
            fs::rename(&backup, &dest)?;
        }
        return Err(e.into());
    }
    if old {
        fs::remove_dir_all(backup)?;
    }
    if package.is_none() && fs::read_dir(&dest)?.next().is_none() {
        fs::remove_dir(dest)?;
    }
    Ok(())
}

fn require_homebrew(mount: &Mount) -> Result<()> {
    let installed = storage::inventory(&mount.root)?;
    for copy in installed.iter().filter(|p| p.id == "homebrew") {
        let mut bytes = Vec::new();
        storage::regular(&copy.path)?
            .take(super::MAX_PACKAGE as u64 + 1)
            .read_to_end(&mut bytes)?;
        if mount.device.allows(&super::package::parse(&bytes)?) {
            return Ok(());
        }
    }
    Err("Install a compatible Homebrew extension first".into())
}

#[tauri::command]
pub async fn install_game(token: String, game: GameDownload) -> super::Result<()> {
    tauri::async_runtime::spawn_blocking(move || -> Result<()> {
        if !valid_game_id(&game.id)
            || game.size == 0
            || game.size > MAX_ZIP
            || !game.url.starts_with("https://")
        {
            return Err("Invalid game download".into());
        }
        let mut bytes = Vec::new();
        reqwest::blocking::Client::builder()
            .https_only(true)
            .build()?
            .get(&game.url)
            .send()?
            .error_for_status()?
            .take(game.size + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() as u64 != game.size || format!("{:x}", Sha256::digest(&bytes)) != game.sha256
        {
            return Err("The game download does not match the catalog".into());
        }
        let _guard = EDIT.lock().map_err(|_| "Device is busy")?;
        let mount = mounts::selected(&token)?;
        require_homebrew(&mount)?;
        replace(&mount.root, &game.id, Some((&bytes, &game.version)))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn remove_game(token: String, id: String) -> super::Result<()> {
    tauri::async_runtime::spawn_blocking(move || -> Result<()> {
        let _guard = EDIT.lock().map_err(|_| "Device is busy")?;
        replace(&mounts::selected(&token)?.root, &id, None)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn game_ids_can_start_with_digits() {
        for id in ["2048", "3d-game", "reprise-doom", "game_1"] {
            assert!(valid_game_id(id), "{id:?}");
        }
        assert!(valid_game_id(&"1".repeat(32)));
        assert!(!crate::extensions::package::valid_id("2048"));
    }

    #[test]
    fn game_ids_reject_invalid_names_and_paths() {
        for id in [
            "", "-game", "_game", "Game", ".", "..", "../2048", "2/048", r"2\048", "2:048",
        ] {
            assert!(!valid_game_id(id), "{id:?}");
        }
        assert!(!valid_game_id(&"1".repeat(33)));
    }

    #[test]
    #[ignore = "requires REPRISE_GAME_RELEASES containing the released catalog and ZIPs"]
    fn published_games_install_update_recover_and_remove() {
        let releases = PathBuf::from(std::env::var_os("REPRISE_GAME_RELEASES").unwrap());
        let catalog: serde_json::Value =
            serde_json::from_slice(&fs::read(releases.join("catalog.json")).unwrap()).unwrap();
        let entries = catalog["entries"].as_array().unwrap();
        let games = entries.iter().filter(|entry| entry["kind"] == "game");
        assert!(games.clone().any(|entry| entry["id"] == "2048"));
        let volume = tempfile::tempdir().unwrap();
        let root = volume.path();
        for entry in games {
            let id = entry["id"].as_str().unwrap();
            let version = entry["version"].as_str().unwrap();
            let bytes = fs::read(releases.join(format!("{id}.zip"))).unwrap();
            assert_eq!(
                bytes.len() as u64,
                entry["package"]["size"].as_u64().unwrap()
            );
            assert_eq!(
                format!("{:x}", Sha256::digest(&bytes)),
                entry["package"]["sha256"]
            );
            replace(root, id, Some((&bytes, version))).unwrap();
            let game = root.join("Reprise/Games").join(id);
            let extra = game.join("user.wad");
            fs::write(&extra, b"user").unwrap();
            let old = root.join("Reprise/Data/GameManager/Previous").join(id);
            fs::rename(&game, &old).unwrap();
            assert_eq!(inventory(root).unwrap()[0].version, version);
            assert!(replace(root, id, Some((b"truncated", version))).is_err());
            replace(root, id, Some((&bytes, version))).unwrap();
            assert_eq!(fs::read(&extra).unwrap(), b"user");
            replace(root, id, None).unwrap();
            assert!(inventory(root).unwrap().is_empty());
            assert_eq!(fs::read(&extra).unwrap(), b"user");
        }
    }
}
