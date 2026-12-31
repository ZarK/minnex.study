// Galdós's Episodios nacionales in Spanish, as Project Gutenberg prints them.

// The Episodios nacionales number their chapters and leave them untitled. What follows a book's
// end is a list of its translations, or its contents with the notes printed behind them.
export const GALDOS_SECTIONS = [
  { pattern: /^-?([IVXLC]+)-?$/u, path: (_match, _part, count) => `c${count}`, title: (match) => `Capítulo ${match[1]}` },
  { pattern: /^ÍNDICE$/u, notes: true },
  { pattern: /^TRADUCCIONES DE DIVERSAS OBRAS$/u, skip: true },
]
// The editor's notes that only record a misprint go too, with the printer's credit.
export const GALDOS_LEAVE_OUT = /^(?:FIN(?: DE .*)?|\[Ilustraci[óo]n.*|\[Illustration.*|\[Nota \d+: «.*» en el original.*|Benito Pérez Galdós; edición ilustrada.*)$/u

export const GALDOS_CHARACTERS = [[/_+/gu, '']]
