use super::{
    mounts::{discover, inspect, read_mounts},
    package::parse,
    storage::{folder, inventory, remove, PRIMARY},
    *,
};
use sha2::{Digest, Sha256};
use std::fs;

fn write(mount: &Mount, request: WritePackage) -> Result<()> {
    storage::write(mount, request, None)
}

fn image(version: &str) -> Vec<u8> {
    core(version, 0x10051)
}

fn core(version: &str, api: u32) -> Vec<u8> {
    let mut bytes =
        format!("\0Build: abc12345-dirty\0RepriseOS {version}\0RepriseRVX1\0").into_bytes();
    bytes.extend(api.to_le_bytes());
    bytes.extend(0x660eb6ffu32.to_le_bytes());
    bytes
}

fn request(id: &str, version: &str, minor: u32, dependency: Option<&str>) -> WritePackage {
    packed(id, version, minor, 0x10061, dependency)
}

/// A package whose manifest asks for API 1.`minor`, packed by SDK `sdk`.
fn packed(id: &str, version: &str, minor: u32, sdk: u32, dependency: Option<&str>) -> WritePackage {
    packed_at(id, version, 0x10000 + minor, sdk, dependency)
}

/// The bytes of a package for API `api`.
pub(crate) fn package_bytes(id: &str, version: &str, api: u32) -> Vec<u8> {
    packed_at(id, version, api, api, None).data
}

/// A package whose manifest asks for API `minimum`, a whole API word.
fn packed_at(
    id: &str,
    version: &str,
    minimum: u32,
    sdk: u32,
    dependency: Option<&str>,
) -> WritePackage {
    let mut manifest = vec![0; 64];
    let mut strings = Vec::new();
    let texts = [
        id,
        id,
        "extension",
        version,
        "author",
        "MIT",
        "https://example.org/r",
        "",
    ];
    for (index, value) in texts.into_iter().enumerate() {
        manifest[28 + index * 2..30 + index * 2]
            .copy_from_slice(&(strings.len() as u16).to_le_bytes());
        strings.extend(value.bytes().chain([0]));
    }
    if let Some(dep) = dependency {
        manifest[52] = 1;
        manifest[46..48].copy_from_slice(&(strings.len() as u16).to_le_bytes());
        strings.extend(dep.bytes().chain([0]));
    }
    manifest[48] = if id == "dsp" { 0 } else { 1 };
    manifest[12] = if id == "dsp" { 4 } else { 0 };
    for (at, value) in [
        (0, 0x464d5652u32),
        (4, 5),
        (8, minimum),
        (16, 1),
        (24, strings.len() as u32),
    ] {
        manifest[at..at + 4].copy_from_slice(&value.to_le_bytes());
    }
    manifest.extend(strings);
    let len = manifest.len() as u32;
    manifest.resize(manifest.len().next_multiple_of(4) + 20, 0);
    let hash = manifest.iter().fold(2166136261u32, |h, b| {
        (h ^ u32::from(*b)).wrapping_mul(16777619)
    });
    let mut data: Vec<_> = [0x30585652u32, 1, sdk, 0x660eb6ff, len, 1, hash]
        .into_iter()
        .flat_map(u32::to_le_bytes)
        .collect();
    data.extend(manifest);
    WritePackage {
        id: id.into(),
        version: version.into(),
        sha256: format!("{:x}", Sha256::digest(&data)),
        data,
    }
}

/// Rewrites the manifest's flags and category and the body hash.
fn relabel(mut data: Vec<u8>, flags: u32, category: u16) -> Vec<u8> {
    data[28 + 12..28 + 16].copy_from_slice(&flags.to_le_bytes());
    data[28 + 48..28 + 50].copy_from_slice(&category.to_le_bytes());
    let hash = data[28..].iter().fold(2166136261u32, |h, b| {
        (h ^ u32::from(*b)).wrapping_mul(16777619)
    });
    data[24..28].copy_from_slice(&hash.to_le_bytes());
    data
}

#[test]
fn a_library_has_the_flag_or_the_old_category() {
    let data = request("dsp", "1.0.0", 74, None).data;
    assert!(package::parse(&data).unwrap().library);
    assert!(
        package::parse(&relabel(data.clone(), 0, 5))
            .unwrap()
            .library
    );
    assert!(
        !package::parse(&relabel(data.clone(), 0, 6))
            .unwrap()
            .library
    );
    assert!(!package::parse(&relabel(data, 0, 9)).unwrap().library);
}

#[test]
#[ignore = "requires REPRISE_V4_PACKAGE and REPRISE_TEST_PACKAGE with rebuilt default extensions"]
fn replace_installed_v4_extensions() {
    let bundle = |key| {
        let path = PathBuf::from(std::env::var_os(key).unwrap());
        reprise_bundle::VerifiedBundle::load_local_zip(&path, env!("CARGO_PKG_VERSION")).unwrap()
    };
    let old = bundle("REPRISE_V4_PACKAGE");
    let new = bundle("REPRISE_TEST_PACKAGE");
    let tmp = tempfile::tempdir().unwrap();
    let mount = Mount {
        root: tmp.path().into(),
        device: firmware::identify(&core("0.5.2", 0x20006), "iPod".into()).unwrap(),
        token: "test".into(),
    };
    let dir = folder(tmp.path(), PRIMARY, true).unwrap().unwrap();
    for key in old.manifest().components["extensions"].files.keys() {
        let bytes = old.file("extensions", key).unwrap();
        assert_eq!(word(bytes, 32), Some(4));
        fs::write(dir.join(format!("old-{key}.rvx")), bytes).unwrap();
    }
    let (installed, unknown) = storage::scan(tmp.path()).unwrap();
    assert!(unknown.is_empty());
    assert_eq!(installed.len(), 10);
    assert!(installed.iter().any(|e| e.id == "dsp" && e.library));
    let eq = installed.iter().find(|e| e.id == "equalizer").unwrap();
    assert_eq!(eq.requires, ["dsp"]);
    for key in ["dsp", "equalizer"] {
        let previous = parse(old.file("extensions", key).unwrap()).unwrap();
        assert!(!mount.device.allows(&previous));
        let data = new.file("extensions", key).unwrap();
        let package = parse(data).unwrap();
        write(
            &mount,
            WritePackage {
                id: package.id,
                version: package.version,
                sha256: format!("{:x}", Sha256::digest(data)),
                data: data.to_vec(),
            },
        )
        .unwrap();
        assert_eq!(fs::read(dir.join(format!("old-{key}.rvx"))).unwrap(), data);
    }
    assert_eq!(inventory(tmp.path()).unwrap().len(), installed.len());
}

#[test]
fn mounted_install_update_and_remove() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir_all(root.join("iPod_Control/Device")).unwrap();
    fs::write(root.join("osos-cfw.bin"), image("Development")).unwrap();
    fs::write(root.join("cfw-loader.bin"), vec![0; 0x25220]).unwrap();
    let mount = inspect(root).unwrap().unwrap();
    assert_eq!(mount.device.api.as_deref(), Some("1.81"));
    let ext = || request("crossfeed", "1.0.0", 78, Some("dsp"));
    assert!(write(&mount, ext())
        .unwrap_err()
        .contains("required library"));
    write(&mount, request("dsp", "1.0.0", 74, None)).unwrap();
    write(&mount, ext()).unwrap();
    assert!(remove(&mount, "dsp", PRIMARY)
        .unwrap_err()
        .contains("Required by"));
    let dir = folder(root, PRIMARY, false).unwrap().unwrap();
    fs::rename(dir.join("crossfeed.rvx"), dir.join("custom-name.rvx")).unwrap();
    write(&mount, request("crossfeed", "1.1.0", 81, Some("dsp"))).unwrap();
    let installed = inventory(root).unwrap();
    let crossfeed = installed.iter().find(|i| i.id == "crossfeed").unwrap();
    assert_eq!(crossfeed.version, "1.1.0");
    assert_eq!(
        (
            crossfeed.api.as_str(),
            crossfeed.firmware_id.as_str(),
            crossfeed.sdk.as_str()
        ),
        ("1.81", "660eb6ff", "1.97")
    );
    assert!(write(&mount, request("crossfeed", "1.2.0", 82, Some("dsp"))).is_err());
    // A copy placed without the installer still reports the API it needs.
    fs::write(
        dir.join("newer.rvx"),
        request("newer", "1.0.0", 84, None).data,
    )
    .unwrap();
    let installed = inventory(root).unwrap();
    assert_eq!(
        installed.iter().find(|i| i.id == "newer").unwrap().api,
        "1.84"
    );
    fs::remove_file(dir.join("newer.rvx")).unwrap();
    remove(&mount, "crossfeed", PRIMARY).unwrap();
    remove(&mount, "dsp", PRIMARY).unwrap();
    assert!(inventory(root).unwrap().is_empty());

    let pkg = request("sample", "1.0.0", 74, None);
    fs::write(dir.join("sample.rvx"), b"unrelated data").unwrap();
    assert!(write(&mount, pkg).is_err());
    assert_eq!(fs::read(dir.join("sample.rvx")).unwrap(), b"unrelated data");
}

#[test]
fn optional_libraries_need_not_be_installed() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir_all(root.join("iPod_Control/Device")).unwrap();
    fs::write(root.join("osos-cfw.bin"), image("Development")).unwrap();
    fs::write(root.join("cfw-loader.bin"), vec![0; 0x25220]).unwrap();
    let mount = inspect(root).unwrap().unwrap();
    let optional = |count| {
        let mut ext = request("night-shift", "1.0.0", 81, Some("reprise"));
        ext.data[28 + 54] = count;
        let hash = ext.data[28..].iter().fold(2166136261u32, |h, b| {
            (h ^ u32::from(*b)).wrapping_mul(16777619)
        });
        ext.data[24..28].copy_from_slice(&hash.to_le_bytes());
        ext.sha256 = format!("{:x}", Sha256::digest(&ext.data));
        ext
    };
    let ext = optional(1);
    assert!(parse(&ext.data).unwrap().requires.is_empty());
    write(&mount, ext).unwrap();
    assert_eq!(inventory(root).unwrap()[0].id, "night-shift");
    // More optional libraries than listed ones.
    assert!(parse(&optional(2).data).is_err());
}

#[test]
fn repository_must_be_an_https_url() {
    let with = |repository: &[u8]| {
        let mut data = request("sample", "1.0.0", 81, None).data;
        let at = data.windows(8).position(|w| w == b"https://").unwrap();
        data[at..at + 21].copy_from_slice(repository);
        let hash = data[28..].iter().fold(2166136261u32, |h, b| {
            (h ^ u32::from(*b)).wrapping_mul(16777619)
        });
        data[24..28].copy_from_slice(&hash.to_le_bytes());
        data
    };
    assert!(parse(&with(b"https://example.org/r")).is_ok());
    assert!(parse(&with(b"http://example.org/r\0")).is_err());
    assert!(parse(&with(b"https://\0\0\0\0\0\0\0\0\0\0\0\0\0")).is_err());
}

#[test]
fn extension_data_moves_to_reprise_on_firmware_that_reads_it() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir_all(root.join("iPod_Control/Device")).unwrap();
    fs::write(root.join("cfw-loader.bin"), vec![0; 0x25220]).unwrap();
    let old = root.join("Revola/Data/Extensions");
    let new = root.join("Reprise/Data/Extensions");
    let probe = || read_mounts(vec![root.into()], None).unwrap().unwrap();

    // The 0.4.0 firmware reads /Revola/Data: the folder stays.
    fs::create_dir_all(old.join("night-shift/.settings")).unwrap();
    fs::write(old.join("night-shift/.settings/0001"), b"on").unwrap();
    fs::write(root.join("osos-cfw.bin"), image("0.4.0")).unwrap();
    assert!(probe().snapshot.is_some());
    assert!(old.join("night-shift/.settings/0001").is_file());
    assert!(!root.join("Reprise/Data").exists());

    let mut dev = core("Development", 0x10059);
    fs::write(root.join("osos-cfw.bin"), &dev).unwrap();
    assert!(probe().snapshot.is_some());
    assert!(old.join("night-shift/.settings/0001").is_file());

    dev.extend_from_slice(b"/Reprise/Data/Extensions/\0");
    fs::write(root.join("osos-cfw.bin"), dev).unwrap();
    assert!(probe().snapshot.is_some());
    assert_eq!(
        fs::read(new.join("night-shift/.settings/0001")).unwrap(),
        b"on"
    );
    assert!(!root.join("Revola").join("Data").exists());
    assert!(probe().snapshot.is_some());
    assert_eq!(
        fs::read(new.join("night-shift/.settings/0001")).unwrap(),
        b"on"
    );

    // A folder already on the Reprise side is kept; the others still move.
    fs::create_dir_all(old.join("night-shift/.settings")).unwrap();
    fs::write(old.join("night-shift/.settings/0001"), b"stale").unwrap();
    fs::create_dir_all(old.join("balance")).unwrap();
    fs::write(old.join("balance/left"), b"3").unwrap();
    assert!(probe().snapshot.is_some());
    assert_eq!(
        fs::read(new.join("night-shift/.settings/0001")).unwrap(),
        b"on"
    );
    assert_eq!(fs::read(new.join("balance/left")).unwrap(), b"3");
    assert_eq!(
        fs::read(old.join("night-shift/.settings/0001")).unwrap(),
        b"stale"
    );
    assert!(!old.join("balance").exists());
}

#[test]
fn theme_packs_leave_an_ipod_whose_firmware_no_longer_reads_them() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir_all(root.join("iPod_Control/Device")).unwrap();
    fs::write(root.join("cfw-loader.bin"), vec![0; 0x25220]).unwrap();
    let themes = root.join("themes");
    let packs = || {
        for name in ["default", "dark"] {
            fs::create_dir_all(themes.join(name)).unwrap();
            fs::write(themes.join(name).join("theme.bin"), name).unwrap();
        }
    };
    let probe = || read_mounts(vec![root.into()], None).unwrap().unwrap();

    // The 0.4.0 firmware reads the packs: everything stays.
    packs();
    fs::write(root.join("osos-cfw.bin"), image("0.4.0")).unwrap();
    assert!(probe().snapshot.is_some());
    assert_eq!(
        fs::read(themes.join("default/theme.bin")).unwrap(),
        b"default"
    );
    assert_eq!(fs::read(themes.join("dark/theme.bin")).unwrap(), b"dark");

    let dev = |api| {
        let mut bytes = core("Development", api);
        bytes.extend_from_slice(b"/Reprise/Data/Extensions/\0");
        bytes
    };
    fs::write(root.join("osos-cfw.bin"), dev(0x10059)).unwrap();
    assert!(probe().snapshot.is_some());
    assert!(themes.join("dark/theme.bin").is_file());
    fs::write(root.join("osos-cfw.bin"), dev(0x1005b)).unwrap();
    assert!(probe().snapshot.is_some());
    assert!(!themes.exists());
    assert!(probe().snapshot.is_some());
    assert!(!themes.exists());

    // Other content under /themes stays, with the folder.
    packs();
    fs::write(themes.join("notes.txt"), b"mine").unwrap();
    fs::create_dir_all(themes.join("mine")).unwrap();
    fs::write(themes.join("mine/theme.bin"), b"custom").unwrap();
    fs::write(themes.join("dark/extra"), b"kept").unwrap();
    assert!(probe().snapshot.is_some());
    assert!(!themes.join("default").exists());
    assert!(!themes.join("dark/theme.bin").exists());
    assert_eq!(fs::read(themes.join("dark/extra")).unwrap(), b"kept");
    assert_eq!(fs::read(themes.join("notes.txt")).unwrap(), b"mine");
    assert_eq!(fs::read(themes.join("mine/theme.bin")).unwrap(), b"custom");

    // A link is not followed: its target keeps the pack.
    #[cfg(unix)]
    {
        fs::remove_dir_all(&themes).unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("theme.bin"), b"elsewhere").unwrap();
        fs::create_dir_all(themes.join("default")).unwrap();
        fs::write(themes.join("default/theme.bin"), b"default").unwrap();
        std::os::unix::fs::symlink(outside.path(), themes.join("dark")).unwrap();
        assert!(probe().snapshot.is_some());
        assert!(!themes.join("default").exists());
        assert!(fs::symlink_metadata(themes.join("dark"))
            .unwrap()
            .is_symlink());
        assert_eq!(
            fs::read(outside.path().join("theme.bin")).unwrap(),
            b"elsewhere"
        );
    }
}

#[test]
fn firmware_in_the_reprise_folder_lists_and_clears_the_root_files() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir_all(root.join("iPod_Control/Device")).unwrap();
    let folder = root.join("Reprise/Firmware");
    let probe = |key: Option<&str>| read_mounts(vec![root.into()], key).unwrap();

    // A 0.4.0 iPod boots from the root and keeps its files.
    fs::write(root.join("osos-cfw.bin"), image("0.4.0")).unwrap();
    fs::write(root.join("cfw-loader.bin"), vec![0; 0x25220]).unwrap();
    let old = probe(None).unwrap();
    assert_eq!(old.snapshot.unwrap().device.repriseos, "0.4.0");
    assert!(root.join("osos-cfw.bin").is_file());

    // The folder wins once it holds both files, and the root copies go.
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("reprise.bin"), image("Development")).unwrap();
    assert!(probe(Some(&old.mounts)).is_none());
    fs::write(folder.join("loader.bin"), vec![0; 0x25220]).unwrap();
    let new = probe(Some(&old.mounts)).unwrap();
    assert_eq!(new.snapshot.unwrap().device.repriseos, "Development");
    assert!(!root.join("osos-cfw.bin").exists());
    assert!(!root.join("cfw-loader.bin").exists());
    assert!(probe(Some(&new.mounts)).is_none());

    // A link at the root is left alone.
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(folder.join("reprise.bin"), root.join("osos-cfw.bin")).unwrap();
        assert!(probe(None).unwrap().snapshot.is_some());
        assert!(fs::symlink_metadata(root.join("osos-cfw.bin")).is_ok());
    }
}

#[test]
fn unknown_development_can_install_and_old_release_cannot() {
    let dev = firmware::identify(b"RepriseOS Development\0", "iPod".into()).unwrap();
    let ext = parse(&request("sample", "1.0.0", 81, None).data).unwrap();
    assert!(dev.allows(&ext));
    for version in ["0.3.1", "0.3.2"] {
        assert!(!firmware::identify(&image(version), "iPod".into())
            .unwrap()
            .allows(&ext));
    }
    assert!(firmware::identify(&image("0.3.3"), "iPod".into())
        .unwrap()
        .allows(&ext));
}

#[test]
fn layout_floor_refuses_packages_from_older_sdks() {
    let old = parse(&packed("sample", "1.0.0", 82, 0x10058, None).data).unwrap();
    let rebuilt = parse(&packed("sample", "1.0.1", 82, 0x10059, None).data).unwrap();
    let before = firmware::identify(&core("0.4.0", 0x10052), "iPod".into()).unwrap();
    assert_eq!(before.sdk_floor, None);
    assert!(before.allows(&old) && before.allows(&rebuilt));
    let pre_rows = parse(&packed("sample", "0.9.0", 82, 0x10055, None).data).unwrap();
    for api in [0x10056, 0x10058] {
        let device = firmware::identify(&core("0.5.0", api), "iPod".into()).unwrap();
        assert_eq!(device.sdk_floor.as_deref(), Some("1.86"));
        assert!(!device.allows(&pre_rows));
        assert!(device.allows(&old) && device.allows(&rebuilt));
    }
    for (version, api) in [
        ("0.5.0", 0x10059),
        ("0.5.0", 0x1005b),
        ("Development", 0x10059),
    ] {
        let device = firmware::identify(&core(version, api), "iPod".into()).unwrap();
        assert_eq!(device.sdk_floor.as_deref(), Some("1.89"));
        assert!(!device.allows(&old));
        assert!(device.allows(&rebuilt));
    }
    let extras = parse(&packed("sample", "1.0.2", 82, 0x1005c, None).data).unwrap();
    let device = firmware::identify(&core("0.5.0", 0x1005c), "iPod".into()).unwrap();
    assert_eq!(device.sdk_floor.as_deref(), Some("1.92"));
    assert!(!device.allows(&old) && !device.allows(&rebuilt));
    assert!(device.allows(&extras));
    let panes = parse(&packed("sample", "1.0.3", 82, 0x1005d, None).data).unwrap();
    for api in [0x1005d, 0x1005e] {
        let device = firmware::identify(&core("0.5.0", api), "iPod".into()).unwrap();
        assert_eq!(device.sdk_floor.as_deref(), Some("1.93"));
        assert!(!device.allows(&extras));
        assert!(device.allows(&panes));
    }
    let available = parse(&packed("sample", "1.0.4", 82, 0x1005f, None).data).unwrap();
    let device = firmware::identify(&core("0.5.0", 0x1005f), "iPod".into()).unwrap();
    assert_eq!(device.sdk_floor.as_deref(), Some("1.95"));
    assert!(!device.allows(&panes));
    assert!(device.allows(&available));
    let captions = parse(&packed("sample", "1.0.5", 82, 0x10060, None).data).unwrap();
    let device = firmware::identify(&core("0.5.0", 0x10060), "iPod".into()).unwrap();
    assert_eq!(device.sdk_floor.as_deref(), Some("1.96"));
    assert!(!device.allows(&available));
    assert!(device.allows(&captions));
    let texts = parse(&packed("sample", "1.0.6", 82, 0x10061, None).data).unwrap();
    for api in [0x10061, 0x10063] {
        let device = firmware::identify(&core("0.5.0", api), "iPod".into()).unwrap();
        assert_eq!(device.sdk_floor.as_deref(), Some("1.97"));
        assert!(!device.allows(&captions));
        assert!(device.allows(&texts));
    }
    let card = parse(&packed("sample", "1.0.7", 82, 0x10064, None).data).unwrap();
    let device = firmware::identify(&core("0.5.0", 0x10064), "iPod".into()).unwrap();
    assert_eq!(device.sdk_floor.as_deref(), Some("1.100"));
    assert!(!device.allows(&texts));
    assert!(device.allows(&card));
    let settled = parse(&packed("sample", "1.0.8", 82, 0x10065, None).data).unwrap();
    let device = firmware::identify(&core("0.5.0", 0x10065), "iPod".into()).unwrap();
    assert_eq!(device.sdk_floor.as_deref(), Some("1.101"));
    assert!(!device.allows(&card));
    assert!(device.allows(&settled));
    let imports = parse(&packed_at("sample", "2.0.0", 0x20000, 0x20000, None).data).unwrap();
    let device = firmware::identify(&core("0.5.0", 0x20000), "iPod".into()).unwrap();
    assert_eq!(device.sdk_floor.as_deref(), Some("2.0"));
    assert!(!device.allows(&settled));
    assert!(device.allows(&imports));
    let roles = parse(&packed_at("sample", "2.0.1", 0x20001, 0x20001, None).data).unwrap();
    for api in [0x20001, 0x20003] {
        let device = firmware::identify(&core("0.5.0", api), "iPod".into()).unwrap();
        assert_eq!(device.sdk_floor.as_deref(), Some("2.1"));
        assert!(!device.allows(&imports));
        assert!(device.allows(&roles));
    }
    let indicators = parse(&packed_at("sample", "2.0.2", 0x20004, 0x20004, None).data).unwrap();
    let device = firmware::identify(&core("0.5.0", 0x20004), "iPod".into()).unwrap();
    assert_eq!(device.sdk_floor.as_deref(), Some("2.4"));
    assert!(!device.allows(&roles));
    assert!(device.allows(&indicators));
    let repository = parse(&packed_at("sample", "2.0.3", 0x20005, 0x20005, None).data).unwrap();
    assert!(!device.allows(&repository));
    let device = firmware::identify(&core("0.6.0", 0x20005), "iPod".into()).unwrap();
    assert_eq!(device.sdk_floor.as_deref(), Some("2.5"));
    assert!(!device.allows(&indicators));
    assert!(device.allows(&repository));
    let text_ids = parse(&packed_at("sample", "2.0.4", 0x2000c, 0x2000c, None).data).unwrap();
    assert!(!device.allows(&text_ids));
    for api in [0x2000c, 0x2000d] {
        let device = firmware::identify(&core("0.6.0", api), "iPod".into()).unwrap();
        assert_eq!(device.sdk_floor.as_deref(), Some("2.12"));
        assert!(!device.allows(&repository));
        assert!(device.allows(&text_ids));
    }
    let next_major = firmware::identify(&core("0.5.0", 0x30000), "iPod".into()).unwrap();
    assert_eq!(next_major.sdk_floor, None);
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir_all(root.join("iPod_Control/Device")).unwrap();
    fs::write(root.join("osos-cfw.bin"), core("0.5.0", 0x10059)).unwrap();
    fs::write(root.join("cfw-loader.bin"), vec![0; 0x25220]).unwrap();
    let mount = inspect(root).unwrap().unwrap();
    assert!(write(&mount, packed("sample", "1.0.0", 82, 0x10058, None)).is_err());
    write(&mount, packed("sample", "1.0.1", 82, 0x10059, None)).unwrap();
    assert_eq!(inventory(root).unwrap()[0].sdk, "1.89");
}

#[test]
#[ignore = "requires a mounted RepriseOS iPod; reads only"]
fn read_connected_ipod() {
    let m = discover(&mounts::roots().unwrap())
        .unwrap()
        .expect("mount a RepriseOS iPod");
    println!("{:?}", m.device);
    for item in inventory(&m.root).unwrap() {
        println!("{} {} {}", item.folder, item.id, item.version);
    }
}

#[test]
#[ignore = "requires a local CFW image and built RVX packages"]
fn local_artifacts() {
    let firmware = fs::read(std::env::var_os("TEST_CFW_IMAGE").unwrap()).unwrap();
    let info = firmware::identify(&firmware, "test".into()).unwrap();
    let pkgs = PathBuf::from(std::env::var_os("TEST_RVX_PACKAGES").unwrap());
    let root = tempfile::tempdir().unwrap();
    let m = Mount {
        root: root.path().into(),
        device: info,
        token: "test".into(),
    };
    for id in ["dsp", "crossfeed", "night-shift", "balance", "playback-log"] {
        let data = fs::read(pkgs.join(format!("{id}.rvx"))).unwrap();
        let version = parse(&data).unwrap().version;
        write(
            &m,
            WritePackage {
                id: id.into(),
                version,
                sha256: format!("{:x}", Sha256::digest(&data)),
                data,
            },
        )
        .unwrap();
    }
    assert_eq!(inventory(root.path()).unwrap().len(), 5);
    assert!(remove(&m, "dsp", PRIMARY).is_err());
    remove(&m, "crossfeed", PRIMARY).unwrap();
    remove(&m, "dsp", PRIMARY).unwrap();
}

#[test]
fn eject_request_requires_support_and_survives_only_a_successful_handoff() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let dir = root.join("iPod_Control/Device");
    fs::create_dir_all(&dir).unwrap();
    let cfw = root.join("osos-cfw.bin");
    let mut bytes = image("Development");
    fs::write(&cfw, &bytes).unwrap();
    fs::write(root.join("cfw-loader.bin"), vec![0; 0x25220]).unwrap();
    let mount = || inspect(root).unwrap().unwrap();
    let request = dir.join("RepriseReboot1.req");
    assert!(eject::request_reboot(&mount(), |_| panic!("unsupported")).is_err());
    assert!(!request.exists());
    bytes.extend_from_slice(eject::FIRMWARE_PATH);
    fs::write(cfw, bytes).unwrap();
    assert!(eject::request_reboot(&mount(), |_| {
        assert_eq!(fs::read(&request).unwrap(), b"RBR1");
        Err("busy".into())
    })
    .is_err());
    assert!(!request.exists());
    fs::write(&request, b"unrelated").unwrap();
    assert!(eject::request_reboot(&mount(), |_| panic!("name collision")).is_err());
    assert_eq!(fs::read(&request).unwrap(), b"unrelated");
    fs::remove_file(&request).unwrap();
    eject::request_reboot(&mount(), |path| {
        assert_eq!(path, root);
        Ok(())
    })
    .unwrap();
    assert_eq!(fs::read(&request).unwrap(), b"RBR1");
}

#[test]
fn mount_probe_skips_unchanged_inventory_and_detects_removal_and_return() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let probe = |key: Option<&str>| read_mounts(vec![root.into()], key).unwrap();
    let empty = probe(None).unwrap();
    assert!(empty.snapshot.is_none());
    fs::create_dir_all(root.join("iPod_Control/Device")).unwrap();
    fs::write(root.join("osos-cfw.bin"), image("Development")).unwrap();
    fs::write(root.join("cfw-loader.bin"), vec![0; 0x25220]).unwrap();
    let mounted = probe(Some(&empty.mounts)).unwrap();
    assert!(mounted.snapshot.is_some());
    assert!(probe(Some(&mounted.mounts)).is_none());
    fs::rename(root.join("cfw-loader.bin"), root.join("offline.bin")).unwrap();
    assert!(probe(Some(&mounted.mounts)).unwrap().snapshot.is_none());
    fs::rename(root.join("offline.bin"), root.join("cfw-loader.bin")).unwrap();
    assert!(probe(Some(&empty.mounts)).unwrap().snapshot.is_some());
}

#[test]
fn startup_choices_survive_updates_and_recover_from_a_torn_write() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir_all(root.join("iPod_Control/Device")).unwrap();
    fs::write(root.join("osos-cfw.bin"), core("Development", 0x20022)).unwrap();
    fs::write(root.join("cfw-loader.bin"), vec![0; 0x25220]).unwrap();
    let mut m = inspect(root).unwrap().unwrap();
    let package = |id, version| packed_at(id, version, 0x2000c, 0x20022, None);
    for id in ["balance", "second", "dsp", "extension-management"] {
        write(&m, package(id, "1.0.0")).unwrap();
    }
    let enabled = |m: &Mount, id: &str| {
        let mut installed = inventory(root).unwrap();
        startup::annotate(m, &mut installed);
        installed.iter().find(|c| c.id == id).unwrap().enabled
    };
    for id in ["dsp", "extension-management", "absent", "../other"] {
        assert!(startup::set(&m, id, false).is_err());
    }
    let file = root.join("Reprise/Data/Core/Extensions");
    assert_eq!(enabled(&m, "balance"), Some(true));
    assert!(!file.exists());
    startup::set(&m, "balance", false).unwrap();
    assert_eq!(
        fs::read(&file).unwrap(),
        b"CFWP\x01\0\0\0\x20\0\0\0\x8d\xea\x6c\x34OFF1\x08\0\0\0balance\0"
    );
    write(&m, package("balance", "1.1.0")).unwrap();
    assert_eq!(enabled(&m, "balance"), Some(false));
    startup::set(&m, "second", false).unwrap();
    fs::write(&file, b"broken").unwrap();
    assert_eq!(enabled(&m, "balance"), Some(false));
    assert_eq!(enabled(&m, "second"), Some(true));
    startup::set(&m, "second", false).unwrap();
    startup::set(&m, "balance", true).unwrap();
    assert_eq!(enabled(&m, "balance"), Some(true));
    assert_eq!(enabled(&m, "second"), Some(false));
    fs::write(&file, b"broken").unwrap();
    fs::write(file.with_extension("bak"), b"broken").unwrap();
    assert_eq!(enabled(&m, "second"), Some(true));
    startup::set(&m, "balance", false).unwrap();
    assert_eq!(enabled(&m, "balance"), Some(false));
    m.device.api = Some("2.33".into());
    assert_eq!(enabled(&m, "balance"), None);
    assert!(startup::set(&m, "balance", false).is_err());
}
