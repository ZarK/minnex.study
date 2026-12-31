// Authored, sourced Bible relationship claims (docs/spec.md 6.5, 7.7; issue #5). STEPBible TIPNR
// supplies KINSHIP (parents/siblings/partners/offspring), descent, and tribe/nation membership
// directly from the installed data -- those edges are parsed, not authored here. What TIPNR does
// NOT encode is the NARRATIVE relationships between figures: allegiance, service, succession, rule,
// and conflict. This file is a small, bounded, curated seed of exactly those, each citing a real
// Bible reference (OSIS book.chapter.verse) so it is never presented as inferred from co-occurrence
// alone (spec 6.5). Every claim is stamped authoredBy:'curated' by the graph service, which is what
// distinguishes it from both installed data (no authoredBy) and a user's own claim (authoredBy:
// 'user'); its `note` becomes the edge's sourceNote shown in the inspector and claim-comparison.
//
// Endpoints are resolved by NAME against the parsed TIPNR nodes at read time (graph-service.mjs),
// never hard-wired to a node id: `from`/`to` give the figure's name plus a `book` hint (an OSIS
// book code such as '1SA') that disambiguates a shared name (e.g. King Saul, whose story is in
// 1-2 Samuel, from Saul of Tarsus in Acts). A claim whose endpoints do not both resolve to an
// installed node is dropped with a warning rather than drawn as a dangling edge.

const OT = { id: 'bible-ot', label: 'Hebrew Bible (narrative)', kind: 'biblical narrative' }
const NT = { id: 'bible-nt', label: 'New Testament (Acts)', kind: 'biblical narrative' }

function cite(citation, source) {
  return { citation, source, count: 1 }
}

// A person endpoint: the figure's name (matched case-insensitively against the parsed node's
// label, tolerant of a disambiguation suffix) plus the OSIS book whose narrative attests the
// relationship (used to pick the right node when a name is shared, and as the edge's evidence book).
function who(name, book) {
  return { name, book }
}

export const BIBLE_RELATIONSHIP_CLAIMS = [
  // -- alliance-service: allegiance, service, conflict ------------------------------------------
  {
    id: 'brc-jonathan-david-ally',
    corpusId: 'bible',
    from: who('Jonathan', '1SA'),
    to: who('David', '1SA'),
    kind: 'ally-of',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('1 Samuel 18:1-4 (the covenant of Jonathan and David)', OT)],
    note: 'Jonathan makes a covenant of friendship with David (1 Samuel 18:1-4); a narrative allegiance, not a kinship tie.',
  },
  {
    id: 'brc-david-serves-saul',
    corpusId: 'bible',
    from: who('David', '1SA'),
    to: who('Saul', '1SA'),
    kind: 'serves',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('1 Samuel 16:21 (David becomes Saul’s armour-bearer)', OT)],
    note: 'David enters Saul’s service as musician and armour-bearer (1 Samuel 16:21) before their later estrangement.',
  },
  {
    id: 'brc-saul-opposes-david',
    corpusId: 'bible',
    from: who('Saul', '1SA'),
    to: who('David', '1SA'),
    kind: 'opposes',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('1 Samuel 19:1-10 (Saul seeks David’s life)', OT)],
    note: 'Saul turns against David and repeatedly seeks his life (1 Samuel 19); the same pair are covenant-allies through Jonathan and open enemies through Saul — a genuine conflicting relationship, shown as such.',
  },
  {
    id: 'brc-aaron-serves-moses',
    corpusId: 'bible',
    from: who('Aaron', 'EXO'),
    to: who('Moses', 'EXO'),
    kind: 'serves',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('Exodus 4:14-16 (Aaron as Moses’ spokesman)', OT)],
    note: 'Aaron is appointed Moses’ spokesman before Pharaoh (Exodus 4:14-16). (Aaron is also Moses’ brother — that kinship comes from the installed TIPNR data, not this claim.)',
  },
  {
    id: 'brc-barnabas-paul-ally',
    corpusId: 'bible',
    from: who('Barnabas', 'ACT'),
    to: who('Paul', 'ACT'),
    kind: 'ally-of',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('Acts 13:1-3 (Barnabas and Saul set apart and sent together)', NT)],
    note: 'Barnabas and Saul/Paul are commissioned together for the first missionary journey (Acts 13:1-3); the same journey the atlas plots as Paul’s first journey.',
  },

  // -- claim-succession: succession and rule ---------------------------------------------------
  {
    id: 'brc-david-succeeds-saul',
    corpusId: 'bible',
    from: who('David', '2SA'),
    to: who('Saul', '1SA'),
    kind: 'succeeds',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('2 Samuel 5:1-3 (David anointed king over Israel)', OT)],
    note: 'David succeeds Saul as king over all Israel (2 Samuel 5:1-3).',
  },
  {
    id: 'brc-solomon-succeeds-david',
    corpusId: 'bible',
    from: who('Solomon', '1KI'),
    to: who('David', '1KI'),
    kind: 'succeeds',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('1 Kings 2:12 (Solomon sits on the throne of David)', OT)],
    note: 'Solomon succeeds his father David to the throne (1 Kings 2:12).',
  },
  {
    id: 'brc-joshua-succeeds-moses',
    corpusId: 'bible',
    from: who('Joshua', 'JOS'),
    to: who('Moses', 'DEU'),
    kind: 'succeeds',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('Deuteronomy 34:9; Joshua 1:1-2 (Joshua succeeds Moses)', OT)],
    note: 'Joshua succeeds Moses as leader of Israel (Deuteronomy 34:9; Joshua 1:1-2).',
  },
  {
    id: 'brc-elisha-succeeds-elijah',
    corpusId: 'bible',
    from: who('Elisha', '2KI'),
    to: who('Elijah', '2KI'),
    kind: 'succeeds',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('2 Kings 2:9-15 (Elisha receives Elijah’s mantle)', OT)],
    note: 'Elisha succeeds Elijah as prophet, taking up his mantle (2 Kings 2:9-15).',
  },
]

// Authored groups this corpus needs that the installed data does not name as such. TIPNR does mark
// tribes/nations (parsed as groups), so this stays small: a curated group is added only when a
// well-known collective is not a TIPNR record. Each membership is resolved and cited by the graph
// service exactly like the relationship claims above.
export const BIBLE_RELATIONSHIP_GROUPS = []
