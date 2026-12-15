#![windows_subsystem = "windows"]

mod lock;
mod payload;
#[cfg(test)]
mod tests;

use anyhow::{Context, Result, ensure};
use lock::Lease;
use payload::{Payload, checked, digest, directory, field, record};
use serde_json::Value;
use std::{
    env, fs::{self, File, OpenOptions},
    io::{self, Write},
    os::windows::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    ptr, thread, time::Duration,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MessageBoxW};
use winreg::{RegKey, enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE}};

const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\CoByte.Components.Preview";

fn retry<T>(mut action: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    for attempt in 1..=8 {
        match action() {
            Err(e) if matches!(e.raw_os_error(), Some(32 | 33)) => {
                thread::sleep(Duration::from_millis(60 * attempt));
            }
            result => return result,
        }
    }
    action()
}

fn offered(stage: &Path, expected: &str) -> Result<(Value, Payload)> {
    let bytes = record(&stage.join("client.json"))?;
    ensure!(digest(&bytes) == expected, "Damaged Client manifest.");
    let client: Value = serde_json::from_slice(&bytes)?;
    let payload = Payload::load(stage.join("Client"), &client)?;
    Ok((client, payload))
}

fn apply(reg: &RegKey, stage: &Path, expected: &str) -> Result<()> {
    let _setup = Lease::acquire("CoByte.Components.Preview.Setup")?;
    let key = reg.open_subkey_with_flags(KEY, KEY_READ | KEY_SET_VALUE)
        .context("Install Raylane Preview first.")?;
    let location: String = key.get_value("InstallLocation")?;
    let root = PathBuf::from(&location);
    ensure!(root.is_absolute() && !location.starts_with('\\') && root.parent().is_some()
        && root.components().all(|p| !matches!(p, std::path::Component::ParentDir)),
        "Invalid Preview installation path.");
    checked(&root)?;
    let _lease = Lease::acquire(&location)?;
    ensure!(!root.join(".components-transaction.json").try_exists()?,
        "Finish the pending component setup first.");
    let path = root.join("components.json");
    let original = record(&path)?;
    let mut app: Value = serde_json::from_slice(&original)?;
    let id: String = key.get_value("InstallationId")?;
    ensure!(app["schema"] == 1 && app["product"] == "CoByte Components Preview"
        && app["id"] == id && id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
        && key.get_value::<u32, _>("ClientSelected")? == 1,
        "The registered Preview Client does not match this folder.");
    let clients = root.join("Client");
    let old = clients.join(directory(&app["client"])?);
    let previous = Payload::load(old.clone(), &app["client"])?;
    let (mut client, payload) = offered(stage, expected)?;
    if !app["server"].is_null() {
        ensure!(app["server"]["protocol"] == client["protocol"]
            && app["server"]["control"] == client["control"], "Incompatible Server protocol.");
    }
    let version = field(&client, "version")?.to_owned();
    let token = getrandom::u64().map_err(|_| anyhow::anyhow!("Cannot allocate a Client generation."))?;
    let generation = format!("{version}-{token:016x}");
    let target = clients.join(&generation);
    client["directory"] = generation.into();
    app["client"] = client;
    app["version"] = version.clone().into();
    let temp = root.join(format!(".components-{token:016x}.tmp"));
    let entry = old.join("Raylane Client.exe");
    checked(&entry)?;
    let guard = retry(|| OpenOptions::new().read(true).write(true).share_mode(0).open(&entry))
        .context("Close Raylane Client before updating. Server can stay running.")?;

    // Only a new sibling directory is written until the single atomic manifest replacement.
    let mut output = File::create_new(&temp)?;
    let mut created = false;
    let result = (|| -> Result<()> {
        fs::create_dir(&target)?;
        created = true;
        payload.stage(&target)?;
        output.write_all(&serde_json::to_vec(&app)?)?;
        output.sync_all()?;
        drop(output);
        ensure!(record(&path)? == original, "Installation changed during update.");
        retry(|| fs::rename(&temp, &path))?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
        if created { let _ = fs::remove_dir_all(target); }
        return result;
    }
    drop(guard);
    // The manifest is authoritative. A locked old file must never roll back a working Client.
    let _ = key.set_value("DisplayVersion", &version);
    let _ = previous.retire();
    Ok(())
}

fn run() -> Result<()> {
    let exe = env::current_exe()?;
    let stage = exe.parent().context("Missing setup directory.")?;
    let args: Vec<_> = env::args().skip(1).collect();
    match args.as_slice() {
        [mode, expected] if mode == "--verify" => {
            let (_, payload) = offered(stage, expected)?;
            payload.verify(&stage.join("Client"))
        }
        [mode, expected] if mode == "--apply" => {
            apply(&RegKey::predef(HKEY_CURRENT_USER), stage, expected)
        }
        _ => anyhow::bail!("Run the Raylane Client installer."),
    }
}

fn main() {
    if let Err(error) = run() {
        let message = format!("{error:#}");
        if env::args().nth(1).as_deref() == Some("--verify") {
            eprintln!("{message}");
        } else {
            let text: Vec<_> = message.encode_utf16().chain([0]).collect();
            let title: Vec<_> = "Raylane Preview".encode_utf16().chain([0]).collect();
            unsafe { MessageBoxW(ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_ICONERROR); }
        }
        std::process::exit(1);
    }
}
