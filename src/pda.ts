import { ed25519 } from "@noble/curves/ed25519";
import { createHash } from "node:crypto";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function decodeBase58(value: string): Uint8Array {
  let n = 0n;
  for (const char of value) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new Error(`Invalid base58 character in ${value}`);
    n = n * 58n + BigInt(index);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.push(Number(n & 255n));
    n >>= 8n;
  }
  let zeros = 0;
  for (const char of value) {
    if (char === "1") zeros += 1;
    else break;
  }
  while (bytes.length < 32) bytes.push(0);
  const body = Uint8Array.from(bytes.reverse());
  if (zeros === 0) return body.slice(body.length - 32);
  const out = new Uint8Array(zeros + body.length);
  out.set(body, zeros);
  return out.slice(out.length - 32);
}

export function encodeBase58(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  let n = 0n;
  for (const byte of bytes) n = (n << 8n) + BigInt(byte);
  let text = "";
  while (n > 0n) {
    text = ALPHABET[Number(n % 58n)] + text;
    n /= 58n;
  }
  return "1".repeat(zeros) + (text || "");
}

export function findProgramAddress(seeds: Uint8Array[], program: Uint8Array): Uint8Array {
  for (let bump = 255; bump >= 0; bump -= 1) {
    const hash = createHash("sha256");
    for (const seed of seeds) hash.update(seed);
    hash.update(Buffer.from([bump]));
    hash.update(program);
    hash.update("ProgramDerivedAddress");
    const digest = hash.digest();
    try {
      ed25519.ExtendedPoint.fromHex(digest);
    } catch {
      return digest;
    }
  }
  throw new Error("No program address bump was found.");
}
