import assert from "node:assert/strict";
import test from "node:test";
import { decodePoolAccount } from "./pool.js";

test("Pool account decoder reads AUM, the weight buffer, and the fee APR", () => {
  const bytes = Buffer.alloc(400);
  let offset = 8;
  offset = writeU32(bytes, offset, 4);
  bytes.write("Pool", offset, "utf8");
  offset += 4;
  offset = writeU32(bytes, offset, 1);
  bytes[offset] = 7;
  offset += 32;
  offset = writeU128(bytes, offset, 664_308_395_812_610n);
  offset = writeU128(bytes, offset, 1_000_000_000_000_000n);
  offset = writeU128(bytes, offset, 1_000n);
  offset = writeU64(bytes, offset, 0n);
  for (const fee of [100n, 100n, 20n, 10n, 100n, 2n, 5n, 150n, 2_500n]) {
    offset = writeU64(bytes, offset, fee);
  }
  offset = writeI64(bytes, offset, 1_795_835_701n);
  offset = writeU64(bytes, offset, 2_055n);
  writeU64(bytes, offset, 42n);

  const pool = decodePoolAccount(bytes);
  assert.equal(pool.name, "Pool");
  assert.equal(pool.custodies.length, 1);
  assert.equal(pool.aumUsdMicro, 664_308_395_812_610n);
  assert.equal(pool.tokenWeightageBufferBps, 1_000n);
  assert.equal(pool.addRemoveLiquidityBps, 20n);
  assert.equal(pool.taxBps, 100n);
  assert.equal(pool.swapMultiplier, 100n);
  assert.equal(pool.protocolShareBps, 2_500n);
  assert.equal(pool.feeAprBps, 2_055n);
  assert.equal(pool.realizedFeeUsdMicro, 42n);
  assert.equal(pool.aprLastUpdated, 1_795_835_701n);
});

function writeU32(buffer: Buffer, offset: number, value: number): number {
  buffer.writeUInt32LE(value, offset);
  return offset + 4;
}

function writeU64(buffer: Buffer, offset: number, value: bigint): number {
  buffer.writeBigUInt64LE(value, offset);
  return offset + 8;
}

function writeI64(buffer: Buffer, offset: number, value: bigint): number {
  buffer.writeBigInt64LE(value, offset);
  return offset + 8;
}

function writeU128(buffer: Buffer, offset: number, value: bigint): number {
  let rest = value;
  for (let i = 0; i < 16; i += 1) {
    buffer[offset + i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return offset + 16;
}
