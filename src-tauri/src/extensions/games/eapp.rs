use super::{exists, replace, safe_path, storage, valid_game_id, Kind, Manifest, Result, MANIFEST};
use std::collections::BTreeMap;
use std::fs;
use std::io::{BufReader, Cursor, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use zip::{CompressionMethod, ZipArchive};

// Homebrew's packages.c and zip.h limits.
const MAX_MANIFEST: u64 = 128 * 1024;
const MAX_DIRECTORY: u32 = 256 * 1024;
pub(super) const HOMEBREW: semver::Version = semver::Version::new(0, 4, 0);

// The single-file SDK lists the executable in Files. The other assets are
// indexed by the ZIP directory, unlike the installer ZIP's full file list.
fn inspect(mut reader: impl Read + Seek) -> Result<Manifest> {
    // Homebrew requires the directory to end at the final, comment-free ZIP footer.
    let mut end = [0; 22];
    let footer = reader.seek(SeekFrom::End(-22))?;
    reader.read_exact(&mut end)?;
    let count = u16::from_le_bytes([end[10], end[11]]);
    let size = u32::from_le_bytes(end[12..16].try_into().unwrap());
    let start = u32::from_le_bytes(end[16..20].try_into().unwrap());
    if !end.starts_with(b"PK\x05\x06\0\0\0\0")
        || end[8..10] != end[10..12]
        || end[20..] != [0, 0]
        || size > MAX_DIRECTORY
        || u64::from(start) + u64::from(size) != footer
    {
        return Err("Invalid eApp directory".into());
    }
    let mut archive = ZipArchive::new(reader)?;
    if archive.len() != usize::from(count) || archive.central_directory_start() != u64::from(start)
    {
        return Err("Invalid eApp directory".into());
    }
    let mut files = BTreeMap::new();
    for index in 0..archive.len() {
        let file = archive.by_index(index)?;
        if file.compression() != CompressionMethod::Stored
            || file.compressed_size() != file.size()
            || !file.is_file()
            || file.is_symlink()
            || !safe_path(file.name())
            || files
                .insert(file.name().to_ascii_lowercase(), file.size())
                .is_some()
        {
            return Err("Invalid or compressed eApp entry".into());
        }
    }
    let manifest = archive.by_name(MANIFEST)?;
    if manifest.size() > MAX_MANIFEST {
        return Err("Package manifest is too large".into());
    }
    let mut bytes = vec![];
    manifest.take(MAX_MANIFEST + 1).read_to_end(&mut bytes)?;
    let manifest: Manifest = plist::from_bytes(&bytes)?;
    let image = format!("{}.eapp", manifest.id);
    if !valid_game_id(&manifest.id)
        || manifest.version.is_empty()
        || !manifest.files.iter().any(|f| f.path == image && f.size > 0)
        || manifest
            .files
            .iter()
            .any(|f| files.get(&f.path.to_ascii_lowercase()) != Some(&f.size))
    {
        return Err("Invalid eApp manifest".into());
    }
    Ok(manifest)
}

pub(super) fn packages(folder: &Path) -> Result<Vec<(PathBuf, Manifest)>> {
    let mut files = vec![];
    for item in fs::read_dir(folder)? {
        let path = item?.path();
        if !path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("eapp"))
            || path
                .file_name()
                .is_some_and(|s| s.len() >= 128 || s.to_string_lossy().starts_with('.'))
        {
            continue;
        }
        let Ok(file) = storage::regular(&path) else {
            continue;
        };
        if let Ok(manifest) = inspect(BufReader::new(file)) {
            files.push((path, manifest));
        }
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(files)
}

pub(super) fn change(
    root: &Path,
    kind: Kind,
    id: &str,
    download: Option<(&[u8], &str)>,
) -> Result<()> {
    if !valid_game_id(id) {
        return Err("Invalid package ID".into());
    }
    let Some(folder) = storage::checked_folder(root, kind.folder(), download.is_some())? else {
        return Ok(());
    };
    let mut matches = packages(&folder)?
        .into_iter()
        .filter(|(_, manifest)| manifest.id == id);
    let current = matches.next();
    if matches.next().is_some() {
        return Err(
            format!("Multiple .eapp files have the ID {id}. Check the iPod folder first.").into(),
        );
    }
    let Some((bytes, version)) = download else {
        if let Some((path, _)) = current {
            fs::remove_file(path)?;
        }
        return Ok(());
    };
    let manifest = inspect(Cursor::new(bytes))?;
    if manifest.id != id || manifest.version != version {
        return Err("The eApp identity does not match the catalog".into());
    }
    let path = current
        .as_ref()
        .map(|(p, _)| p.clone())
        .unwrap_or_else(|| folder.join(format!("{id}.eapp")));
    let legacy = folder.join(id);
    if exists(&legacy)? && !storage::directory(&legacy) {
        return Err("Unsafe package folder".into());
    }
    let migrating = exists(&legacy.join(MANIFEST))?;
    if migrating {
        super::read_manifest(&legacy, id)?;
    }
    // A folder wins over a file with the same ID. Commit the file first so an
    // interrupted migration still has a usable copy, then retain unmanaged files.
    storage::write_file(&path, bytes, current.is_some())?;
    if migrating {
        replace(root, kind, id, None)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::{write::SimpleFileOptions, ZipWriter};

    fn sample(method: CompressionMethod) -> Vec<u8> {
        let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
        let opts = SimpleFileOptions::default().compression_method(method);
        archive.start_file(MANIFEST, opts).unwrap();
        archive
            .write_all(
                br#"<plist version="1.0"><dict>
            <key>GUID</key><string>sample</string>
            <key>Version</key><string>1.0</string>
            <key>Files</key><array><dict>
            <key>Path</key><string>sample.eapp</string><key>Size</key><integer>3</integer>
            </dict></array></dict></plist>"#,
            )
            .unwrap();
        archive.start_file("sample.eapp", opts).unwrap();
        archive.write_all(b"abc").unwrap();
        archive.finish().unwrap().into_inner()
    }

    #[test]
    fn refuses_compression_bad_directories_and_wrong_ids() {
        let root = tempfile::tempdir().unwrap();
        let install =
            |data: &[u8], id: &str| change(root.path(), Kind::Game, id, Some((data, "1.0")));
        let mut data = sample(CompressionMethod::Stored);
        assert!(install(&sample(CompressionMethod::Deflated), "sample").is_err());
        assert!(install(&data, "wrong").is_err());
        data.push(0);
        assert!(install(&data, "sample").is_err());
        assert!(packages(&root.path().join(Kind::Game.folder()))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn never_clobbers_unrecognized_or_duplicate_files() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join(Kind::Game.folder());
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("sample.eapp");
        fs::write(&path, "custom").unwrap();
        let data = sample(CompressionMethod::Stored);
        let install = || change(root.path(), Kind::Game, "sample", Some((&data, "1.0")));
        assert!(install().is_err());
        assert_eq!(fs::read(&path).unwrap(), b"custom");
        fs::remove_file(path).unwrap();
        install().unwrap();
        fs::write(folder.join("other.eapp"), &data).unwrap();
        assert!(install().is_err());
        assert!(change(root.path(), Kind::Game, "sample", None).is_err());
        assert_eq!(packages(&folder).unwrap().len(), 2);
    }
}
