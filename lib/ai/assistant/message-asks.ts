/**
 * What a traveller's message asks for or tells the assistant, where the rules a
 * reply is held to depend on it.
 */



const DAY_WORDS = ["days", "nights", "weeks", "días", "noches", "semanas", "giorni", "notti", "settimane", "dias", "noites"];
/** Words as near to those that say something else: one day, a night, a note. */
const NOT_DAY_WORDS = ["day", "night", "week", "día", "dia", "noche", "noite", "semana", "giorno", "notte", "settimana", "notes", "noted"];

/** One letter wrong, missing, doubled or swapped with the next, the first one right: "giorrni", "dyas", "nigths". */
function oneSlip(word: string, right: string): boolean {
  if (word[0] !== right[0] || word === right || Math.abs(word.length - right.length) > 1) return false;
  let i = 0;
  while (i < word.length && word[i] === right[i]) i++;
  const rest = word.slice(i);
  const want = right.slice(i);
  return (
    rest.slice(1) === want.slice(1) ||
    rest.slice(1) === want ||
    rest === want.slice(1) ||
    (rest[0] === want[1] && rest[1] === want[0] && rest.slice(2) === want.slice(2))
  );
}

/** The message with a mistyped word for days after a number written right, so "12 giorrni" is the length it asks for. */
function dayWordsMended(text: string): string {
  return text.replace(/(\d{1,2}\s*)(\p{L}{3,10})(?!\p{L})/gu, (all, count: string, word: string) => {
    const lower = word.toLowerCase();
    const right = DAY_WORDS.includes(lower) || NOT_DAY_WORDS.includes(lower) ? undefined : DAY_WORDS.find((known) => oneSlip(lower, known));
    return right ? `${count}${right}` : all;
  });
}

// "Add 2 more days", "one more night", "add a week", "extend the trip", "un día
// más", "una semana más", "2 giorni in più", "mais um dia", "uma semana a mais",
// or a length in days or weeks. The wizard's date change asks with "set
// trip_length". A day or week of the trip is where a change goes, not more
// days: "add dinner on day 3", "l'ultimo giorno", "la última noche", "this week".
const L = "\\p{L}";
const THAT_DAY =
  "(?<!(?:first|last|next|same|second|third|final|each|every|that|this|prim[oa]|ultim[oa]|second[oa]|terz[oa]|stess[oa]|prossim[oa]|ogni|quel(?:l[oa])?|quest[oa]|primer[oa]?|últim[oa]|segund[oa]|tercer[oa]?|mism[oa]|pr[oó]xim[oa]|cada|es[ea]|est[ea]|primeir[oa]|terceir[oa]|mesm[oa]|ess[ea])\\s+)";
// A length with no word for days, after a word that changes one: "extend it to 12", "riduci a 12". A price, an hour, a
// date or a number of people isn't one.
const TO_COUNT = `(?![${L}])[^.?!\\n\\d]{0,16}?(?<![${L}])(?:to|a|para|até|hasta)\\s+\\d{1,2}(?![\\d.,:/-])(?!\\s*(?:[€$£%]|(?:am|pm|h|euros?|eur|dollars?|usd|people|persone|personas|pessoas|places?|stops?|lugar\\p{L}*|post[oi]|tappe|paradas|min\\p{L}*|km|hours?|or[ae]s?|(?:of|de|di)\\s+\\p{L}+)(?![${L}])))`;
const MORE_DAYS = new RegExp(
  [
    "trip_length",
    `(?<![${L}])(?:ext(?:e|ie|ié)nd\\p{L}*|lengthen\\p{L}*|al[aá]rg\\p{L}*|allung\\p{L}*|estend\\p{L}*|prolong\\p{L}*)${TO_COUNT}`,
    `(?<![${L}])(?:add|adding|extra|more|another|extend|extending|longer|lengthen|más|otro|otra|añad\\p{L}*|agreg\\p{L}*|extend\\p{L}*|alarg\\p{L}*|più|altr[oi]|aggiung\\p{L}*|allung\\p{L}*|estend\\p{L}*|mais|outr[oa]s?|adicion\\p{L}*|acrescent\\p{L}*|prolong\\p{L}*)(?![${L}])[^.?!\\n]{0,24}?(?<![${L}])${THAT_DAY}(?:day|days|night|nights|week|weeks|día|días|noche|noches|semana|semanas|giorno|giorni|notte|notti|settimana|settimane|dia|dias|noite|noites)(?![${L}])(?!\\s*\\d)`,
    `(?<![${L}])(?:giorn[oi]|nott[ei]|settiman[ae])\\s+in\\s+più`,
    // Counted, so "los días más tranquilos" asks for calmer days, not more.
    `(?<![${L}])(?:un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\\s+(?:d[ií]as?|noches?|semanas?)\\s+más(?![${L}])(?!\\s+o\\s+menos)`,
    `(?<![${L}])(?:dias?|noites?|semanas?)\\s+a\\s+mais(?![${L}])`,
    `(?<![${L}\\p{N}])\\d{1,2}\\s*(?:days|nights|weeks|días|noches|semanas|giorni|notti|settimane|dias|noites)(?![${L}])`,
  ].join("|"),
  "iu",
);

// A day trip fits inside the trip: "add a day trip", "excursión de un día".
const DAY_TRIP =
  /day[\s-]?trips?|excursi[oó]n(?:es)? de un d[ií]a|gite? di un giorno|excurs(?:ão|ões) de um dia|bate[\s-]?volta/giu;

/** Does the message ask for a day trip? */
export function asksForDayTrip(text: string): boolean {
  return new RegExp(DAY_TRIP.source, "iu").test(text);
}

// The plan regrouped: "cluster by areas", "group nearby places", "reorganize",
// "stop jumping around", "agrupa por zonas", "raggruppa", "reorganize por bairro".
const REGROUP =
  /(?<![\p{L}])(?:cluster\p{L}*|group\p{L}*|regroup\p{L}*|re-?organi[sz]\p{L}*|organi[sz]\p{L}*|re-?order\p{L}*|re-?arrang\p{L}*|optimi[sz]\p{L}*|jumping\s+around|back\s+and\s+forth|by\s+(?:area|neighbou?rhood|district|zone)s?|agrup\p{L}*|reorganiz\p{L}*|ordena\p{L}*|optimiz\p{L}*|por\s+(?:zonas?|[aá]reas?|barrios?|bairros?|regi[oõ]\p{L}*)|raggrupp\p{L}*|riorganizz\p{L}*|organizz\p{L}*|ottimizz\p{L}*|per\s+zon[ae]|otimiz\p{L}*)(?![\p{L}])/iu;

/** Does the message ask for the plan regrouped or put in a better order? */
export function asksToRegroup(text: string): boolean {
  return REGROUP.test(text);
}

// "every day", "each day", "all the days", "todos los días", "cada día",
// "tutti i giorni", "ogni giorno", "todos os dias", "todo dia".
const EVERY_DAY =
  /(?<![\p{L}])(?:every\s*day|each\s+day|all\s+(?:(?:the|my|our|of\s+the)\s+)?days|tod[oa]s\s+(?:los\s+|os\s+)?d[ií]as|tod[oa]\s+d[ií]a|cada\s+d[ií]a|tutti\s+i\s+giorni|ogni\s+giorno)(?![\p{L}])/iu;

/** Does the message ask for something on every day of the trip? */
export function asksForEveryDay(text: string): boolean {
  return EVERY_DAY.test(text);
}

// Some of the days, or all but some: "day 3", "only the first day", "tranne l'ultimo", "menos o primeiro".
const SOME_DAYS =
  /(?<![\p{L}])(?:(?:day|giorno|d[ií]a)\s+\d{1,2}|first|last|only|except|but\s+not|prim[oa]|ultim[oa]|solo|soltanto|tranne|eccetto|primer[oa]?|[uú]ltim[oa]|s[oó]lo|solamente|excepto|salvo|menos|primeir[oa]|s[oó]|somente|apenas|exceto)(?![\p{L}])/iu;

/** Does the message single out days, by number or as the first, the last or an exception? */
export function namesSomeDays(text: string): boolean {
  return SOME_DAYS.test(text);
}

// A day by its number: "day 6", "giorno 6", "día 6", "dia 6".
const DAY_NUMBER = /(?<![\p{L}])(?:day|giorno|día|dia)\s+(\d{1,2})(?![\p{N}])/giu;

/**
 * Does the conversation ask for a longer trip? A day named by its number is
 * one of the trip's, unless the trip doesn't have it yet: "add day 6" to a
 * trip of `tripDays` 5.
 */
export function asksForMoreDays(text: string, tripDays?: number): boolean {
  const asked = dayWordsMended(text).replace(DAY_TRIP, " ");
  if (MORE_DAYS.test(asked)) return true;
  return tripDays !== undefined && [...asked.matchAll(DAY_NUMBER)].some((m) => Number(m[1]) > tripDays);
}

// A shorter trip: "shorten it", "remove the last day", "one day less", "we leave a
// day earlier", "end it on the 5th", "make it 8 days", "un día menos", "togli un
// giorno", "tira um dia", "take day 3 out", "cancel day 2", "saca el día 4", "leva
// il giorno 3", or a day they don't need: "we don't need day 4", "não precisamos do
// dia 3". A count they argue about ("count, it's 8") asks for nothing. A week too:
// "cut a week", "una semana menos", "togli una settimana", "uma semana a menos",
// but "the week before Christmas" is a date.
const DAY_WORD = "(?:day|days|night|nights|día|días|noche|noches|giorno|giorni|notte|notti|dia|dias|noite|noites)";
const WEEK_WORD = "(?:week|weeks|semana|semanas|settimana|settimane)";
const FEWER_DAYS = new RegExp(
  [
    "trip_length",
    `(?<![${L}])(?:cut|red[uú]c\\p{L}*|riduc\\p{L}*|reduz\\p{L}*)${TO_COUNT}`,
    `(?<![${L}])(?:shorten\\p{L}*|shorter|acort\\p{L}*|accorci\\p{L}*|encurt\\p{L}*|end|ends|ending|finish\\p{L}*|termin\\p{L}*|acab\\p{L}*|fini\\p{L}*)(?![${L}])`,
    `(?<![${L}])(?:cut|cutting|remove|removing|drop|dropping|delete|lose|fewer|less|reduce\\p{L}*|skip|quit\\p{L}*|elimin\\p{L}*|borr\\p{L}*|menos|reduc\\p{L}*|togli\\p{L}*|rimuov\\p{L}*|cancel\\p{L}*|meno|riduc\\p{L}*|riduci|tir[ae]\\p{L}*|remov\\p{L}*|exclu\\p{L}*|reduz\\p{L}*|tak(?:e|ing)\\s+(?:out|away)|get(?:ting)?\\s+rid\\s+of|scrap(?:s|ped|ping)?|ditch(?:es|ed|ing)?|saca(?:r|d|mos)?|saque(?:mos|n)?|cort(?:a|ar|ad|e|en|emos|amos)|lev(?:a|ate|are|iamo)|tagli(?:a|amo|are|ate))(?![${L}])[^.?!\\n]{0,24}?(?<![${L}])(?:${DAY_WORD}|${WEEK_WORD})(?![${L}])`,
    `(?<![${L}])tak(?:e|ing)\\s+(?:[\\p{L}\\p{N}]+\\s+){0,2}${DAY_WORD}(?:\\s+\\d{1,2})?\\s+(?:out|away)(?![${L}])`,
    `(?<![${L}])(?:do(?:n['’]?t|\\s+not)\\s+(?:really\\s+)?need|no\\s+need\\s+(?:for|of)|no\\s+necesit\\p{L}*|no\\s+(?:nos\\s+)?hace\\s+falta|non\\s+(?:ci\\s+|mi\\s+)?serv\\p{L}*|non\\s+(?:ci\\s+)?(?:abbiamo|ho)\\s+bisogno|n[ãa]o\\s+precis\\p{L}*)\\s+(?:(?!(?:on|in|at|for|during|no|na)\\s)[\\p{L}\\p{N}'’]+\\s+){0,3}(?:${DAY_WORD}|${WEEK_WORD})(?![${L}])`,
    `(?<![${L}])${DAY_WORD}\\s+(?:less|fewer|earlier|sooner|before|menos|antes|in\\s+meno|prima|a\\s+menos)(?![${L}])`,
    `(?<![${L}])${WEEK_WORD}\\s+(?:less|fewer|earlier|sooner|menos|in\\s+meno|a\\s+menos)(?![${L}])`,
    `(?<![${L}\\p{N}])\\d{1,2}(?:\\s*|-)(?:${DAY_WORD}|${WEEK_WORD})(?![${L}])`,
    // "I'm only there for a day", "solo un giorno", "só dois dias".
    `(?<![${L}])(?:only|just|s[oó]lo|solamente|soltanto|s[oó]|somente|apenas)\\s+(?:[\\p{L}'’]+\\s+){0,3}?(?:an?|one|two|three|four|five|un[oa]?|dos|tres|cuatro|cinco|due|tre|quattro|cinque|uma?|dois|duas|três|quatro)\\s+${DAY_WORD}(?![${L}])`,
  ].join("|"),
  "iu",
);

/** Does the message ask for a shorter trip? Saying how long it is doesn't. */
export function asksForFewerDays(text: string): boolean {
  return FEWER_DAYS.test(dayWordsMended(text).replace(DAY_TRIP, " "));
}

// How long the trip is, in question: "isn't it 8 days?", "count", "how many
// nights", "cuántos días", "quanti giorni", "quantos dias".
const COUNT_TALK = new RegExp(
  [
    `(?<![${L}])(?:count|counting|counted|cuenta|cuentas|contar|contando|conta|conti|contare|conte|contei)(?![${L}])`,
    `(?<![${L}])(?:how\\s+many|cu[aá]nt[oa]s|quant[ie]|quant[oa]s)\\s+${DAY_WORD}(?![${L}])`,
    `(?<![${L}\\p{N}])\\d{1,2}(?:\\s*|-)${DAY_WORD}(?![${L}])`,
  ].join("|"),
  "iu",
);

/** Does the message ask or argue how many days the trip has? */
export function talksAboutDayCount(message: string): boolean {
  return COUNT_TALK.test(message);
}

// A day with nothing planned: "leave day 2 free", "deixe o dia 2 livre".
const FREE_DAY =
  /(?<![\p{L}])(?:free|empty|clear|blank|day\s+off|nothing\s+planned|libres?|vac[ií][oa]s?|en\s+blanco|liber[oiae]|vuot[oiae]|in\s+bianco|livres?|vazi[oa]s?|em\s+branco|folga)(?![\p{L}])/iu;

// Every day emptied, to fill in themselves: "delete everything", "start from
// scratch", "borra todo", "cancella tutto", "apaga tudo".
const CLEAR_ALL =
  /(?<![\p{L}])(?:(?:delete|remove|clear|erase|wipe|scrap|empty)\s+(?:out\s+)?(?:all|everything)|(?:borr|elimin|quit|vac[ií])\p{L}*\s+tod[oa]s?|(?:cancell|elimin|togli|rimuov|svuot)\p{L}*\s+tutt[oie]|(?:apag|exclu|remov|tir|limp)\p{L}*\s+(?:tudo|tod[oa]s)|from\s+scratch|(?:desde|de)\s+cero|da\s+(?:zero|capo)|do\s+zero)(?![\p{L}])/iu;

// One day's activities taken out, all of them: "remove the activities of day 5", "retirar as actividades do dia 5".
// Only the bare plural: "the evening activities", "the other activities" and "two of the activities" keep the rest.
const DAY_OF = `(?:[${L}\\d]+\\s+)?`;
const CLEAR_DAY = new RegExp(
  `(?<![${L}])(?:${[
    `(?:remov[ewr]?|delete|clear|erase|cancel|drop|take)\\s+(?:out\\s+|off\\s+|away\\s+)?(?:all\\s+(?:of\\s+)?)?(?:the\\s+|my\\s+|our\\s+)?(?:activities|stops|plans)\\s+(?:of|from|on|for|in)\\s+(?:the\\s+)?${DAY_OF}days?`,
    `(?:quit|elimin|borr|retir|sac|cancel)\\p{L}*\\s+(?:todas\\s+)?(?:las|mis)\\s+(?:actividades|paradas|visitas)\\s+(?:del?|de\\s+los|en\\s+el|para\\s+el)\\s+${DAY_OF}d[ií]as?`,
    `(?:togli|toglie|rimuov|elimin|cancell|lev)\\p{L}*\\s+(?:tutte\\s+)?le\\s+(?:attivit[àa]['’]?|tappe|visite)\\s+(?:del|dei|dal|dai|nel|per\\s+il)\\s+${DAY_OF}giorn[oi]`,
    `(?:retir|remov|apag|exclu|tir|elimin|limp|cancel)\\p{L}*\\s+(?:todas\\s+)?as\\s+(?:minhas\\s+)?(?:ac?tividades|paradas|visitas)\\s+(?:dos?|nos?|para\\s+o)\\s+${DAY_OF}dias?`,
  ].join("|")})(?![${L}])`,
  "iu",
);

/** Does the message ask for a day, or every day, with nothing planned? */
export function asksForFreeDay(message: string): boolean {
  return FREE_DAY.test(message) || CLEAR_ALL.test(message) || CLEAR_DAY.test(message);
}

// Telling, not asking, where they stay: "our hotel is Hotel Arts", "we're
// staying at…", "nuestro hotel es…", "il nostro hotel è…", "vamos ficar no…".
const STAYING_AT =
  /(?:\b(?:our|my)\s+(?:hotel|airbnb|accommodation|hostel|stay)\s+(?:is|will be)\b|\b(?:we(?:'re| are)|i(?:'m| am))\s+staying\s+(?:at|in)\b|\bwe\s+booked\s+(?:a\s+|an\s+|the\s+)?(?:hotel|airbnb|room|apartment)\b|nuestro\s+(?:hotel|alojamiento)\s+es|nos\s+(?:alojamos|quedamos)\s+en|il\s+nostro\s+(?:hotel|albergo|alloggio)\s+è|alloggiamo\s+(?:a|al|in|presso)|o\s+nosso\s+(?:hotel|alojamento)\s+é|vamos\s+ficar\s+(?:no|na|em))/iu;
export const CHECK_IN = /check[\s-]?in|registro|registrazione|registrar/iu;
// "Our hotel is near the station": an area, not a place to check in at.
const NEAR = /^\s*(?:near|close|next|around|by|cerca|junto|al\s+lado|vicino|accanto|perto|ao\s+lado)\b/iu;

/** Does the message tell (not ask) the place they stay at? */
export function tellsWhereTheyStay(message: string): boolean {
  const m = STAYING_AT.exec(message);
  return !!m && !message.includes("?") && !NEAR.test(message.slice(m.index + m[0].length));
}
// A clock time: "23:00", "21h30", "3pm", "2 p.m.", "las 23 horas", "alle 14", "às 9h".
export const TELLS_TIME = /(?<![\p{L}\p{N}])(?:\d{1,2}[:.h]\d{2}|\d{1,2}\s*[ap]\.?m\.?(?![\p{L}])|(?:las|alle|às|as)\s+\d{1,2}(?![\p{N}]))/iu;

// Asking for something to be added: "add", "include", "agrega", "aggiungi",
// and the polite forms many travellers write: "adicione", "coloque", "añada".
const ADD_ASK =
  /(?<![\p{L}])(?:add|adding|include|put|insert|fit|squeeze|agrega|agregar|agregue|añade|añadir|añada|incluye|incluir|incluya|pon|ponga|poner|inserte|aggiungi|aggiungere|aggiunga|inserisci|inserisca|includi|includa|metti|metta|mettere|adiciona|adicionar|adicione|acrescenta|acrescentar|acrescente|inclui|inclua|coloca|coloque|colocar|ponha|insira|encaixe)(?![\p{L}])/iu;

/** Does the traveller's message ask for something to be added? */
export function asksToAdd(message: string): boolean {
  return ADD_ASK.test(message);
}

/**
 * Remove in a pattern's list of words, also with its last key slipped or left out ("removw", "removr", "remov").
 * Not "removed" or "removal": what has already gone isn't asked to go.
 */
export const REMOVE = "remov[ewr]?";

// Everything already planned stays: "não remova nada", "somente adicione",
// "don't remove anything", "just add", "sin quitar nada", "non togliere niente".
const KEEP_ALL = new RegExp(
  [
    "(?:don['’]?t|do\\s+not|never|without)\\s+(?:" + REMOVE + "|removing|take\\s+out|taking\\s+out|delete|deleting|drop|dropping|replace|replacing|change|changing|touch|touching)\\s+(?:anything|any\\s+of)",
    "(?:only|just)\\s+add",
    "keep\\s+(?:everything|all\\s+(?:of\\s+)?(?:the|what|my))",
    "(?:não|nao|nunca|sem)\\s+(?:\\p{L}+\\s+){0,3}?(?:remova|remover|tire|tirar|retire|retirar|exclua|excluir|substitua|substituir|apague|apagar|mexa|mexer)\\s+(?:nada|em\\s+nada|nenhum)",
    "(?:somente|apenas|só)\\s+(?:adicione|adicionar|acrescente|acrescentar|inclua|incluir|coloque|colocar)",
    "(?:no|nunca|sin)\\s+(?:\\p{L}+\\s+){0,3}?(?:quites|quitar|elimines|eliminar|borres|borrar|sustituyas|sustituir|cambies|cambiar|toques|tocar)\\s+nada",
    "solo\\s+(?:añade|añada|añadir|agrega|agregue|agregar|incluye|incluya|incluir)",
    "(?:non|mai|senza)\\s+(?:\\p{L}+\\s+){0,3}?(?:togliere|togli|rimuovere|rimuovi|eliminare|elimina|cancellare|cancella|sostituire|sostituisci|cambiare|cambia|toccare|tocca)\\s+(?:niente|nulla)",
    "solo\\s+(?:aggiungi|aggiunga|aggiungere|inserisci|inserisca|inserire)",
  ]
    .map((p) => `(?<![\\p{L}])${p}(?![\\p{L}])`)
    .join("|"),
  "iu",
);

/** Do they want every activity already planned kept, whatever is added? */
export function keepsEverything(text: string): boolean {
  return KEEP_ALL.test(text);
}

// A list of places: "izakaya tanuki, o senhor restaurante, …, bar do alemao e
// lett's road". Three or more short items between commas, the last two joined
// by "and" in the traveller's language; a leading article is dropped.
const LIST_ITEM = /^[\p{L}\p{N}'’&.\- ]{2,60}$/u;
const LIST_AND = /\s+(?:e|and|y|ed|&)\s+/iu;
const LIST_ARTICLE = /^(?:o|a|os|as|the|el|la|los|las|il|lo|gli|le)\s+/iu;
// "Add these: …" or "Add Bar Basso, …": the ask before the first place.
const LIST_LEAD = new RegExp(`^${ADD_ASK.source}(?:\\s+(?:these|estes|estas|estos|questi|queste|also|too|também|también|anche))?\\s+`, "iu");

/** The places a message lists, or [] when it lists none. */
export function listedPlaces(text: string): string[] {
  for (const sentence of text.split(/[.!?;:\n]+/)) {
    const parts = sentence.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    const last = parts.pop() as string;
    parts[0] = parts[0].replace(LIST_LEAD, "");
    const items = [...parts, ...last.split(LIST_AND)].map((p) => p.trim().replace(LIST_ARTICLE, "")).filter(Boolean);
    if (items.length >= 3 && items.every((p) => LIST_ITEM.test(p) && p.split(/\s+/).length <= 6)) return items;
  }
  return [];
}

// Taking back the last change, in words: "undo", "switch it back", "put it back the way it was", "revert", "go back to
// the previous version", "deshacer", "déjalo como estaba", "annulla l'ultima modifica", "rimettilo com'era",
// "desfazer", "volta como estava". Never a word that also asks for something else ("annulla il giorno 5" drops a
// day), and only in a short message: a longer one asks for more than taking a change back.
const UNDO = new RegExp(
  [
    String.raw`undo`,
    String.raw`(?:switch|change|put|set|turn|bring)\s+(?:it|this|that|them|everything)\s+back(?!\s+(?:on|to|in|at)(?![\p{L}]))`,
    String.raw`revert\p{L}*`,
    String.raw`go\s+back\s+to\s+(?:the\s+)?(?:previous|earlier|old|original|last)\s+(?:version|plan|one)`,
    String.raw`desha(?:cer|z|ga|gas|gan)`,
    String.raw`d[eé]jalo\s+como\s+(?:estaba|antes)`,
    String.raw`vuelve\s+a\s+como\s+estaba`,
    String.raw`annulla\s+(?:l['’]\s*ultima|la|questa)\s+modific\p{L}*`,
    String.raw`(?:rimetti\p{L}*|torna)\s+com['’]era`,
    String.raw`desfa(?:zer|z|ça|ca|çam)`,
    String.raw`volta(?:r)?\s+como\s+(?:estava|era)`,
  ]
    .map((words) => String.raw`(?<![\p{L}])` + words + String.raw`(?![\p{L}])`)
    .join("|"),
  "iu"
);
/** On its own, a word that elsewhere asks for more: "annulla". */
const UNDO_ALONE = /^\s*annulla\s*[.!]*\s*$/iu;
const UNDO_MAX = 80;

/** Does a short message ask for the last change to be taken back? */
export function asksToUndo(text: string): boolean {
  const message = text.trim();
  return message.length > 0 && message.length <= UNDO_MAX && (UNDO.test(message) || UNDO_ALONE.test(message));
}

// A clock time as a text writes one: "19:00", "15.00", "9h30", "5 pm".
const CLOCK_IN_TEXT = /(?<![\p{L}\p{N}])(?:(\d{1,2})[:.h](\d{2})(?![\p{N}])|(\d{1,2})\s*([ap])\.?m\.?(?![\p{L}]))/giu;

/** The clock times a text gives, as HH:MM. */
export function clockTimesIn(text: string): string[] {
  return [...text.matchAll(CLOCK_IN_TEXT)].map((m) => {
    const hours = m[1] !== undefined ? Number(m[1]) : (Number(m[3]) % 12) + (m[4]?.toLowerCase() === "p" ? 12 : 0);
    return `${String(hours).padStart(2, "0")}:${m[2] ?? "00"}`;
  });
}
