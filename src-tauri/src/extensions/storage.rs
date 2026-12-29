use super::{
    package::{parse, valid_id},
    DeviceInfo, Installed, Mount, Result, WritePackage, MAX_PACKAGE,
};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, Metadata},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

pub(super) const PRIMARY: &str = "/Reprise/Extensions/";
/// The firmware image and the companion loader after 0.4.0, under this folder.
pub(super) const FIRMWARE_FOLDER: &str = "Reprise/Firmware";
pub(super) const FIRMWARE_FILES: [&str; 2] = ["reprise.bin", "loader.bin"];
/// The same two files of releases through 0.4.0, at the disk root.
pub(super) const ROOT_FIRMWARE_FILES: [&str; 2] = ["osos-cfw.bin", "cfw-loader.bin"];

pub(super) fn link(m: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    m.file_type().is_symlink()
}

pub(super) fn regular(path: &Path) -> Result<File> {
    let m = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !m.is_file() || link(&m) {
        return Err(format!("Expected an ordinary file: {}", path.display()));
    }
    File::open(path).map_err(|e| e.to_string())
}

pub(super) fn directory(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !link(&m))
}

pub(super) fn file(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && !link(&m))
}

/// Removes the theme packs a RepriseOS release through 0.4.0 read from
/// /themes/default/theme.bin and /themes/dark/theme.bin, and the /themes
/// folder once it is empty. Later firmware does not read them; only runs for
/// such firmware. Other content under /themes stays, links are not followed
/// and a failure only prints; the device still lists.
pub(super) fn remove_themes(root: &Path, device: &DeviceInfo) {
    let themes = root.join("themes");
    if !device.retired_theme_packs || !directory(&themes) {
        return;
    }
    let removed = (|| -> io::Result<()> {
        for name in ["default", "dark"] {
            let pack = themes.join(name);
            if !directory(&pack) {
                continue;
            }
            let file = pack.join("theme.bin");
            match fs::symlink_metadata(&file) {
                Ok(m) if m.is_file() && !link(&m) => fs::remove_file(&file)?,
                Ok(_) => continue,
                Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                Err(e) => return Err(e),
            }
            // Stays if it holds anything else.
            let _ = fs::remove_dir(&pack);
        }
        Ok(())
    })();
    if let Err(e) = removed {
        eprintln!("Theme folder: could not remove {}: {e}", themes.display());
    }
    let _ = fs::remove_dir(&themes);
}

/// Removes the firmware files a RepriseOS release through 0.4.0 booted from
/// the disk root, /osos-cfw.bin and /cfw-loader.bin, once /Reprise/Firmware
/// holds both files of a later firmware; the bootloader of that firmware
/// reads only the folder. Links are not followed and a failure only prints;
/// the device still lists.
pub(super) fn remove_root_firmware(root: &Path, device: &DeviceInfo) {
    let folder = root.join(FIRMWARE_FOLDER);
    if !device.reprise_firmware() || !FIRMWARE_FILES.iter().all(|name| file(&folder.join(name))) {
        return;
    }
    for name in ROOT_FIRMWARE_FILES {
        let path = root.join(name);
        if file(&path) {
            if let Err(e) = fs::remove_file(&path) {
                eprintln!("Root firmware: could not remove {}: {e}", path.display());
            }
        }
    }
}

pub(super) fn write_file(path: &Path, bytes: &[u8], replace: bool) -> io::Result<()> {
    let dir = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    if replace {
        return tmp.persist(path).map(drop).map_err(|e| e.error);
    }
    match tmp.persist_noclobber(path) {
        Ok(_) => Ok(()),
        // Darwin's FAT driver returns ENOTSUP for an exclusive rename.
        // Reserve the name exclusively, then rename the complete file over it.
        #[cfg(target_os = "macos")]
        Err(e)
            if e.error.raw_os_error() == Some(45)
                || e.error.kind() == io::ErrorKind::Unsupported =>
        {
            let reservation = File::create_new(path)?;
            let result = e.file.persist(path);
            drop(reservation);
            if let Err(e) = result {
                fs::remove_file(path)?;
                return Err(e.error);
            }
            Ok(())
        }
        Err(e) => Err(e.error),
    }
}

pub(super) fn checked_folder(root: &Path, which: &str, create: bool) -> Result<Option<PathBuf>> {
    let mut dir = root.to_path_buf();
    for part in which.trim_matches('/').split('/') {
        dir.push(part);
        match fs::symlink_metadata(&dir) {
            Ok(m) if m.is_dir() && !link(&m) => (),
            Ok(_) => return Err("Expected an ordinary folder".into()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if !create {
                    return Ok(None);
                }
                fs::create_dir(&dir).map_err(|e| e.to_string())?;
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(Some(dir))
}

pub(super) fn inventory(root: &Path) -> Result<Vec<Installed>> {
    scan(root).map(|(files, _)| files)
}

pub(super) fn scan(root: &Path) -> Result<(Vec<Installed>, Vec<String>)> {
    let mut files = Vec::new();
    let mut unrecognized = Vec::new();
    if let Some(dir) = checked_folder(root, PRIMARY, false)? {
        for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
            let path = entry.map_err(|e| e.to_string())?.path();
            if !path
                .extension()
                .is_some_and(|s| s.eq_ignore_ascii_case("rvx"))
                || path
                    .file_name()
                    .is_some_and(|s| s.to_string_lossy().starts_with("._"))
            {
                continue;
            }
            let m = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            let display = || format!("{PRIMARY}{}", path.file_name().unwrap().to_string_lossy());
            if !m.is_file() || link(&m) || m.len() > MAX_PACKAGE as u64 {
                unrecognized.push(display());
                continue;
            }
            let mut bytes = Vec::new();
            regular(&path)?
                .take(MAX_PACKAGE as u64 + 1)
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())?;
            if let Ok(pkg) = parse(&bytes) {
                files.push(Installed {
                    enabled: None,
                    sha256: format!("{:x}", Sha256::digest(&bytes)),
                    id: pkg.id,
                    name: pkg.name,
                    version: pkg.version,
                    requires: pkg.requires,
                    library: pkg.library,
                    api: super::api_text(pkg.minimum),
                    firmware_id: format!("{:08x}", pkg.target),
                    sdk: super::api_text(pkg.sdk),
                    path,
                });
            } else {
                unrecognized.push(display());
            }
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    unrecognized.sort();
    Ok((files, unrecognized))
}

pub(super) fn write(
    mount: &Mount,
    request: WritePackage,
    store: Option<&super::catalog::Store>,
) -> Result<()> {
    if request.data.len() > MAX_PACKAGE
        || !valid_id(&request.id)
        || format!("{:x}", Sha256::digest(&request.data)) != request.sha256
    {
        return Err("Invalid extension download".into());
    }
    let pkg = parse(&request.data)?;
    if pkg.id != request.id || pkg.version != request.version || !mount.device.allows(&pkg) {
        return Err("Package identity or RVX compatibility does not match the device".into());
    }
    let installed = inventory(&mount.root)?;
    if let Some(store) = store {
        super::catalog::check_write(store, &mount.device, &installed, &request)?;
    }
    for dep in &pkg.requires {
        if !installed.iter().any(|e| e.id == *dep && e.library) {
            return Err(format!("Missing required library {dep}"));
        }
    }
    let mut copies = installed.iter().filter(|e| e.id == pkg.id);
    let dir = checked_folder(&mount.root, PRIMARY, true)?.unwrap();
    let existing = copies.next();
    if copies.next().is_some() {
        return Err(format!("Multiple copies of {} in {PRIMARY}", pkg.id));
    }
    let path = existing
        .map(|e| e.path.clone())
        .unwrap_or_else(|| dir.join(format!("{}.rvx", pkg.id)));
    write_file(&path, &request.data, existing.is_some()).map_err(|e| e.to_string())
}

pub(super) fn remove(mount: &Mount, id: &str) -> Result<()> {
    if !valid_id(id) {
        return Err("Invalid extension".into());
    }
    let installed = inventory(&mount.root)?;
    if let Some(user) = installed
        .iter()
        .find(|e| e.requires.iter().any(|dep| dep == id))
    {
        return Err(format!("Required by {}", user.name));
    }
    for entry in installed.iter().filter(|e| e.id == id) {
        fs::remove_file(&entry.path).map_err(|e| e.to_string())?;
    }
    Ok(())
}
