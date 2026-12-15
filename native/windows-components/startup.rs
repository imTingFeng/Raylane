#![windows_subsystem = "windows"]

use std::{env, io, process};

#[link(name = "kernel32")]
extern "system" {
    fn CreateEventW(attributes: usize, manual: i32, state: i32, name: *const u16) -> usize;
    fn WaitForSingleObject(handle: usize, timeout: u32) -> u32;
    fn CloseHandle(handle: usize) -> i32;
}

#[link(name = "user32")]
extern "system" {
    fn MessageBoxW(window: usize, text: *const u16, title: *const u16, flags: u32) -> i32;
}

const ACCESS_VIOLATION: i32 = 0xc0000005u32 as i32;
const CLR_EXECUTION_ENGINE_FAILURE: i32 = 0x80131506u32 as i32;
const WAIT_TIMEOUT: u32 = 258;

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

fn launch() -> io::Result<i32> {
    let exe = env::current_exe()?;
    let worker = match exe.file_name().and_then(|s| s.to_str()) {
        Some(name) if name.eq_ignore_ascii_case("CoByte.exe") => "Raylane.Launcher.exe",
        Some(name) if name.eq_ignore_ascii_case("CoByteServer.exe") => "Raylane.Server.exe",
        Some(name) if name.eq_ignore_ascii_case("ClientUpdate.exe") => "Raylane.ClientUpdate.exe",
        _ => return Err(io::Error::other("Unexpected Raylane entry point.")),
    };
    let name = format!("Local\\Raylane.Startup.{}", process::id());
    // The worker signals before any launch, consent or mutation. Never replay past that point.
    let event = unsafe { CreateEventW(0, 1, 0, wide(&name).as_ptr()) };
    if event == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut command = process::Command::new(exe.with_file_name(worker));
    command
        .args(env::args_os().skip(1))
        .env("RAYLANE_STARTUP_EVENT", name);
    let result = (0..3).find_map(|attempt| match command.status() {
        Ok(status)
            if matches!(status.code(), Some(ACCESS_VIOLATION | CLR_EXECUTION_ENGINE_FAILURE))
                && unsafe { WaitForSingleObject(event, 0) } == WAIT_TIMEOUT =>
        {
            if attempt < 2 {
                std::thread::sleep(std::time::Duration::from_millis(250 * (attempt + 1)));
            }
            None
        }
        Ok(status) => Some(Ok(status.code().unwrap_or(1))),
        Err(error) => Some(Err(error)),
    });
    unsafe { CloseHandle(event); }
    result.unwrap_or_else(|| {
        Err(io::Error::other(
            "The Windows .NET runtime failed to start Raylane.",
        ))
    })
}

fn main() {
    match launch() {
        Ok(code) => process::exit(code),
        Err(error) => {
            if !matches!(
                env::args().nth(1).as_deref(),
                Some("--control" | "--preferences" | "--attach")
            ) {
                let message = wide(&error.to_string());
                let title = wide("Raylane Preview");
                unsafe { MessageBoxW(0, message.as_ptr(), title.as_ptr(), 0x10); }
            }
            process::exit(1);
        }
    }
}
