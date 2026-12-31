// Jeremiah Curtin's translations of Sienkiewicz, as Project Gutenberg prints them.

import { romanNumeralValue } from '../../chaptered-prose.mjs'

// Curtin's Sienkiewicz editions set their headings the same way across the trilogy.
export const CURTIN_SECTIONS = [
  { pattern: /^INTRODUCTION\.$/u, path: (_match, part) => (part ? `${part}/introduction` : 'introduction'), title: 'Introduction' },
  { pattern: /^NOTES\.$/u, path: (_match, part) => (part ? `${part}/notes` : 'notes'), title: 'Notes' },
  { pattern: /^CHAPTER ([IVXLC]+)\.$/u, path: (match, part) => `${part ? `${part}/` : ''}c${romanNumeralValue(match[1])}` },
  { pattern: /^EPILOGUE\.$/u, path: (_match, part) => (part ? `${part}/epilogue` : 'epilogue'), title: 'Epilogue' },
  { pattern: /^FOOTNOTES:$/u, notes: true },
  { pattern: /^THE END\.$/u, endsNotes: true },
]

// Curtin's plates, their captions and running heads, and how the typist spelled ż and œ.
export const CURTIN_LEAVE_OUT = /^(?:\[Illustration|Copyright, \d{4}|THE DELUGE\.?$|PAN MICHAEL\.?$|WITH FIRE AND SWORD\.?$|THE END\.?$|END OF VOL\.)/u
export const CURTIN_CHARACTERS = [[/\[oe\]/gu, 'œ'], [/\[\.Z\]/gu, 'Ż'], [/\[\.z\]/gu, 'ż']]
