// Stack-safe array and numeric helpers.
//
// In V8, spreading a large array into function arguments (`target.push(...items)`,
// `Math.min(...values)`, `Math.max(...values)`, `String.fromCodePoint(...codes)`) pushes
// every element onto the JS call stack and throws `RangeError: Maximum call stack size
// exceeded` once an array passes ~65k–125k items (for example Marco Polo's 162k co-mention
// edges or Wikidata's 70k lineage records). Every helper here iterates in O(n) heap loops
// with O(1) call-stack depth.

/** Appends every item of `items` to `target` without spreading onto the JS call stack. */
export function appendAll(target, items) {
  if (!items) return target
  if (Array.isArray(items)) {
    const length = items.length
    for (let index = 0; index < length; index += 1) {
      target.push(items[index])
    }
  } else {
    for (const item of items) {
      target.push(item)
    }
  }
  return target
}

/** Prepends every item of `items` to the front of `target` without spreading onto the JS call stack. */
export function prependAll(target, items) {
  if (!items) return target
  const prefix = Array.isArray(items) && items !== target ? items : [...items]
  if (prefix.length === 0) return target
  const originalLength = target.length
  target.length = originalLength + prefix.length
  for (let index = originalLength - 1; index >= 0; index -= 1) {
    target[index + prefix.length] = target[index]
  }
  for (let index = 0; index < prefix.length; index += 1) {
    target[index] = prefix[index]
  }
  return target
}

/** Replaces `deleteCount` items at `start` with `items` without spreading onto the JS call stack. */
export function spliceInsertAll(target, start, deleteCount, items) {
  const inserted = !items ? [] : (Array.isArray(items) && items !== target ? items : [...items])
  if (inserted.length === 0) {
    target.splice(start, deleteCount)
    return target
  }
  const length = target.length
  const actualStart = start < 0 ? Math.max(length + start, 0) : Math.min(start, length)
  const actualDelete = Math.min(Math.max(deleteCount, 0), length - actualStart)
  const tail = target.slice(actualStart + actualDelete)
  target.length = actualStart
  appendAll(target, inserted)
  appendAll(target, tail)
  return target
}

/** Minimum numeric value across `values` (matching Math.min semantics with O(1) call stack). */
export function minNumber(values, initial = Infinity) {
  let best = initial
  if (Number.isNaN(best)) return NaN
  for (const value of values) {
    if (Number.isNaN(value)) return NaN
    if (value < best) best = value
  }
  return best
}

/** Maximum numeric value across `values` (matching Math.max semantics with O(1) call stack). */
export function maxNumber(values, initial = -Infinity) {
  let best = initial
  if (Number.isNaN(best)) return NaN
  for (const value of values) {
    if (Number.isNaN(value)) return NaN
    if (value > best) best = value
  }
  return best
}

/** Minimum numeric value projected by `select` across `values` with O(1) call stack. */
export function minBy(values, select, initial = Infinity) {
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
export function maxBy(values, select, initial = -Infinity) {
  let best = initial
  if (Number.isNaN(best)) return NaN
  for (const item of values) {
    const value = select(item)
    if (Number.isNaN(value)) return NaN
    if (value > best) best = value
  }
  return best
}
