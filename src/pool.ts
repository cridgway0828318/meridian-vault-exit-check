/**
 * Decode the Jupiter Perpetuals Pool account.
 * Layout follows the published program account: 8-byte discriminator, name,
 * custody pubkeys, AUM, limits, the fee schedule, and poolApr.
 * Decoding stops at poolApr. Trailing bytes are ignored.
 */

export const JLP_MINT = "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4";
export const JLP_POOL = "5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq";
export const PERPS_PROGRAM = "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu";

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export interface DecodedPool {
  name: string;
  custodies: string[];
  aumUsdMicro: bigint;
  maxAumUsdMicro: bigint;
  tokenWeightageBufferBps: bigint;
  swapMultiplier: bigint;
  stableSwapMultiplier: bigint;
  addRemoveLiquidityBps: bigint;
  swapBps: bigint;
  taxBps: bigint;
  stableSwapBps: bigint;
  stableSwapTaxBps: bigint;
  liquidationRewardBps: bigint;
  protocolShareBps: bigint;
  aprLastUpdated: bigint;
  feeAprBps: bigint;
  realizedFeeUsdMicro: bigint;
}

export function decodePoolAccount(data: Uint8Array): DecodedPool {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = 8;
  const nameLen = view.getUint32(offset, true);
  offset += 4;
  if (nameLen > 64 || offset + nameLen > data.length) {
    throw new Error("Pool name length is not plausible.");
  }
  const name = new TextDecoder().decode(data.subarray(offset, offset + nameLen));
  offset += nameLen;
  const custodyCount = view.getUint32(offset, true);
  offset += 4;
  if (custodyCount > 32 || offset + custodyCount * 32 > data.length) {
    throw new Error("Custody list length is not plausible.");
  }
  const custodies: string[] = [];
  for (let i = 0; i < custodyCount; i += 1) {
    custodies.push(encodeBase58(data.subarray(offset, offset + 32)));
    offset += 32;
  }
  const aumUsdMicro = readU128(data, offset);
  offset += 16;
  const maxAumUsdMicro = readU128(data, offset);
  offset += 16;
  const tokenWeightageBufferBps = readU128(data, offset);
  offset += 16;
  offset += 8; // unused limit.buffer
  const swapMultiplier = readU64(view, offset);
  offset += 8;
  const stableSwapMultiplier = readU64(view, offset);
  offset += 8;
  const addRemoveLiquidityBps = readU64(view, offset);
  offset += 8;
  const swapBps = readU64(view, offset);
  offset += 8;
  const taxBps = readU64(view, offset);
  offset += 8;
  const stableSwapBps = readU64(view, offset);
  offset += 8;
  const stableSwapTaxBps = readU64(view, offset);
  offset += 8;
  const liquidationRewardBps = readU64(view, offset);
  offset += 8;
  const protocolShareBps = readU64(view, offset);
  offset += 8;
  const aprLastUpdated = readI64(view, offset);
  offset += 8;
  const feeAprBps = readU64(view, offset);
  offset += 8;
  const realizedFeeUsdMicro = readU64(view, offset);

  const decoded: DecodedPool = {
    name,
    custodies,
    aumUsdMicro,
    maxAumUsdMicro,
    tokenWeightageBufferBps,
    swapMultiplier,
    stableSwapMultiplier,
    addRemoveLiquidityBps,
    swapBps,
    taxBps,
    stableSwapBps,
    stableSwapTaxBps,
    liquidationRewardBps,
    protocolShareBps,
    aprLastUpdated,
    feeAprBps,
    realizedFeeUsdMicro,
  };
  assertSane(decoded);
  return decoded;
}

function assertSane(pool: DecodedPool): void {
  if (pool.name !== "Pool") throw new Error(`Unexpected pool name "${pool.name}".`);
  if (pool.custodies.length < 1) throw new Error("Pool has no custodies.");
  if (pool.aumUsdMicro <= 0n) throw new Error("Pool AUM is empty.");
  if (pool.feeAprBps > 1_000_000n) throw new Error("Fee APR is not plausible.");
  if (pool.addRemoveLiquidityBps > 10_000n) throw new Error("Remove-liquidity fee is not plausible.");
  if (pool.tokenWeightageBufferBps > 10_000n) throw new Error("Weight buffer is not plausible.");
  if (pool.protocolShareBps > 10_000n) throw new Error("Protocol share is not plausible.");
}

function readU64(view: DataView, offset: number): bigint {
  return view.getBigUint64(offset, true);
}

function readI64(view: DataView, offset: number): bigint {
  return view.getBigInt64(offset, true);
}

function readU128(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 0; i < 16; i += 1) {
    value += BigInt(data[offset + i]) << (8n * BigInt(i));
  }
  return value;
}

export function encodeBase58(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  const digits: number[] = [0];
  for (let i = zeros; i < bytes.length; i += 1) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j += 1) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let out = "1".repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i -= 1) out += BASE58[digits[i]];
  return out;
}
