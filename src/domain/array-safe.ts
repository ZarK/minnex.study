// Stack-safe array, numeric, and code-point helpers for the browser runtime.
//
// Spreading large iterables into function calls (`push(...arr)`, `Math.min(...arr)`,
// `Math.max(...arr)`, `String.fromCodePoint(...codes)`) allocates one stack frame slot
// per element and throws `RangeError: Maximum call stack size exceeded` once an array
// exceeds V8's argument stack limit. These helpers use O(1) call-stack depth.

/** Appends every item of `items` to `target` without spreading onto the JS call stack. */
export function appendAll<T>(target: T[], items: Iterable<T> | null | undefined): T[] {
  if (!items) return target
  if (Array.isArray(items)) {
    const length = items.length
    for (let index = 0; index < length; index += 1) {
      target.push(items[index]!)
    }
  } else {
    for (const item of items) {
      target.push(item)
    }
  }
  return target
}

/** Minimum numeric value across `values` (matching Math.min semantics with O(1) call stack). */
export function minNumber(values: Iterable<number>, initial = Infinity): number {
  let best = initial
  if (Number.isNaN(best)) return NaN
  for (const value of values) {
    if (Number.isNaN(value)) return NaN
    if (value < best) best = value
  }
  return best
}

/** Maximum numeric value across `values` (matching Math.max semantics with O(1) call stack). */
export function maxNumber(values: Iterable<number>, initial = -Infinity): number {
  let best = initial
  if (Number.isNaN(best)) return NaN
  for (const value of values) {
    if (Number.isNaN(value)) return NaN
    if (value > best) best = value
  }
  return best
}

/** Minimum numeric value projected by `select` across `values` with O(1) call stack. */
export function minBy<T>(values: Iterable<T>, select: (item: T) => number, initial = Infinity): number {
  let best = initial
  if (Number.isNaN(best)) return NaN
  for (const item of values) {
    const value = select(item)
    if (Number.isNaN(value)) return NaN
    if (value < best) best = value
  }
  return best
}

/** Maximum numeric value projected by `select` across `values` with O(1) call stack. */
export function maxBy<T>(values: Iterable<T>, select: (item: T) => number, initial = -Infinity): number {
  let best = initial
  if (Number.isNaN(best)) return NaN
  for (const item of values) {
    const value = select(item)
    if (Number.isNaN(value)) return NaN
    if (value > best) best = value
  }
  return best
}

/** Encodes Unicode code points into a string in stack-safe chunks. */
export function stringFromCodePoints(codePoints: Iterable<number>): string {
  const CHUNK = 8192
  const list = Array.isArray(codePoints) ? codePoints : [...codePoints]
  if (list.length <= CHUNK) return String.fromCodePoint(...list)
  let out = ''
  for (let offset = 0; offset < list.length; offset += CHUNK) {
    out += String.fromCodePoint(...list.slice(offset, offset + CHUNK))
  }
  return out
}
