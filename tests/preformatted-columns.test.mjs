// An ebook made from plain text sets its tables in <pre>. An edition that reads column lines keeps
// the lines of such a table and reads the other preformatted text as paragraphs.

import assert from 'node:assert/strict'
import test from 'node:test'

import { parseGutenbergHtml } from '../server/corpus/formats/gutenberg-html.mjs'

// From chapter VII of A Voyage to Terra Australis, volume 1 (Project Gutenberg #12929), and a
// note of Missionary Travels and Researches in South Africa (#1039), as their HTML files set them.
const PAGE = `<html><head><title>A Voyage to Terra Australis</title></head><body>
<pre>*** START OF THE PROJECT GUTENBERG EBOOK A VOYAGE TO TERRA AUSTRALIS ***</pre>
<h2>CHAPTER VII.</h2>

<p>This morning, two sets of distances of the sun west of the moon were observed, and our situation at noon was as follows:

<pre>
Latitude,                                           43°  7' S.
Longitude from the lunar observations,             145  16  E.
Rocky Point, distant six or seven miles,         N.  3 W.
Mount De Witt,                                   S. 77 E.
</pre>

<p>It afterwards appeared, that these smaller hills stood upon the extremity of a point.

<pre xml:space="preserve">
   * The Dutch clergy, too, are not wanting in worldly wisdom. A
   fountain is bought, and the lands which it can irrigate
   parceled out and let to villagers.

   As they increase in numbers, the rents rise and the church
   becomes rich.
</pre>
<pre>*** END OF THE PROJECT GUTENBERG EBOOK A VOYAGE TO TERRA AUSTRALIS ***</pre>
</body></html>`

test('a table set in preformatted text keeps its lines, and other preformatted text reads as paragraphs', () => {
  const [chapter] = parseGutenbergHtml(PAGE, { divisionLevels: [2], columnLines: true }).books
  assert.deepEqual(chapter.units.map((unit) => [unit.text, unit.paragraphStyle]), [
    ['This morning, two sets of distances of the sun west of the moon were observed, and our situation at noon was as follows:', undefined],
    ['Latitude, 43° 7\' S.\nLongitude from the lunar observations, 145 16 E.\nRocky Point, distant six or seven miles, N. 3 W.\nMount De Witt, S. 77 E.', 'verse'],
    ['It afterwards appeared, that these smaller hills stood upon the extremity of a point.', undefined],
    ['* The Dutch clergy, too, are not wanting in worldly wisdom. A fountain is bought, and the lands which it can irrigate parceled out and let to villagers.', undefined],
    ['As they increase in numbers, the rents rise and the church becomes rich.', undefined],
  ])
})

test('an edition that does not ask for column lines reads preformatted text as before', () => {
  const [chapter] = parseGutenbergHtml(PAGE, { divisionLevels: [2] }).books
  assert.equal(chapter.units.length, 4)
  assert.equal(chapter.units[1].text, 'Latitude, 43° 7\' S. Longitude from the lunar observations, 145 16 E. Rocky Point, distant six or seven miles, N. 3 W. Mount De Witt, S. 77 E.')
})
