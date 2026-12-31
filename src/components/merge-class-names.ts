import clsx, { type ClassValue } from 'clsx'

export function mergeClassNames(...values: ClassValue[]) {
  return clsx(values)
}

