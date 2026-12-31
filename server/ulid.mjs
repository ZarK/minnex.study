// Crockford base32 ULID generator (spec 8.1: "User-created objects and entries use ULIDs").
// No external dependency: 48-bit millisecond timestamp (10 chars) + 80-bit crypto-random
// (16 chars) = 26 chars total, encoded with the uppercase Crockford alphabet that excludes
// the visually ambiguous I, L, O, and U.

import { randomBytes } from 'node:crypto'

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const TIME_CHARS = 10
const RANDOM_CHARS = 16
const RANDOM_BYTES = 10 // 80 bits, divides evenly into 16 five-bit groups with no waste/bias
const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/

// Generates a new ULID. Date.now() is read here (not at module load) so every call reflects
// the current time and the function remains easy to test/mock by time.
export function ulid() {
  return `${encodeTime(Date.now())}${encodeRandom()}`
}

export function isUlid(value) {
  return typeof value === 'string' && ULID_PATTERN.test(value)
}

function encodeTime(timestamp) {
  let remaining = timestamp
  let encoded = ''
  for (let index = 0; index < TIME_CHARS; index += 1) {
    const digit = remaining % 32
    encoded = CROCKFORD_ALPHABET[digit] + encoded
    remaining = Math.floor(remaining / 32)
  }
  return encoded
}

function encodeRandom() {
  const bytes = randomBytes(RANDOM_BYTES)
  let bits = 0n
  for (const byte of bytes) bits = (bits << 8n) | BigInt(byte)
  let encoded = ''
  for (let index = 0; index < RANDOM_CHARS; index += 1) {
    const shift = BigInt(5 * (RANDOM_CHARS - 1 - index))
    encoded += CROCKFORD_ALPHABET[Number((bits >> shift) & 0x1fn)]
  }
  return encoded
}
