//! RepriseOS CFWP preferences for the next boot. The OFF1 record contains
//! NUL-terminated manifest IDs, including packages temporarily absent.
use super::{package::valid_id, storage, word, Installed, Mount, Result};
use std::{
    fs,
    io::{ErrorKind, Read},
    path::Path,
};

const DIR: &str = "Reprise/Data/Core";
const LIMIT: usize = 4096;
const MAGIC: u32 = 0x50574643;
const OFF1: u32 = 0x3146464f;

/// RVX API 2.34 added the startup switches.
fn supported(m: &Mount) -> bool {
    m.device
        .api
        .as_deref()
        .and_then(|v| v.split_once('.'))
        .and_then(|(major, minor)| Some((major.parse::<u32>().ok()?, minor.parse::<u32>().ok()?)))
        .is_some_and(|api| api >= (2, 34))
}

fn ordinary(copy: &Installed) -> bool {
    !copy.library && copy.id != "extension-management"
}

fn checksum(bytes: &[u8]) -> u32 {
    bytes.iter().fold(2166136261, |h, b| {
        (h ^ u32::from(*b)).wrapping_mul(16777619)
    })
}

fn decode(bytes: &[u8]) -> Option<Vec<String>> {
    let end = word(bytes, 8)? as usize;
    let records = bytes.get(16..end)?;
    if word(bytes, 0)? != MAGIC
        || word(bytes, 4)? != 1
        || end > LIMIT
        || word(bytes, 12)? != checksum(records)
    {
        return None;
    }
    if records.is_empty() {
        return Some(vec![]);
    }
    let size = word(records, 4)? as usize;
    if size > LIMIT - 24
        || word(records, 0)? != OFF1
        || records.len() != 8 + size.next_multiple_of(4)
    {
        return None;
    }
    let ids = std::str::from_utf8(&records[8..8 + size]).ok()?;
    if size != 0 && !ids.ends_with('\0') {
        return None;
    }
    ids.split_terminator('\0')
        .map(|s| valid_id(s).then(|| s.to_owned()))
        .collect()
}

fn encode(ids: &[String]) -> Result<Vec<u8>> {
    let size: usize = ids.iter().map(|s| s.len() + 1).sum();
    let end = 24 + size.next_multiple_of(4);
    if end > LIMIT {
        return Err("Extension preferences are full".into());
    }
    let mut bytes: Vec<u8> = [MAGIC, 1, end as u32, 0, OFF1, size as u32]
        .into_iter()
        .flat_map(u32::to_le_bytes)
        .collect();
    for id in ids {
        bytes.extend(id.bytes().chain([0]));
    }
    bytes.resize(end, 0);
    let hash = checksum(&bytes[16..]);
    bytes[12..16].copy_from_slice(&hash.to_le_bytes());
    Ok(bytes)
}

fn read(path: &Path) -> Result<Option<Vec<u8>>> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
        Ok(_) => {
            let mut bytes = vec![];
            storage::regular(path)?
                .take(LIMIT as u64)
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())?;
            Ok(Some(bytes))
        }
    }
}

#[derive(Default)]
struct Preferences {
    ids: Vec<String>,
    primary: Option<Vec<u8>>,
}

fn load(root: &Path) -> Result<Preferences> {
    let Some(dir) = storage::checked_folder(root, DIR, false)? else {
        return Ok(Preferences::default());
    };
    let primary = read(&dir.join("Extensions"))?;
    if let Some(ids) = primary.as_deref().and_then(decode) {
        return Ok(Preferences { ids, primary });
    }
    if let Some(ids) = read(&dir.join("Extensions.bak"))?
        .as_deref()
        .and_then(decode)
    {
        return Ok(Preferences { ids, primary: None });
    }
    // The firmware starts every extension when neither file holds a valid list,
    // and the next change rewrites the primary.
    Ok(Preferences::default())
}

pub(super) fn annotate(m: &Mount, installed: &mut [Installed]) {
    if !supported(m) {
        return;
    }
    match load(&m.root) {
        Ok(prefs) => {
            for copy in installed.iter_mut().filter(|c| ordinary(c)) {
                copy.enabled = Some(!prefs.ids.contains(&copy.id));
            }
        }
        Err(e) => eprintln!("Extension preferences: {e}"),
    }
}

pub(super) fn set(m: &Mount, id: &str, enabled: bool) -> Result<()> {
    if !supported(m)
        || !valid_id(id)
        || !storage::inventory(&m.root)?
            .iter()
            .any(|c| c.id == id && ordinary(c))
    {
        return Err("Startup control is unavailable for this extension".into());
    }
    let mut prefs = load(&m.root)?;
    if prefs.ids.iter().any(|s| s == id) != enabled {
        return Ok(());
    }
    if enabled {
        prefs.ids.retain(|s| s != id);
    } else {
        prefs.ids.push(id.to_owned());
    }
    let bytes = encode(&prefs.ids)?;
    let dir =
        storage::checked_folder(&m.root, DIR, true)?.ok_or("Missing preferences directory")?;
    if let Some(old) = prefs.primary {
        let backup = dir.join("Extensions.bak");
        read(&backup)?;
        storage::write_file(&backup, &old, true).map_err(|e| e.to_string())?;
    }
    storage::write_file(&dir.join("Extensions"), &bytes, true).map_err(|e| e.to_string())
}
