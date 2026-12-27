// Match whole words in short editorial fields. Full article bodies often
// mention unrelated stories in navigation or recommended reading.
function words(...patterns: string[]) {
  return new RegExp('\\b(?:' + patterns.join('|') + ')\\b');
}

const excluded = {
  crime: words(
    'crimes?|criminals?|burglars?|manslaughter|convicted|sentenced|gun violence|massacres?',
    'police raids?|drug busts?|bail hearings?|homicides?|murders?|murdered|killings?',
    'shootings?|gunmen|gunman|gunfire|stabbings?|assaults?|robber(?:y|ies)|burglary|theft',
    'kidnappings?|kidnapped|rape|trafficking|cartels?|gangs?|arrests?|arrested|fraud|scams?',
    'indicted|indictments?|money laundering|homicidios?|assassinatos?|assassinado[as]?|assaltos?',
    'roubos?|furtos?|sequestros?|estupros?|tiroteios?|trafico|quadrilhas?|preso[as]?|prisao',
    'feminicidios?|sexual abuse|shoplifting|extortion|vandalism|gunshots?|jailbreak|embezzlement',
    'mass shooting|latrocinio|chacinas?|criminos[oa]s?|violencia domestica',
  ),
  sports: words(
    'sports?|sporting events?|champions? league|super liga|premiership|la liga|serie a',
    'championships?|tournaments?|olympians?|marathons?|athlet(?:es?|ics)|football|soccer',
    'basketball|baseball|hockey|tennis|cricket|rugby|golf|boxing|mma|ufc|nba|nfl|nhl|mlb|fifa',
    'uefa|premier league|world cup|super bowl|olympics?|paralympics?|playoffs?|touchdowns?',
    'quarterbacks?|grand prix|formula (?:1|one)|esportes?|esportiv[oa]s?|futebol|basquete|volei',
    'tenis|atletas?|campeonatos?|brasileirao|libertadores|copa do mundo|olimpiadas?|futbol',
    'wimbledon|f1|nascar|bundesliga|ligue 1|esports?|campeao|copa do brasil|hat trick',
    'penalty shootout',
  ),
  accidents: words(
    'accidents?|collisions?|drownings?|drowned|building collapse|bridge collapse|midair',
    'emergency landing|road deaths?|air disasters?|pileups?|derailments?|shipwrecks?',
    'capsiz(?:ed|ing)|hit and run|traffic fatalities|acidentes?|colisoes|colisao|atropelamentos?',
    'descarrilamentos?|naufragios?|capotamentos?|queda de (?:aviao|helicoptero)',
    '(?:car|road|traffic|truck|bus|train|plane|air|aircraft|jet|helicopter|fatal|deadly|motorcycle|highway|vehicle|aviation|boat) (?:crash(?:es|ed)?|wrecks?)',
    'crash landing|bus overturns|airliner crashes',
    'engavetamentos?|desastres aereos?|batida de carro',
  ),
};

export function excludedCategory(text: string) {
  const normalized = text.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ');
  for (const category of Object.keys(excluded) as Array<keyof typeof excluded>) {
    if (excluded[category].test(normalized)) return category;
  }
  return null;
}
