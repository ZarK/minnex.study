// The Old English Beowulf is read as Harrison and Sharp printed it: a heading that runs over two
// lines stays one heading, the note on the Finnsburg fragment's heading stays with it, and both
// lists of abbreviations and the addenda are divisions of the book.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'
import { WORK } from '../server/corpus/works/beowulf.mjs'

// From Project Gutenberg eBook #9700, Beówulf (Harrison and Sharp, fourth edition, as printed).
const EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK BEOWULF ***

** Preface to the Project Gutenberg Edition of Beowulf **

This text is a corrected version of the fourth edition of Harrison and
Sharp in its entirety.

PREFACE TO THE FOURTH EDITION.

October, 1893.

ARGUMENT.

The only national [Anglo-Saxon] epic which has been preserved entire is
BEÓWULF.

XXXI. HE GIVES PRESENTS TO HYGELAC. HYGELAC REWARDS HIM. HYGELAC'S DEATH.
      BEÓWULF REIGNS.

2145 "Swâ se þeód-kyning      þeáwum lyfde;
     "nealles ic þâm leánum      forloren häfde,




APPENDIX


THE ATTACK IN FINNSBURG. [Footnote: See v. 1069 _seqq._]

     ". . . . . . . . . . . näs byrnað næfre."
     Hleoðrode þâ      heaðo-geong cyning:




LIST OF NAMES; NOTES; AND GLOSSARY.

ABBREVIATIONS

m.: masculine.
f.: feminine.

Words beginning with ge- will be found under their root-word.




LIST OF NAMES.

Abel, Cain's brother, 108.



ABBREVIATIONS.

               B.: Bugge.
              Br.: S.A. Brooke, Hist. of Early Eng. Lit.



NOTES.

l. 1. hwät: for this interjectional formula opening a poem, cf. _Andreas,
Daniel, Juliana, Exodus, Fata Apost., Dream of the Rood_.



ADDENDA.

l. 3070. H.-So. begins a new line with swâ.




GLOSSARY

A

ac, conj. denoting contrariety: hence 1) _but_ (like N.H.G. sondern), 109,
135, 339, etc. [non-existant form--KTH]



CORRECTIONS MADE TO THE SOURCE TEXT:

ARGUMENT, recals = recalls

*** END OF THE PROJECT GUTENBERG EBOOK BEOWULF ***
`

test('the Old English Beowulf keeps its two-line heading, the note on the fragment, its lists and its addenda', () => {
  const edition = WORK.editions.find((row) => row.resourceId === 'beowulf-ang')
  const parsed = parseGutenbergText(EXCERPT, { sections: edition.sections, characters: edition.characters, begins: edition.begins })
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.map((unit) => unit.text)]), [
    ['preface-to-the-fourth-edition', 'Preface to the Fourth Edition', ['October, 1893.']],
    ['argument', 'Argument', ['The only national [Anglo-Saxon] epic which has been preserved entire is BEÓWULF.']],
    ['c31', 'XXXI. HE GIVES PRESENTS TO HYGELAC. HYGELAC REWARDS HIM. HYGELAC\'S DEATH. BEÓWULF REIGNS', ['2145 "Swâ se þeód-kyning þeáwum lyfde;\n"nealles ic þâm leánum forloren häfde,']],
    ['attack-in-finnsburg', 'The Attack in Finnsburg', ['THE ATTACK IN FINNSBURG.', '". . . . . . . . . . . näs byrnað næfre."\nHleoðrode þâ heaðo-geong cyning:']],
    ['abbreviations', 'Abbreviations', ['m.: masculine.\nf.: feminine.', 'Words beginning with ge- will be found under their root-word.']],
    ['list-of-names', 'List of Names', ['Abel, Cain\'s brother, 108.']],
    ['abbreviations-in-the-notes', 'Abbreviations', ['B.: Bugge.\nBr.: S.A. Brooke, Hist. of Early Eng. Lit.']],
    ['notes', 'Notes', ['l. 1. hwät: for this interjectional formula opening a poem, cf. Andreas, Daniel, Juliana, Exodus, Fata Apost., Dream of the Rood.']],
    ['addenda', 'Addenda', ['l. 3070. H.-So. begins a new line with swâ.']],
  ])
  assert.deepEqual(parsed.books[3].units[0].footnotes, ['See v. 1069 seqq.'])
})
