// SNMPv3's User-based Security Model (RFC 3414, RFC 3826, RFC 7860): passphrases to localized keys, the message MAC, and the
// privacy ciphers. Auth: HMAC-MD5-96 and HMAC-SHA-96 (RFC 3414), HMAC-SHA-224/256/384/512 truncated to 16/24/32/48 bytes
// (RFC 7860). Privacy: CBC-DES (RFC 3414 8), CFB128-AES-128 (RFC 3826), and CFB128-AES-192/256 with the key extended as
// draft-blumenthal-aes-usm-04 does it (net-snmp's AES192 and AES256), which is the localized key followed by its hash.

use aes::cipher::{Block, BlockCipherDecrypt, BlockCipherEncrypt, KeyInit};
use sha2::Digest;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum AuthProtocol {
    Md5,
    Sha1,
    Sha224,
    Sha256,
    Sha384,
    Sha512,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PrivProtocol {
    Des,
    Aes128,
    Aes192,
    Aes256,
}

impl AuthProtocol {
    /// The names the connection form and the saved connection use.
    pub fn of(name: &str) -> Option<Self> {
        Some(match name {
            "MD5" => Self::Md5,
            "SHA" | "SHA-1" => Self::Sha1,
            "SHA-224" => Self::Sha224,
            "SHA-256" => Self::Sha256,
            "SHA-384" => Self::Sha384,
            "SHA-512" => Self::Sha512,
            _ => return None,
        })
    }

    /// How many bytes of the HMAC go in the message.
    pub fn mac_len(self) -> usize {
        match self {
            Self::Md5 | Self::Sha1 => 12,
            Self::Sha224 => 16,
            Self::Sha256 => 24,
            Self::Sha384 => 32,
            Self::Sha512 => 48,
        }
    }

    fn block(self) -> usize {
        match self {
            Self::Sha384 | Self::Sha512 => 128,
            _ => 64,
        }
    }

    /// The hash of `parts`, one after another.
    pub fn hash(self, parts: &[&[u8]]) -> Vec<u8> {
        fn h<D: Digest>(parts: &[&[u8]]) -> Vec<u8> {
            let mut d = D::new();
            for p in parts {
                d.update(p);
            }
            d.finalize().to_vec()
        }
        match self {
            Self::Md5 => h::<md5::Md5>(parts),
            Self::Sha1 => h::<sha1::Sha1>(parts),
            Self::Sha224 => h::<sha2::Sha224>(parts),
            Self::Sha256 => h::<sha2::Sha256>(parts),
            Self::Sha384 => h::<sha2::Sha384>(parts),
            Self::Sha512 => h::<sha2::Sha512>(parts),
        }
    }

    /// HMAC (RFC 2104) with this hash.
    pub fn hmac(self, key: &[u8], message: &[u8]) -> Vec<u8> {
        let block = self.block();
        let mut k = if key.len() > block { self.hash(&[key]) } else { key.to_vec() };
        k.resize(block, 0);
        let inner_pad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
        let outer_pad: Vec<u8> = k.iter().map(|b| b ^ 0x5C).collect();
        let inner = self.hash(&[&inner_pad, message]);
        self.hash(&[&outer_pad, &inner])
    }

    /// The message's MAC: the HMAC truncated to `mac_len`.
    pub fn mac(self, key: &[u8], message: &[u8]) -> Vec<u8> {
        let mut m = self.hmac(key, message);
        m.truncate(self.mac_len());
        m
    }

    /// The passphrase's key (RFC 3414 A.2): the hash of the passphrase repeated to 1 MiB.
    pub fn password_key(self, passphrase: &[u8]) -> Vec<u8> {
        fn h<D: Digest>(pass: &[u8]) -> Vec<u8> {
            let mut d = D::new();
            let mut buf = [0u8; 64];
            let mut at = 0usize;
            for _ in 0..(1_048_576 / 64) {
                for b in buf.iter_mut() {
                    *b = pass[at % pass.len()];
                    at += 1;
                }
                d.update(buf);
            }
            d.finalize().to_vec()
        }
        if passphrase.is_empty() {
            return Vec::new();
        }
        match self {
            Self::Md5 => h::<md5::Md5>(passphrase),
            Self::Sha1 => h::<sha1::Sha1>(passphrase),
            Self::Sha224 => h::<sha2::Sha224>(passphrase),
            Self::Sha256 => h::<sha2::Sha256>(passphrase),
            Self::Sha384 => h::<sha2::Sha384>(passphrase),
            Self::Sha512 => h::<sha2::Sha512>(passphrase),
        }
    }

    /// A passphrase's key localized to one engine (RFC 3414 A.2.2): H(Ku || engineID || Ku).
    pub fn localized(self, passphrase: &[u8], engine_id: &[u8]) -> Vec<u8> {
        let ku = self.password_key(passphrase);
        self.hash(&[&ku, engine_id, &ku])
    }
}

impl PrivProtocol {
    pub fn of(name: &str) -> Option<Self> {
        Some(match name {
            "DES" => Self::Des,
            "AES" | "AES-128" => Self::Aes128,
            "AES-192" => Self::Aes192,
            "AES-256" => Self::Aes256,
            _ => return None,
        })
    }

    /// The bytes of key it takes from the localized key (DES: the key and the pre-IV).
    fn key_len(self) -> usize {
        match self {
            Self::Des | Self::Aes128 => 16,
            Self::Aes192 => 24,
            Self::Aes256 => 32,
        }
    }

    /// The privacy key from the localized key, extended (Blumenthal) when the hash is shorter than the cipher needs.
    pub fn key(self, auth: AuthProtocol, localized: &[u8]) -> Vec<u8> {
        let mut k = localized.to_vec();
        while k.len() < self.key_len() {
            let more = auth.hash(&[&k]);
            k.extend(more);
        }
        k.truncate(self.key_len());
        k
    }

    /// Encrypts a scoped PDU: the ciphertext and the privacy parameters (the salt) that go with it. `salt` is the sender's
    /// counter, never repeated for one key.
    pub fn encrypt(self, key: &[u8], boots: u32, time: u32, salt: u64, plain: &[u8]) -> (Vec<u8>, Vec<u8>) {
        match self {
            Self::Des => {
                // the salt is the engine's boots and a local counter; the IV is the pre-IV XOR the salt
                let mut params = boots.to_be_bytes().to_vec();
                params.extend((salt as u32).to_be_bytes());
                let iv: Vec<u8> = key[8..16].iter().zip(&params).map(|(a, b)| a ^ b).collect();
                let cipher = des::Des::new_from_slice(&key[..8]).expect("an 8-byte key");
                let mut data = plain.to_vec();
                data.resize(plain.len().div_ceil(8) * 8, 0);
                let mut prev: [u8; 8] = iv.try_into().expect("8 bytes");
                for chunk in data.chunks_mut(8) {
                    for (c, p) in chunk.iter_mut().zip(prev) {
                        *c ^= p;
                    }
                    let block: &mut Block<des::Des> = chunk.try_into().expect("an 8-byte block");
                    cipher.encrypt_block(block);
                    prev.copy_from_slice(chunk);
                }
                (data, params)
            }
            _ => {
                let params = salt.to_be_bytes().to_vec();
                let iv = aes_iv(boots, time, &params);
                (aes_cfb(self, key, &iv, plain, true), params)
            }
        }
    }

    /// Decrypts an encrypted scoped PDU with the privacy parameters and the engine's boots and time it came with.
    pub fn decrypt(self, key: &[u8], boots: u32, time: u32, params: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
        if params.len() != 8 {
            return Err("the answer's privacy parameters aren't 8 bytes".into());
        }
        match self {
            Self::Des => {
                if !data.len().is_multiple_of(8) {
                    return Err("the answer's encrypted data isn't whole DES blocks".into());
                }
                let cipher = des::Des::new_from_slice(&key[..8]).expect("an 8-byte key");
                let mut prev: [u8; 8] = key[8..16].iter().zip(params).map(|(a, b)| a ^ b).collect::<Vec<_>>().try_into().expect("8");
                let mut out = data.to_vec();
                for chunk in out.chunks_mut(8) {
                    let this: [u8; 8] = chunk.try_into().expect("8");
                    cipher.decrypt_block(<&mut Block<des::Des>>::try_from(&mut *chunk).expect("an 8-byte block"));
                    for (c, p) in chunk.iter_mut().zip(prev) {
                        *c ^= p;
                    }
                    prev = this;
                }
                Ok(out)
            }
            _ => Ok(aes_cfb(self, key, &aes_iv(boots, time, params), data, false)),
        }
    }
}

fn aes_iv(boots: u32, time: u32, salt: &[u8]) -> [u8; 16] {
    let mut iv = [0u8; 16];
    iv[..4].copy_from_slice(&boots.to_be_bytes());
    iv[4..8].copy_from_slice(&time.to_be_bytes());
    iv[8..].copy_from_slice(salt);
    iv
}

/// CFB with a 128-bit segment (RFC 3826 3.1.3): the last block may be short.
fn aes_cfb(p: PrivProtocol, key: &[u8], iv: &[u8; 16], data: &[u8], encrypt: bool) -> Vec<u8> {
    fn run<C: BlockCipherEncrypt + KeyInit>(key: &[u8], iv: &[u8; 16], data: &[u8], encrypt: bool) -> Vec<u8> {
        let cipher = C::new_from_slice(key).expect("the key's size");
        let mut register = Block::<C>::try_from(&iv[..]).expect("a 16-byte block");
        let mut out = Vec::with_capacity(data.len());
        for chunk in data.chunks(16) {
            let mut stream = register.clone();
            cipher.encrypt_block(&mut stream);
            let done: Vec<u8> = chunk.iter().zip(stream.iter()).map(|(a, b)| a ^ b).collect();
            let cipher_text = if encrypt { &done[..] } else { chunk };
            if cipher_text.len() == 16 {
                register = Block::<C>::try_from(cipher_text).expect("a 16-byte block");
            }
            out.extend(done);
        }
        out
    }
    match p {
        PrivProtocol::Aes128 => run::<aes::Aes128>(key, iv, data, encrypt),
        PrivProtocol::Aes192 => run::<aes::Aes192>(key, iv, data, encrypt),
        PrivProtocol::Aes256 => run::<aes::Aes256>(key, iv, data, encrypt),
        PrivProtocol::Des => unreachable!("DES is CBC"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn passphrases_localize_as_rfc_3414_a_3_says() {
        let engine = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2];
        assert_eq!(hex(&AuthProtocol::Md5.password_key(b"maplesyrup")), "9faf3283884e92834ebc9847d8edd963");
        assert_eq!(hex(&AuthProtocol::Md5.localized(b"maplesyrup", &engine)), "526f5eed9fcce26f8964c2930787d82b");
        assert_eq!(hex(&AuthProtocol::Sha1.password_key(b"maplesyrup")), "9fb5cc0381497b3793528939ff788d5d79145211");
        assert_eq!(hex(&AuthProtocol::Sha1.localized(b"maplesyrup", &engine)), "6695febc9288e36282235fc7151f128497b38f3f");
    }

    #[test]
    fn hmacs_match_rfc_2202_and_rfc_4231() {
        assert_eq!(hex(&AuthProtocol::Md5.hmac(&[0x0b; 16], b"Hi There")), "9294727a3638bb1c13f48ef8158bfc9d");
        assert_eq!(hex(&AuthProtocol::Sha1.hmac(&[0x0b; 20], b"Hi There")), "b617318655057264e28bc0b6fb378c8ef146be00");
        assert_eq!(
            hex(&AuthProtocol::Sha256.hmac(&[0x0b; 20], b"Hi There")),
            "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"
        );
        assert_eq!(
            hex(&AuthProtocol::Sha512.hmac(&[0x0b; 20], b"Hi There")),
            "87aa7cdea5ef619d4ff0b4241a1d6cb02379f4e2ce4ec2787ad0b30545e17cdedaa833b7d6b8a702038b274eaea3f4e4be9d914eeb61f1702e696c203a126854"
        );
        assert_eq!(AuthProtocol::Sha384.mac(b"k", b"m").len(), 32);
    }

    #[test]
    fn privacy_round_trips_and_aes_matches_its_fips_vector() {
        // FIPS 197 C.1: one block of AES-128 is the first CFB segment's keystream when the IV is the plaintext block
        let key: Vec<u8> = (0u8..16).collect();
        let block: Vec<u8> = (0u8..16).map(|i| i * 0x11).collect();
        let iv: [u8; 16] = block.clone().try_into().unwrap();
        let stream = aes_cfb(PrivProtocol::Aes128, &key, &iv, &[0u8; 16], true);
        assert_eq!(hex(&stream), "69c4e0d86a7b0430d8cdb78070b4c55a");

        let plain = b"a scoped PDU of an odd length, 41 bytes!".to_vec();
        for p in [PrivProtocol::Des, PrivProtocol::Aes128, PrivProtocol::Aes192, PrivProtocol::Aes256] {
            for auth in [AuthProtocol::Md5, AuthProtocol::Sha1, AuthProtocol::Sha224, AuthProtocol::Sha512] {
                let k = p.key(auth, &auth.localized(b"privacy-pass", b"engine"));
                assert_eq!(k.len(), p.key_len());
                let (data, params) = p.encrypt(&k, 7, 1000, 0x0102030405060708, &plain);
                assert_ne!(&data[..plain.len()], &plain[..]);
                let back = p.decrypt(&k, 7, 1000, &params, &data).unwrap();
                assert_eq!(&back[..plain.len()], &plain[..], "{p:?} with {auth:?}");
                if p != PrivProtocol::Des {
                    let wrong = p.decrypt(&k, 7, 1001, &params, &data).unwrap();
                    assert_ne!(&wrong[..], &plain[..], "the engine time is part of AES's IV");
                }
            }
        }
        // the extension is the localized key, then its hash (one step suffices for every hash here)
        let kul = AuthProtocol::Sha1.localized(b"x-passphrase", b"e");
        let ext = PrivProtocol::Aes256.key(AuthProtocol::Sha1, &kul);
        assert_eq!(&ext[..20], &kul[..]);
        assert_eq!(&ext[20..], &AuthProtocol::Sha1.hash(&[&kul])[..12]);
    }
}
