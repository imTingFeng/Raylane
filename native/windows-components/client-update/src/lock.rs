use anyhow::{Result, bail, ensure};
use sha2::{Digest, Sha256};
use std::{io, ptr};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE, LocalFree, WAIT_ABANDONED, WAIT_OBJECT_0},
    Security::{Authorization::ConvertSidToStringSidW, GetTokenInformation, TOKEN_USER, TokenUser},
    System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
};

fn user_sid() -> Result<String> {
    // GetCurrentProcessToken() is the Windows pseudo-handle -4. TOKEN_USER includes a variable SID.
    let mut buffer = [0usize; 64];
    let mut size = 0;
    let mut sid = ptr::null_mut();
    unsafe {
        let user = buffer.as_mut_ptr().cast::<TOKEN_USER>();
        if GetTokenInformation(
            -4isize as HANDLE, TokenUser, user.cast(),
            size_of_val(&buffer) as u32, &mut size,
        ) == 0 || ConvertSidToStringSidW((*user).User.Sid, &mut sid) == 0 {
            return Err(io::Error::last_os_error().into());
        }
        let mut length = 0;
        while *sid.add(length) != 0 {
            length += 1;
        }
        let value = String::from_utf16(std::slice::from_raw_parts(sid, length));
        LocalFree(sid.cast());
        Ok(value?)
    }
}

pub struct Lease(HANDLE);

impl Lease {
    pub fn acquire(key: &str) -> Result<Self> {
        // Match Files.Name and Lease in Installation.cs so setup and the launcher serialize with us.
        let identity = format!("{}|{}", user_sid()?, key.to_uppercase());
        let name = format!("Raylane-Components-{}", hex::encode(Sha256::digest(identity.as_bytes())));
        let wide: Vec<_> = name.encode_utf16().chain([0]).collect();
        unsafe {
            let handle = CreateMutexW(ptr::null(), 0, wide.as_ptr());
            ensure!(!handle.is_null(), "Cannot open the Raylane installation lock.");
            match WaitForSingleObject(handle, 8000) {
                WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(Self(handle)),
                _ => {
                    CloseHandle(handle);
                    bail!("Raylane is busy. Finish the other operation and try again.");
                }
            }
        }
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        unsafe {
            ReleaseMutex(self.0);
            CloseHandle(self.0);
        }
    }
}
