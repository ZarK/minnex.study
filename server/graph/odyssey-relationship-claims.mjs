// Authored, sourced Odyssey relationship claims (docs/spec.md 6.5, 7.7; issue #5). The installed
// Recogito annotations tell us WHO is mentioned WHERE (person entities keyed to CTS line
// references) but assert no relationships between them. This file is a small, bounded, curated seed
// of the epic's core relationships -- kinship, divine allegiance and enmity, guest-friendship
// (xenia), loyal service, and the suitors' opposition -- each citing a real Odyssey passage (CTS
// book.line) so it is never presented as inferred from co-mention alone (spec 6.5). Divine and
// mythic relationships carry confidence 'literary'; narrated human ones carry 'high'/'medium'.
// Every claim is stamped authoredBy:'curated' by the graph service (distinguishing it from a user's
// own claim) and its `note` becomes the edge's sourceNote in the inspector and claim-comparison.
//
// Endpoints resolve by NAME against the parsed Recogito person nodes at read time
// (graph-service.mjs); `book` is the Odyssey book whose lines attest the relationship (used to
// order/annotate the evidence, and available to disambiguate a shared name). A claim whose
// endpoints do not both resolve to an installed entity is dropped with a warning, never drawn as a
// dangling edge.

const HOMER = { id: 'homer-odyssey', label: 'Homer, Odyssey', kind: 'Greek epic' }

function cite(citation) {
  return { citation, source: HOMER, count: 1 }
}

function who(name, book) {
  return { name, book }
}

export const ODYSSEY_RELATIONSHIP_CLAIMS = [
  // -- kinship-household (the epic's family core; absent from the annotation data, authored here) -
  {
    id: 'orc-odysseus-parent-telemachus',
    corpusId: 'odyssey',
    from: who('Odysseus', '1'),
    to: who('Telemachus', '1'),
    kind: 'parent-of',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('Odyssey 1.113-1.135; 16.186-16.219 (father and son)')],
    note: 'Odysseus is the father of Telemachus, whose search for him frames the opening books (Odyssey 1); their reunion is at Odyssey 16.',
  },
  {
    id: 'orc-odysseus-partner-penelope',
    corpusId: 'odyssey',
    from: who('Odysseus', '23'),
    to: who('Penelope', '23'),
    kind: 'partner-of',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('Odyssey 23.205-23.240 (the recognition of husband and wife)')],
    note: 'Odysseus and Penelope are husband and wife, reunited in the recognition scene of Odyssey 23.',
  },

  // -- alliance-service: divine patronage and enmity, guest-friendship, loyal service -----------
  {
    id: 'orc-athena-ally-odysseus',
    corpusId: 'odyssey',
    from: who('Athena', '13'),
    to: who('Odysseus', '13'),
    kind: 'ally-of',
    confidence: 'literary',
    status: 'asserted',
    evidence: [cite('Odyssey 13.287-13.310 (Athena declares her aid to Odysseus)')],
    note: 'Athena is Odysseus’ divine patron throughout the poem, aiding his return (Odyssey 13); a literary/mythic relationship.',
  },
  {
    id: 'orc-poseidon-opposes-odysseus',
    corpusId: 'odyssey',
    from: who('Poseidon', '5'),
    to: who('Odysseus', '5'),
    kind: 'opposes',
    confidence: 'literary',
    status: 'asserted',
    evidence: [cite('Odyssey 1.68-1.75; 5.282-5.290 (Poseidon’s wrath over Polyphemus)')],
    note: 'Poseidon opposes Odysseus’ homecoming in wrath for the blinding of his son Polyphemus (Odyssey 1; 5); a literary/mythic relationship.',
  },
  {
    id: 'orc-eumaeus-serves-odysseus',
    corpusId: 'odyssey',
    from: who('Eumaeus', '14'),
    to: who('Odysseus', '14'),
    kind: 'serves',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('Odyssey 14.1-14.190 (the loyal swineherd receives the disguised Odysseus)')],
    note: 'Eumaeus, the loyal swineherd, serves Odysseus and shelters him on his return (Odyssey 14).',
  },
  {
    id: 'orc-circe-host-odysseus',
    corpusId: 'odyssey',
    from: who('Circe', '10'),
    to: who('Odysseus', '10'),
    kind: 'host-of',
    confidence: 'literary',
    status: 'asserted',
    evidence: [cite('Odyssey 10.466-10.475 (a year as Circe’s guest on Aeaea)')],
    note: 'Circe hosts Odysseus and his crew on Aeaea for a year (Odyssey 10); a mythic episode.',
  },
  {
    id: 'orc-nestor-host-telemachus',
    corpusId: 'odyssey',
    from: who('Nestor', '3'),
    to: who('Telemachus', '3'),
    kind: 'host-of',
    confidence: 'medium',
    status: 'asserted',
    evidence: [cite('Odyssey 3.31-3.485 (Telemachus received at Pylos)')],
    note: 'Nestor receives Telemachus as a guest at Pylos (Odyssey 3); an instance of xenia (guest-friendship).',
  },
  {
    id: 'orc-menelaus-host-telemachus',
    corpusId: 'odyssey',
    from: who('Menelaus', '4'),
    to: who('Telemachus', '4'),
    kind: 'host-of',
    confidence: 'medium',
    status: 'asserted',
    evidence: [cite('Odyssey 4.1-4.305 (Telemachus received at Sparta)')],
    note: 'Menelaus receives Telemachus at Sparta and tells of the returns from Troy (Odyssey 4); xenia again.',
  },

  // -- containment-membership + opposition: the suitors ----------------------------------------
  {
    id: 'orc-antinous-member-suitors',
    corpusId: 'odyssey',
    from: who('Antinous', '1'),
    to: { groupId: 'odyssey-suitors' },
    kind: 'member-of',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('Odyssey 1.383-1.398; 16.363-16.392 (Antinous, foremost of the suitors)')],
    note: 'Antinous is the most aggressive of Penelope’s suitors (Odyssey 1; 16).',
  },
  {
    id: 'orc-eurymachus-member-suitors',
    corpusId: 'odyssey',
    from: who('Eurymachus', '2'),
    to: { groupId: 'odyssey-suitors' },
    kind: 'member-of',
    confidence: 'high',
    status: 'asserted',
    evidence: [cite('Odyssey 2.177-2.207; 16.434-16.448 (Eurymachus among the suitors)')],
    note: 'Eurymachus is a leading suitor, second only to Antinous (Odyssey 2; 16).',
  },
]

// Curated groups this corpus needs that the annotation data does not name: a collective such as the
// suitors is never gazetteered as a single entity, so it is authored here with a citation and
// resolved/attached by the graph service just like the relationship claims above. Individual
// memberships are the member-of claims above; the group carries its own defining reference.
export const ODYSSEY_RELATIONSHIP_GROUPS = [
  {
    id: 'odyssey-suitors',
    corpusId: 'odyssey',
    corpusCategory: 'suitor-group',
    label: 'The suitors of Penelope',
    evidence: [cite('Odyssey 16.245-16.253 (the tally of the suitors from Dulichium, Same, Zacynthus, and Ithaca)')],
    note: 'The band of young nobles courting Penelope and consuming Odysseus’ household in his absence; catalogued at Odyssey 16.245-253.',
  },
]
