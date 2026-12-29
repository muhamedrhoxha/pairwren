/** The phone's own cryptography, for envelope.ts. */
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, CryptoDigestAlgorithm, digest, getRandomBytes } from 'expo-crypto';
import { Crypto, toHex } from './envelope';

const hash = async (how: CryptoDigestAlgorithm, b: Uint8Array) => new Uint8Array(await digest(how, b as Uint8Array<ArrayBuffer>));
export const crypto: Crypto = {
  random: getRandomBytes,
  sha256: (b) => hash(CryptoDigestAlgorithm.SHA256, b),
  seal: async (key, plain) => (await aesEncryptAsync(plain, await AESEncryptionKey.import(key))).combined(),
  open: async (key, sealed) => aesDecryptAsync(AESSealedData.fromCombined(sealed), await AESEncryptionKey.import(key)),
};
/** Only to compare with what Google Drive received, not for secrets. */
export const md5 = async (b: Uint8Array) => toHex(await hash(CryptoDigestAlgorithm.MD5, b));
