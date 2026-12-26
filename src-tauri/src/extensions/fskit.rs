// Only run on explicit request. The normal extension scan polls /Volumes.
use super::Result;
use plist::Value;

fn field<'a>(info: &'a Value, key: &str) -> Option<&'a str> {
    info.as_dictionary()?.get(key)?.as_string()
}

fn partition(info: &Value) -> Option<(&str, &str)> {
    let id = field(info, "DeviceIdentifier")?;
    let (disk, slice) = id.strip_prefix("disk")?.split_once('s')?;
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit());
    let uuid = field(info, "VolumeUUID")?;
    (digits(disk)
        && digits(slice)
        && uuid.len() == 36
        && uuid.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-')
        && field(info, "MediaType") == Some("iPod")
        && field(info, "BusProtocol") == Some("USB")
        && field(info, "Content") == Some("DOS_FAT_32")
        && field(info, "FilesystemType") == Some("msdos")
        && field(info, "MountPoint").unwrap_or_default().is_empty()
        && info
            .as_dictionary()?
            .get("Mounted")
            .and_then(Value::as_boolean)
            != Some(true))
    .then_some((id, uuid))
}

fn fallback(before: &Value, after: &Value) -> Result<Option<String>> {
    let (id, uuid) = partition(before).ok_or("Expected an unmounted FAT32 iPod.")?;
    if field(after, "VolumeUUID") != Some(uuid) || field(after, "DeviceIdentifier") != Some(id) {
        return Err("The iPod changed while mounting.".into());
    }
    if field(after, "MountPoint").is_some_and(|s| !s.is_empty()) {
        return Ok(None);
    }
    if partition(after).is_none() {
        return Err("Check the iPod connection and try again.".into());
    }
    // Recheck identity after the authorization dialog. Both substitutions
    // are restricted to the character sets above. Never use a volume label.
    Ok(Some(format!(
        r#"do shell script "set -e
info=$(/usr/sbin/diskutil info -plist /dev/{id})
test \"$(printf '%s' \"$info\" | /usr/bin/plutil -extract VolumeUUID raw -o - -)\" = '{uuid}'
if /sbin/mount | /usr/bin/grep -q '^/dev/{id} on '; then exit 1; fi
dir=$(/usr/bin/mktemp -d /Volumes/RepriseOS.XXXXXXXX)
/sbin/mount -F -t msdos -o rw /dev/{id} \"$dir\" || {{ /bin/rmdir \"$dir\"; exit 1; }}" with administrator privileges"#
    )))
}

#[cfg(target_os = "macos")]
pub(super) fn mount() -> Result<()> {
    use std::process::Command;
    let diskutil = |args: &[&str]| -> Result<Value> {
        let output = Command::new("/usr/sbin/diskutil")
            .args(args)
            .output()
            .map_err(|e| e.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).into_owned());
        }
        plist::from_bytes(&output.stdout).map_err(|e| e.to_string())
    };
    let list = diskutil(&["list", "-plist", "external", "physical"])?;
    let disks = list
        .as_dictionary()
        .and_then(|d| d.get("AllDisks"))
        .and_then(Value::as_array)
        .ok_or("Cannot list external disks.")?;
    let mut matches = disks
        .iter()
        .filter_map(Value::as_string)
        .filter_map(|id| diskutil(&["info", "-plist", id]).ok())
        .filter(|info| partition(info).is_some());
    let info = matches.next().ok_or("No unmounted FAT32 iPod found.")?;
    if matches.next().is_some() {
        return Err("Connect only one iPod and try again.".into());
    }
    let (id, _) = partition(&info).ok_or("Missing iPod partition.")?;
    let refresh = || diskutil(&["info", "-plist", id]);
    Command::new("/usr/sbin/diskutil")
        .args(["mount", id])
        .output()
        .map_err(|e| e.to_string())?;
    if let Some(script) = fallback(&info, &refresh()?)? {
        let output = Command::new("/usr/bin/osascript")
            .args(["-e", &script])
            .output()
            .map_err(|e| e.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
        }
    }
    verify(&info, &refresh()?)
}

fn verify(info: &Value, mounted: &Value) -> Result<()> {
    if fallback(info, mounted)?.is_some()
        || mounted
            .as_dictionary()
            .and_then(|d| d.get("WritableVolume"))
            .and_then(Value::as_boolean)
            != Some(true)
    {
        return Err("The iPod needs a writable mount.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ipod() -> Value {
        let mut info = plist::Dictionary::new();
        for (key, value) in [
            ("DeviceIdentifier", "disk4s1"),
            ("VolumeUUID", "00000000-0000-0000-0000-000000000001"),
            ("MediaType", "iPod"),
            ("BusProtocol", "USB"),
            ("Content", "DOS_FAT_32"),
            ("FilesystemType", "msdos"),
        ] {
            info.insert(key.into(), value.into());
        }
        Value::Dictionary(info)
    }

    #[test]
    fn macos_27_retries_failed_fat32_mount_with_explicit_read_write() {
        let info = ipod();
        let script = fallback(&info, &info).unwrap().unwrap();
        assert!(script.contains("/sbin/mount -F -t msdos -o rw /dev/disk4s1 "));
        assert!(script.contains("extract VolumeUUID"));
    }

    #[test]
    fn skips_mounted_volumes_even_when_read_only() {
        let mut mounted = ipod();
        let fields = mounted.as_dictionary_mut().unwrap();
        fields.insert("MountPoint".into(), "/Volumes/iPodTest".into());
        fields.insert("WritableVolume".into(), false.into());
        assert!(partition(&mounted).is_none());
        assert!(fallback(&ipod(), &mounted).unwrap().is_none());
        assert!(verify(&ipod(), &mounted).is_err());
    }

    #[test]
    fn accepts_a_writable_mount_without_requesting_authorization() {
        let mut mounted = ipod();
        let fields = mounted.as_dictionary_mut().unwrap();
        fields.insert("MountPoint".into(), "/Volumes/iPodTest".into());
        fields.insert("WritableVolume".into(), true.into());
        assert!(fallback(&ipod(), &mounted).unwrap().is_none());
        verify(&ipod(), &mounted).unwrap();
    }

    #[test]
    fn rejects_changed_or_unrelated_devices() {
        for (key, value) in [
            ("MediaType", "Generic"),
            ("BusProtocol", "SATA"),
            ("Content", "Apple_HFS"),
            ("DeviceIdentifier", "disk4s1;exit"),
            ("VolumeUUID", "00000000-0000-0000-0000-000000000002"),
        ] {
            let mut other = ipod();
            other
                .as_dictionary_mut()
                .unwrap()
                .insert(key.into(), value.into());
            assert!(fallback(&ipod(), &other).is_err());
        }
    }
}
