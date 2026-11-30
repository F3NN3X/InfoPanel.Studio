// The vault (plugin packages, Phase 5; docs/security.md): the secrets of package connections (an API key, a password), sealed before
// they touch the disk and opened only by the server, which adds them to requests itself. No widget, script or page ever reads one.
//
// - Windows: DPAPI (`CryptProtectData`, current user, no UI), so only this Windows account on this computer opens them. A copied data
//   folder is useless elsewhere.
// - Elsewhere (development and tests): stored as given; the file holding them is owner-only (key_file.rs), the closest this has.
//
// A sealed secret is kept as base64 in `DATA_DIR/connections-secrets.json`, by connection id.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;

/// The secret sealed for this account (base64 of DPAPI's blob, or of the bytes where there is no DPAPI).
pub fn seal(secret: &[u8]) -> std::io::Result<String> {
    imp::seal(secret).map(|b| STANDARD.encode(b))
}

/// The secret `seal` gave, opened; None when it was sealed elsewhere (another account or computer) or is damaged.
pub fn open(sealed: &str) -> Option<Vec<u8>> {
    imp::open(&STANDARD.decode(sealed).ok()?)
}

#[cfg(windows)]
mod imp {
    use std::ptr::{null, null_mut};

    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};

    /// A blob DPAPI wrote, copied out and freed.
    fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        // SAFETY: DPAPI gave `cbData` bytes at `pbData`, allocated with LocalAlloc; they are copied before the free.
        unsafe {
            let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
            LocalFree(out.pbData.cast());
            bytes
        }
    }

    pub fn seal(secret: &[u8]) -> std::io::Result<Vec<u8>> {
        let input = CRYPT_INTEGER_BLOB { cbData: secret.len() as u32, pbData: secret.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
        // SAFETY: the input blob points at `secret` for the call; DPAPI only reads it and allocates `out`.
        let ok = unsafe { CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
        if ok == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(take(out))
    }

    pub fn open(sealed: &[u8]) -> Option<Vec<u8>> {
        let input = CRYPT_INTEGER_BLOB { cbData: sealed.len() as u32, pbData: sealed.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
        // SAFETY: as in `seal`.
        let ok = unsafe { CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
        (ok != 0).then(|| take(out))
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn seal(secret: &[u8]) -> std::io::Result<Vec<u8>> {
        Ok(secret.to_vec())
    }

    pub fn open(sealed: &[u8]) -> Option<Vec<u8>> {
        Some(sealed.to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sealed_secret_opens_to_itself() {
        let sealed = seal(b"key-123").unwrap();
        assert_eq!(open(&sealed).as_deref(), Some(&b"key-123"[..]));
        assert_eq!(open("not base64!"), None);
    }
}
