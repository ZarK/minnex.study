// The Bruce and The Wallace keep the glossary their editors printed, and leave out what the
// transcriber and the publisher set after the book.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergText } from '../server/corpus/chaptered-prose.mjs'
import { WORK as THE_BRUCE } from '../server/corpus/works/the-bruce.mjs'
import { WORK as THE_WALLACE } from '../server/corpus/works/the-wallace.mjs'

const options = ({ sections, leaveOut, characters, verseIndent }) => ({ sections, leaveOut, characters, verseIndent })

// From Project Gutenberg eBook #44292, The Bruce (Mackenzie's edition).
const BRUCE_EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK 44292 ***

APPENDIX H

GRAMMAR


1. The verb _suppos_ is several times used as a conjunction.




GLOSSARY


    1. Familiar words slightly disguised by spelling are not included.


Abais, _v._, to abash, dismay, discourage;
  _p.p._ Abaysit, dismayed

Aller, _gen. pl._ of all: _thar aller_, of them all, I. 137. See
_Grammar_

Ythand, _adj._, diligent, constant, tenacious, also _adv._, Ythandly




LIST OF PRINCIPAL WORKS IN REFERENCES


R. S. = Rolls Series. R. C. = Record Commission.

WRIGHT, THOMAS: _Political Songs of England._ Camden Society.


THE END


BILLING AND SONS, LTD., PRINTERS, GUILDFORD




Transcriber's Note


Page headers have been reformatted as sidenotes.

The following apparent errors have been corrected:

p. xvi (note) "xv-xxv" changed to "xv-xxv."

*** END OF THE PROJECT GUTENBERG EBOOK 44292 ***
`

test('The Bruce keeps its glossary and ends with the book, not with the transcriber’s note', () => {
  const parsed = parseGutenbergText(BRUCE_EXCERPT, options(THE_BRUCE.editions[0]))
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.map((unit) => unit.text)]), [
    ['appendix-h', 'Appendix H: Grammar', ['1. The verb suppos is several times used as a conjunction.']],
    ['glossary', 'Glossary', [
      '1. Familiar words slightly disguised by spelling are not included.',
      'Abais, v., to abash, dismay, discourage; p.p. Abaysit, dismayed',
      'Aller, gen. pl. of all: thar aller, of them all, I. 137. See Grammar',
      'Ythand, adj., diligent, constant, tenacious, also adv., Ythandly',
    ]],
    ['list-of-principal-works', 'List of Principal Works in References', [
      'R. S. = Rolls Series. R. C. = Record Commission.',
      'WRIGHT, THOMAS: Political Songs of England. Camden Society.',
    ]],
  ])
})

// From Project Gutenberg eBook #49580, Wallace (Jamieson's edition in the reprint of 1869).
const WALLACE_EXCERPT = `*** START OF THE PROJECT GUTENBERG EBOOK 49580 ***

EXPLANATION OF THE VIGNETTE IN THE TITLE-PAGE OF THIS VOLUME.


if he recollect that many common words appear here under a disguised
orthography, especially by the frequent use of _w_ for _v_.




A

GLOSSARY

TO

_THE BRUCE_ AND _WALLACE_.


A

  A, _one_.

  Air, ayr, _before_; _early_.
    In apert, _evidently_; _openly_.


  G

  Gane, _to be fit_.

  Kyrkynfest, _feast given when a woman first goes to church after
    childbirth_.

  Yumenry, _armed peasantry_.




Printed by Robert Anderson, 22 Ann Street, Glasgow.




_WORKS PUBLISHED_

BY

MAURICE OGLE & COY.,

GLASGOW.




Transcriber's Note


Duplicate headings have been removed.

*** END OF THE PROJECT GUTENBERG EBOOK 49580 ***
`

test('The Wallace keeps its glossary under the title it prints, without the publisher’s list or the transcriber’s note', () => {
  const parsed = parseGutenbergText(WALLACE_EXCERPT, options(THE_WALLACE.editions[0]))
  assert.deepEqual(parsed.books.map((book) => [book.slug, book.title, book.units.map((unit) => unit.text)]), [
    ['explanation-of-the-vignette-in-the-title-page-of-this-volume', 'Explanation of the Vignette in the Title-page of This Volume', ['if he recollect that many common words appear here under a disguised orthography, especially by the frequent use of w for v.']],
    ['glossary', 'A Glossary to The Bruce and Wallace', [
      'A',
      'A, one.',
      'Air, ayr, before; early. In apert, evidently; openly.',
      'G',
      'Gane, to be fit.',
      'Kyrkynfest, feast given when a woman first goes to church after childbirth.',
      'Yumenry, armed peasantry.',
    ]],
  ])
})
