// Reviewed name claims for The Three Musketeers: the people and real places the novel depicts,
// each with the exact forms Robson's translation prints for them.
//
// A literary occurrence proves only that this edition names the subject. Every person carries a
// standing, so the product can tell a historical figure from a character Dumas invented and from
// one he built on a historical namesake; a place's coordinates come from its Wikidata item and
// never from the novel. Identities are recorded by Wikidata id (CC0) and were reviewed on
// 2026-09-21. Forms that would be ambiguous in this text are left out on purpose: bare
// "Bonacieux" (husband or wife), bare "de Winter" (the lord or Milady), bare "Louis" (two kings),
// and every common-noun title ("the cardinal", "the king", "the queen").

import { annotateWithClaims } from './prose-names.mjs'
import { registerReviewedNames } from './work-names.mjs'

export const WIKIDATA_SOURCE = Object.freeze({ id: 'wikidata', label: 'Wikidata', kind: 'gazetteer', rights: 'CC0' })
export const NAME_REVIEW_SOURCE = Object.freeze({ id: 'three-musketeers-name-review', label: 'Reviewed names in the Robson translation', kind: 'reviewed name list (2026-09-21)' })

const STANDING_CATEGORY = Object.freeze({
  historical: 'historical figure',
  composite: 'character drawn from a historical figure',
  fictional: 'fictional character',
})

// standing: 'historical' (the novel depicts a real person), 'composite' (a character Dumas
// built on a real namesake; `basedOn` names that person), 'fictional'.
export const THREE_MUSKETEERS_PEOPLE = Object.freeze([
  { key: 'd-artagnan', label: 'd’Artagnan', standing: 'composite', qid: 'Q12306805', basedOn: { qid: 'Q744183', label: 'Charles de Batz-Castelmore d’Artagnan (1611–1673)' }, matchNames: ['d’Artagnan', 'D’Artagnan'], description: 'A young Gascon who comes to Paris to join the King’s Musketeers.' },
  { key: 'athos', label: 'Athos', standing: 'composite', qid: 'Q1649854', basedOn: { qid: 'Q3741372', label: 'Armand d’Athos' }, matchNames: ['Athos', 'Comte de la Fère'], description: 'The eldest of the three musketeers, a nobleman serving under an assumed name.' },
  { key: 'porthos', label: 'Porthos', standing: 'composite', qid: 'Q936529', basedOn: { qid: 'Q3741955', label: 'Isaac de Porthau' }, matchNames: ['Porthos'], description: 'One of the three musketeers, proud of his strength and his appearance.' },
  { key: 'aramis', label: 'Aramis', standing: 'composite', qid: 'Q1773077', basedOn: { qid: 'Q14544902', label: 'Henri d’Aramitz' }, matchNames: ['Aramis'], description: 'One of the three musketeers, who means to enter the Church.' },
  { key: 'milady', label: 'Milady de Winter', standing: 'fictional', qid: 'Q507978', matchNames: ['Milady', 'Lady Clarik', 'Charlotte Backson', 'Anne de Breuil'], description: 'An agent of the cardinal, known under several names.' },
  { key: 'treville', label: 'Monsieur de Tréville', standing: 'historical', qid: 'Q670332', matchNames: ['Monsieur de Tréville', 'de Tréville', 'Tréville'], description: 'Captain of the King’s Musketeers.' },
  { key: 'richelieu', label: 'Cardinal Richelieu', standing: 'historical', qid: 'Q26702', matchNames: ['Cardinal Richelieu', 'Richelieu'], description: 'Chief minister of Louis XIII.' },
  { key: 'louis-xiii', label: 'Louis XIII', standing: 'historical', qid: 'Q737533', matchNames: ['Louis XIII'], description: 'King of France.' },
  { key: 'anne-of-austria', label: 'Anne of Austria', standing: 'historical', qid: 'Q151209', matchNames: ['Anne of Austria'], description: 'Queen of France, wife of Louis XIII.' },
  { key: 'buckingham', label: 'Duke of Buckingham', standing: 'historical', qid: 'Q313817', matchNames: ['Duke of Buckingham', 'Buckingham', 'George Villiers'], description: 'English favourite and minister, in love with the queen of France in the novel.' },
  { key: 'felton', label: 'John Felton', standing: 'historical', qid: 'Q262513', matchNames: ['John Felton', 'Felton'], description: 'The officer who guards Milady at Portsmouth.' },
  { key: 'chevreuse', label: 'Madame de Chevreuse', standing: 'historical', qid: 'Q438615', matchNames: ['Madame de Chevreuse', 'Marie Michon'], description: 'The queen’s exiled friend, who writes to Aramis under another name.' },
  { key: 'laporte', label: 'Laporte', standing: 'historical', qid: 'Q98962690', matchNames: ['Laporte'], description: 'The queen’s cloak-bearer and confidant.' },
  { key: 'constance', label: 'Constance Bonacieux', standing: 'fictional', qid: 'Q2392421', matchNames: ['Madame Bonacieux', 'Constance Bonacieux', 'Constance'], description: 'The queen’s linen-maid, loved by d’Artagnan.' },
  { key: 'monsieur-bonacieux', label: 'Monsieur Bonacieux', standing: 'fictional', matchNames: ['Monsieur Bonacieux'], description: 'A mercer, d’Artagnan’s landlord and Constance’s husband.' },
  { key: 'rochefort', label: 'Comte de Rochefort', standing: 'fictional', qid: 'Q2373832', matchNames: ['Comte de Rochefort', 'Rochefort'], description: 'The cardinal’s agent, first met at Meung.' },
  { key: 'lord-de-winter', label: 'Lord de Winter', standing: 'fictional', qid: 'Q21072307', matchNames: ['Lord de Winter'], description: 'An English nobleman, Milady’s brother-in-law.' },
  { key: 'planchet', label: 'Planchet', standing: 'fictional', qid: 'Q3391402', matchNames: ['Planchet'], description: 'D’Artagnan’s servant.' },
  { key: 'grimaud', label: 'Grimaud', standing: 'fictional', qid: 'Q21065544', matchNames: ['Grimaud'], description: 'Athos’s servant.' },
  { key: 'mousqueton', label: 'Mousqueton', standing: 'fictional', qid: 'Q21065543', matchNames: ['Mousqueton'], description: 'Porthos’s servant.' },
  { key: 'bazin', label: 'Bazin', standing: 'fictional', qid: 'Q21065542', matchNames: ['Bazin'], description: 'Aramis’s servant.' },
  { key: 'kitty', label: 'Kitty', standing: 'fictional', matchNames: ['Kitty'], description: 'Milady’s maid.' },
  { key: 'de-wardes', label: 'Comte de Wardes', standing: 'fictional', matchNames: ['Comte de Wardes', 'de Wardes'], description: 'A nobleman in the cardinal’s interest.' },
  { key: 'jussac', label: 'Jussac', standing: 'fictional', matchNames: ['Jussac'], description: 'An officer of the cardinal’s guards.' },
  { key: 'cahusac', label: 'Cahusac', standing: 'fictional', matchNames: ['Cahusac'], description: 'One of the cardinal’s guards.' },
  { key: 'madame-coquenard', label: 'Madame Coquenard', standing: 'fictional', matchNames: ['Madame Coquenard'], description: 'A procurator’s wife who provides for Porthos.' },
])

// point is [longitude, latitude] (WGS84) from the Wikidata item's coordinate. A town or city
// is 'medium': the novel names the place, not a spot inside it. A single building or street is
// 'high'. Regions and countries are left out: a dot in the middle of France says nothing.
export const THREE_MUSKETEERS_PLACES = Object.freeze([
  { key: 'paris', label: 'Paris', matchNames: ['Paris'], qid: 'Q90', point: [2.35222, 48.85667], confidence: 'medium' },
  { key: 'louvre', label: 'The Louvre', matchNames: ['Louvre'], qid: 'Q1075988', point: [2.33589, 48.86103], confidence: 'high', note: 'The royal palace, where the king and queen hold court.' },
  { key: 'bastille', label: 'The Bastille', matchNames: ['Bastille'], qid: 'Q1865480', point: [2.36917, 48.85333], confidence: 'high', note: 'The state prison in Paris; the fortress no longer stands.' },
  { key: 'luxembourg', label: 'The Luxembourg', matchNames: ['Luxembourg'], qid: 'Q329852', point: [2.3375, 48.84833], confidence: 'high', note: 'The Luxembourg palace and its grounds in Paris, beside which the duels are fought.' },
  { key: 'palais-cardinal', label: 'Palais-Cardinal', matchNames: ['Palais-Cardinal'], qid: 'Q329948', point: [2.33694, 48.86333], confidence: 'high', note: 'Richelieu’s residence, the later Palais-Royal.' },
  { key: 'pont-neuf', label: 'Pont Neuf', matchNames: ['Pont Neuf'], qid: 'Q335277', point: [2.34167, 48.8575], confidence: 'high' },
  { key: 'rue-ferou', label: 'Rue Férou', matchNames: ['Rue Férou'], qid: 'Q3448044', point: [2.33399, 48.8498], confidence: 'high', note: 'Where Athos lodges.' },
  { key: 'rue-de-vaugirard', label: 'Rue de Vaugirard', matchNames: ['Rue de Vaugirard'], qid: 'Q2707132', point: [2.31167, 48.84278], confidence: 'medium', note: 'Where Aramis lodges; the street is long and the house is not identified.' },
  { key: 'rue-du-vieux-colombier', label: 'Rue du Vieux-Colombier', matchNames: ['Rue du Vieux-Colombier'], qid: 'Q3452630', point: [2.33163, 48.8514], confidence: 'high', note: 'Where Monsieur de Tréville and Porthos live.' },
  { key: 'rue-servandoni', label: 'Rue Servandoni', matchNames: ['Rue Servandoni', 'Rue des Fossoyeurs'], qid: 'Q3450053', point: [2.33473, 48.85], confidence: 'high', note: 'The novel’s Rue des Fossoyeurs, where d’Artagnan lodges, is today’s Rue Servandoni.' },
  { key: 'saint-germain', label: 'Saint-Germain-en-Laye', matchNames: ['St. Germain', 'Saint-Germain'], qid: 'Q185075', point: [2.09056, 48.89639], confidence: 'medium' },
  { key: 'saint-cloud', label: 'Saint-Cloud', matchNames: ['St. Cloud'], qid: 'Q189153', point: [2.21528, 48.84639], confidence: 'medium' },
  { key: 'meung', label: 'Meung-sur-Loire', matchNames: ['Meung'], qid: 'Q658776', point: [1.69833, 47.82861], confidence: 'medium', note: 'Where the story opens.' },
  { key: 'tarbes', label: 'Tarbes', matchNames: ['Tarbes'], qid: 'Q184023', point: [0.07444, 43.23278], confidence: 'medium' },
  { key: 'tours', label: 'Tours', matchNames: ['Tours'], qid: 'Q288', point: [0.68833, 47.39278], confidence: 'medium' },
  { key: 'chantilly', label: 'Chantilly', matchNames: ['Chantilly'], qid: 'Q126675', point: [2.46083, 49.18694], confidence: 'medium' },
  { key: 'beauvais', label: 'Beauvais', matchNames: ['Beauvais'], qid: 'Q174257', point: [2.0875, 49.43417], confidence: 'medium' },
  { key: 'crevecoeur', label: 'Crèvecœur-le-Grand', matchNames: ['Crèvecoeur'], qid: 'Q748650', point: [2.07806, 49.60833], confidence: 'low', note: 'The novel says only “Crèvecoeur”; the town on the road from Beauvais to Amiens is the likely one.' },
  { key: 'amiens', label: 'Amiens', matchNames: ['Amiens'], qid: 'Q41604', point: [2.29778, 49.89194], confidence: 'medium' },
  { key: 'calais', label: 'Calais', matchNames: ['Calais'], qid: 'Q6454', point: [1.85556, 50.9475], confidence: 'medium' },
  { key: 'boulogne', label: 'Boulogne-sur-Mer', matchNames: ['Boulogne'], qid: 'Q81997', point: [1.61389, 50.72556], confidence: 'medium' },
  { key: 'dover', label: 'Dover', matchNames: ['Dover'], qid: 'Q179224', point: [1.31222, 51.1275], confidence: 'medium' },
  { key: 'london', label: 'London', matchNames: ['London'], qid: 'Q84', point: [-0.1275, 51.50722], confidence: 'medium' },
  { key: 'windsor', label: 'Windsor', matchNames: ['Windsor'], qid: 'Q42646', point: [-0.60444, 51.48389], confidence: 'medium', note: 'The royal castle, where Buckingham is hunting with the king.' },
  { key: 'portsmouth', label: 'Portsmouth', matchNames: ['Portsmouth'], qid: 'Q72259', point: [-1.08722, 50.80583], confidence: 'medium' },
  { key: 'la-rochelle', label: 'La Rochelle', matchNames: ['La Rochelle'], qid: 'Q82185', point: [-1.15139, 46.15944], confidence: 'medium', note: 'The Huguenot port besieged by the king’s army.' },
  { key: 'isle-of-re', label: 'Isle of Ré', matchNames: ['Isle of Ré'], qid: 'Q292384', point: [-1.41667, 46.2], confidence: 'medium' },
  { key: 'surgeres', label: 'Surgères', matchNames: ['Surgères'], qid: 'Q828767', point: [-0.75167, 46.10806], confidence: 'medium' },
  { key: 'bethune', label: 'Béthune', matchNames: ['Béthune'], qid: 'Q207145', point: [2.63933, 50.53095], confidence: 'medium' },
  { key: 'armentieres', label: 'Armentières', matchNames: ['Armentières'], qid: 'Q193925', point: [2.88028, 50.68722], confidence: 'medium' },
  { key: 'lille', label: 'Lille', matchNames: ['Lille'], qid: 'Q648', point: [3.0575, 50.63194], confidence: 'medium' },
  { key: 'arras', label: 'Arras', matchNames: ['Arras'], qid: 'Q131329', point: [2.78, 50.28917], confidence: 'medium' },
  { key: 'festubert', label: 'Festubert', matchNames: ['Festubert'], qid: 'Q1030579', point: [2.73667, 50.54333], confidence: 'medium' },
  { key: 'fromelles', label: 'Fromelles', matchNames: ['Fromelles'], qid: 'Q642650', point: [2.855, 50.60639], confidence: 'medium' },
  { key: 'neufchatel', label: 'Neufchâtel-en-Bray', matchNames: ['Neufchâtel'], qid: 'Q659248', point: [1.44056, 49.73389], confidence: 'low', note: 'The novel says only “Neufchâtel”, on the road back from Calais.' },
  { key: 'dammartin', label: 'Dammartin-en-Goële', matchNames: ['Dammartin'], qid: 'Q250742', point: [2.68139, 49.05417], confidence: 'low', note: 'The novel says only “Dammartin”.' },
])

// The Library says this book's names were reviewed, and how many.
registerReviewedNames('three-musketeers', { people: THREE_MUSKETEERS_PEOPLE.length, places: THREE_MUSKETEERS_PLACES.length })

/**
 * The adapter's annotate hook: marks every reviewed name in the reading text and lists the
 * attested people and places as the edition's entities, in the shape the Edda's apparatus
 * entities have ({ key, label, kind, corpusCategory?, description?, source, attestations }).
 */
export function annotateThreeMusketeers(parsed) {
  return annotateWithClaims(parsed, THREE_MUSKETEERS_PEOPLE, THREE_MUSKETEERS_PLACES, NAME_REVIEW_SOURCE, (claim) => STANDING_CATEGORY[claim.standing])
}
