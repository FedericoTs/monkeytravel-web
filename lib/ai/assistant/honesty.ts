/**
 * Keeps the trip assistant from telling someone it changed their itinerary
 * when nothing changed.
 *
 * WHY
 * Replies like "Your Day 5 itinerary has been updated to include…" or "I've
 * added the train journey to your Day 1 itinerary", with no change prepared or
 * saved, tell someone their plan changed when it didn't; they find out on the
 * page, and stop trusting the trip.
 *
 * The prompt already forbids this (buildSystemPrompt: never state or imply a
 * change unless a NOTE says it was saved), and the model broke the rule anyway.
 * So the server checks the words: when nothing was saved and the reply claims
 * otherwise, it is replaced with one that says what is true.
 *
 * The check is deliberately narrow (a change verb in a completed or certain
 * form) so "I can add a boat tour", "would be updated" and "it hasn't been
 * added" all pass. A miss leaves the old behaviour; a false hit swaps a reply
 * for an honest one, which costs little.
 */

import { resolveAiLanguage, type SupportedLanguage } from "@/lib/ai/language";
import { addIsoDays } from "@/lib/dates/iso-date";
import { note } from "./notes";
import { SHORTEST_STOP_MINUTES } from "./edit-validation";
import { applyButtonLabel } from "./apply-button";
import type { HoursChange } from "./hours-edits";
import { REMOVE } from "./message-asks";
import type { StructuredAssistantResponse } from "@/types";

const L = "\\p{L}";
/** Word boundaries that also hold around accented letters (JS \b is ASCII-only). */
const start = `(?<![${L}'’])`;
const end = `(?![${L}])`;
const words = (list: string) => `(?:${list})`;

// Restructuring verbs (condensed, rearranged…) since the wizard assistant can
// reshape whole trips: "I've condensed your Rome trip into 3 days".
// Not "reviewed"/"revisado"/"rivisto"/"revisei": those also mean "checked".
const EN_VERBS = words(
  "added|updated|removed|replaced|moved|changed|saved|scheduled|rescheduled|included|swapped|deleted|dedicated|adjusted|extended|shortened|reordered|put|set|condensed|combined|merged|reworked|rearranged|reorganized|reorganised|restructured|revised|trimmed|incorporated|integrated|reverted|shifted|cleared|freed"
);

// A promise is a claim too: "I'll update your accommodation to…" went out
// with no action behind it, and the traveller waited for a change that never
// came. So did "I'll create a new romantic Austin itinerary…". Verbs that also
// open an offer ("I'll put together", "I'll include a few tips") stay out.
const EN_PROMISE_VERBS = words(
  "update|add|adjust|change|move|remove|replace|schedule|reschedule|extend|shorten|swap|delete|rework|restructure|reorganize|reorganise|rearrange|incorporate|modify|shift|reconfigure|integrate|insert|reorder|create|build|generate|redo|rebuild|recreate|remake"
);
const ES_INFINITIVES = words(
  "actualizar|añadir|agregar|ajustar|cambiar|mover|eliminar|quitar|reemplazar|sustituir|programar|incorporar|modificar|acortar|extender|crear|generar"
);
const IT_INFINITIVES = words(
  "aggiornare|aggiungere|modificare|spostare|rimuovere|togliere|sostituire|programmare|inserire|cambiare|ridurre|estendere|prolungare|scambiare|creare|generare|rifare"
);
const IT_FUTURES = words(
  "aggiornerò|aggiungerò|modificherò|sposterò|rimuoverò|toglierò|sostituirò|programmerò|inserirò|cambierò|ridurrò|estenderò|prolungherò|scambierò|creerò|genererò|rifarò"
);
const PT_INFINITIVES = words(
  "atualizar|adicionar|acrescentar|ajustar|mudar|alterar|mover|remover|retirar|substituir|agendar|incluir|modificar|encurtar|prolongar|trocar|criar|gerar|refazer"
);
const PT_FUTURES = words(
  "atualizarei|adicionarei|acrescentarei|ajustarei|mudarei|alterarei|moverei|removerei|retirarei|substituirei|agendarei|incluirei|modificarei|encurtarei|prolongarei|trocarei|criarei|gerarei|refarei"
);

// A trip said to be finished or fitted to them: "I've finalized your Rome trip with the best picks" came with nothing
// changed. Only with the trip as what was done, since "I've tailored these picks to you" answers a question, and
// never across a link word, so "the suggestions for your trip" stays an answer too.
const LINK_WORD = "(?:to|for|with|of|in|on|at|around|across|into|from|about|and|by|a|al|ao|de|del|do|da|dos|das|para|con|com|en|em|no|na|por|y|e|di|della|dello|per|su|tra|fra)";
const BETWEEN = (n: number) => `(?:(?!${LINK_WORD}\\s)[${L}\\d'’-]+\\s+){0,${n}}?`;
const EN_FITTED = words(
  "finali[sz]ed|tailored|optimi[sz]ed|perfected|polished|refined|personali[sz]ed|customi[sz]ed|fine-tuned|tweaked|curated|crafted|streamlined|improved|enhanced|upgraded|adapted"
);
const EN_THE_TRIP = `(?:(?:your|the|this|that)\\s+${BETWEEN(4)}(?:trip|itinerary|plan|schedule|route|days?(?:\\s+\\d+)?|vacation|holiday|getaway)|days?\\s+\\d+)`;
const ES_FITTED = words("finalizado|personalizado|optimizado|perfeccionado|pulido|refinado|adaptado|mejorado|afinado");
const ES_FITTED_PAST = words("finalicé|personalicé|optimicé|perfeccioné|pulí|refiné|adapté|mejoré|afiné");
const ES_THE_TRIP = `(?:tu|tus|su|sus|el|la|los|las|este|esta|estos|estas|vuestro|vuestra)\\s+${BETWEEN(2)}(?:viaje|itinerario|plan|recorrido|ruta|días?(?:\\s+\\d+)?|escapada|vacaciones|programa)`;
const IT_FITTED = words("finalizzato|personalizzato|ottimizzato|perfezionato|rifinito|adattato|migliorato|definito");
const IT_THE_TRIP = `(?:(?:il|lo|la|i|gli|le|questo|questa|questi|queste)\\s+|l['’])(?:(?:tuo|tua|tuoi|tue|vostro|vostra|vostri|vostre)\\s+)?${BETWEEN(2)}(?:viaggio|itinerario|piano|programma|percorso|giorn[oi](?:\\s+\\d+)?|vacanza|soggiorno)`;
const PT_FITTED = words("finalizei|personalizei|otimizei|aperfeiçoei|refinei|adaptei|melhorei");
const PT_THE = "(?:o|a|os|as|este|esta|esse|essa|estes|estas|esses|essas)";
const PT_THE_TRIP = `(?:(?:${PT_THE}\\s+)?(?:seu|sua|seus|suas|teu|tua)\\s+|${PT_THE}\\s+)${BETWEEN(2)}(?:viagem|roteiro|plano|itinerário|programa|percurso|dias?(?:\\s+\\d+)?|férias|estadia)`;

// Where a sentence can start, for a claim that opens with its verb.
const SENTENCE_START = `(?:^|[.!?:]\\s+|\\n\\s*)`;

// Days said to be left empty: "Day 1", "Days 5 and 6", "the last two days", "both days". In Spanish, Italian and
// Portuguese "free" comes after the days or before them, and only counting words come before the days, since
// "los días libres" is also just what the free days are called.
const EN_DAYS = `(?:days?\\s+\\d+(?:\\s*(?:,|and|&|-|–|to)\\s*(?:day\\s+)?\\d+)*|(?:the|those|these|both|your)\\s+(?:[${L}\\d]+\\s+){0,2}?days?|that\\s+day)`;
const ES_DAYS = `(?:(?:el|los|esos|estos|ambos|tus|vuestros)\\s+)?(?:(?:dos|tres|cuatro|cinco|\\d+|[uú]ltim[oa]s?|primer[oa]?s?|siguientes|restantes)\\s+){0,2}d[ií]as?(?:\\s+\\d+(?:\\s*(?:,|y|-|–)\\s*\\d+)*)?`;
const IT_DAYS = `(?:(?:il|i|gli|quei|questi|entrambi\\s+i)\\s+|l['’])?(?:(?:due|tre|quattro|cinque|\\d+|ultim[oiae]|prim[oiae]|successiv[oiae]|restanti)\\s+){0,2}giorn[oi](?:\\s+\\d+(?:\\s*(?:,|e|-|–)\\s*\\d+)*)?`;
const PT_DAYS = `(?:(?:o|os|esses|estes|ambos\\s+os|seus|teus)\\s+)?(?:(?:dois|duas|tr[eê]s|quatro|cinco|\\d+|[uú]ltim[oa]s?|primeir[oa]s?|seguintes|restantes)\\s+){0,2}dias?(?:\\s+\\d+(?:\\s*(?:,|e|-|–)\\s*\\d+)*)?`;
const ES_EMPTY = "(?:libres?|vac[ií][oa]s?|en\\s+blanco)";
const IT_EMPTY = "(?:liber[oiae]|vuot[oiae]|in\\s+bianco)";
const PT_EMPTY = "(?:livres?|vazi[oa]s?|em\\s+branco)";

// "Put" also sets ideas out for them ("coloquei algumas ideias abaixo"), which changes nothing: not a claim.
const NOT_IDEAS = `(?!\\s+(?:[${L}\\d]+\\s+){0,3}?(?:ide[ei]as?|ideas?|idee|sugest[õo]es|sugerencias|suggerimenti|opç[õo]es|opciones|opzioni|lista|dicas|consejos|consigli)${end})`;

// A look at the plan, then what was done to it, in one breath.
const THEN = "\\s+(?:[^.!?\\n]{0,60}?\\s)?";
const LOOKED = {
  en: words("reviewed|checked|looked\\s+(?:at|over|through)|gone\\s+(?:over|through)|went\\s+(?:over|through)|analy[sz]ed|assessed"),
  es: words("(?:he|hemos)\\s+(?:revisado|repasado|analizado|comprobado)|revisé|repasé|analicé"),
  it: words("(?:ho|abbiamo)\\s+(?:rivisto|controllato|analizzato|esaminato|verificato)"),
  pt: words("revisei|revi|analisei|verifiquei|conferi"),
};
const CHANGED = {
  es: words("ajustado|condensado|reducido|acortado|reorganizado|combinado|simplificado|cambiado|movido|quitado|añadido|agregado|actualizado"),
  it: words("(?:ho\\s+)?(?:condensato|ridotto|accorciato|riorganizzato|unito|semplificato|cambiato|modificato|spostato|tolto|aggiunto|aggiornato|adattato|sistemato)"),
  pt: words("condensei|reduzi|encurtei|reorganizei|combinei|simplifiquei|mudei|movi|retirei|adicionei|atualizei|ajustei"),
};

const CLAIM_PATTERNS: RegExp[] = [
  // With no subject, as a terser model writes: "Added a gelato stop to Day 2".
  new RegExp(`${SENTENCE_START}${words("added|updated|removed|replaced|moved|changed|swapped|deleted|rescheduled|shifted")}\\s+(?:an?|the|your(?!\\s+mind)|some|one|two|three|\\d+)${end}`, "iu"),
  new RegExp(`${SENTENCE_START}${words("añadid[oa]s?|agregad[oa]s?|actualizad[oa]s?|eliminad[oa]s?|quitad[oa]s?|reemplazad[oa]s?|sustituid[oa]s?|cambiad[oa]s?|movid[oa]s?")}\\s+(?:una?|el|la|los|las|tus?|\\d+)${end}`, "iu"),
  new RegExp(`${SENTENCE_START}${words("aggiunt[oaie]|aggiornat[oaie]|rimoss[oaie]|eliminat[oaie]|tolt[oaie]|sostituit[oaie]|spostat[oaie]|cambiat[oaie]")}\\s+(?:(?:un[oa]?|il|lo|la|i|gli|le|\\d+)${end}|(?:l|un)['’])`, "iu"),
  new RegExp(`${SENTENCE_START}${words("adicionad[oa]s?|acrescentad[oa]s?|atualizad[oa]s?|removid[oa]s?|retirad[oa]s?|substituíd[oa]s?|trocad[oa]s?|mudad[oa]s?|movid[oa]s?")}\\s+(?:uma?|o|a|os|as|seus?|suas?|\\d+)${end}`, "iu"),
  // English
  new RegExp(`${start}(?:has|have)\\s+been\\s+(?:now\\s+|also\\s+|successfully\\s+)?${EN_VERBS}${end}`, "iu"),
  new RegExp(`${start}(?:i|we)(?:['’]ve|\\s+have)\\s+(?:now\\s+|also\\s+|just\\s+|already\\s+|successfully\\s+)?${EN_VERBS}${end}`, "iu"),
  new RegExp(`${start}(?:i|we)\\s+(?:just\\s+|also\\s+|now\\s+)?(?:added|updated|removed|replaced|moved|changed|swapped|deleted|scheduled|rescheduled|put|set(?!\\s+out)|adjusted|condensed|combined|merged|reworked|rearranged|reorganized|reorganised|restructured|trimmed)${end}`, "iu"),
  // "I've reviewed your plan and condensed the days": the change comes after a look at it.
  new RegExp(`${start}(?:i|we)(?:['’]ve|\\s+have)?\\s+(?:now\\s+|just\\s+)?${LOOKED.en}${THEN}and\\s+(?:also\\s+|then\\s+)?${EN_VERBS}${end}`, "iu"),
  new RegExp(`${start}(?<!no\\s)${LOOKED.es}${THEN}y\\s+(?:también\\s+)?${CHANGED.es}${end}`, "iu"),
  new RegExp(`${start}(?<!non\\s)${LOOKED.it}${THEN}e\\s+(?:anche\\s+)?${CHANGED.it}${end}`, "iu"),
  new RegExp(`${start}(?<!não\\s)${LOOKED.pt}${THEN}e\\s+(?:também\\s+)?${CHANGED.pt}${end}`, "iu"),
  new RegExp(`${start}(?:is|are|it['’]s|that['’]s)\\s+now\\s+(?:dedicated|scheduled|included|set|booked|planned|structured|organized|organised|arranged|aligned|adjusted|updated|optimized|optimised|reorganized|reorganised|rearranged|part\\s+of|on\\s+day|in\\s+your)${end}`, "iu"),
  new RegExp(`${start}(?:now|will\\s+now)\\s+(?:includes?|features?|contains?|reflects?)${end}`, "iu"),
  // "This update integrates Akihabara…", "Day 3, now with a sunset cruise".
  new RegExp(`${start}(?:this|the)\\s+(?:update|change|revision|new\\s+version|updated\\s+plan|revised\\s+plan)\\s+(?:now\\s+)?(?:integrates|incorporates|includes|adds|brings|puts)${end}`, "iu"),
  new RegExp(`${start}(?:day\\s+\\d+|your\\s+(?:trip|itinerary|plan|day)),?\\s+now\\s+with${end}`, "iu"),
  // Days said to be emptied: "I've left Day 1 blank", "I have kept the last two days free", "he dejado libres los días 5 y 6".
  new RegExp(`${start}(?:i|we)(?:['’]ve|\\s+have)?\\s+(?:now\\s+|also\\s+|just\\s+)?(?:left|kept)\\s+${EN_DAYS}\\s+(?:blank|empty|free|open|clear)${end}`, "iu"),
  new RegExp(`${start}(?<!no\\s)(?:(?:he|hemos)\\s+dejado|dejé)\\s+(?:${ES_DAYS}\\s+${ES_EMPTY}|${ES_EMPTY}\\s+${ES_DAYS})${end}`, "iu"),
  new RegExp(`${start}(?<!non\\s)(?:ho|abbiamo)\\s+(?:lasciato|tenuto)\\s+(?:${IT_DAYS}\\s+${IT_EMPTY}|${IT_EMPTY}\\s+${IT_DAYS})${end}`, "iu"),
  new RegExp(`${start}(?<!não\\s)(?:deixei|deixamos)\\s+(?:${PT_DAYS}\\s+${PT_EMPTY}|${PT_EMPTY}\\s+${PT_DAYS})${end}`, "iu"),
  // A changed plan handed over as finished: "Here's an updated Day 1".
  new RegExp(`${start}here(?:['’]s|\\s+is|\\s+are)\\s+(?:an?\\s+|the\\s+|your\\s+)?(?:updated|revised|adjusted|modified|reworked)\\s+(?:\\d+-day\\s+)?(?:plan|itinerary|version|schedule|trip|days|day(?:\\s+\\d+)?)${end}`, "iu"),
  // Spanish
  new RegExp(`${start}(?<!no\\s)(?:he|hemos)\\s+(?:ya\\s+)?${words("añadido|agregado|actualizado|eliminado|quitado|borrado|vaciado|limpiado|liberado|reemplazado|sustituido|cambiado|movido|incluido|programado|guardado|puesto|ajustado|condensado|combinado|fusionado|reorganizado|reestructurado|reducido|acortado|incorporado|integrado|modificado|unificado|intercambiado|revertido")}${end}`, "iu"),
  new RegExp(`${start}(?:ha|han)\\s+sido\\s+${words("añadid|agregad|actualizad|eliminad|quitad|borrad|reemplazad|sustituid|cambiad|movid|incluid|programad|guardad|ajustad|condensad|combinad|fusionad|reorganizad|reestructurad|reducid|acortad|incorporad|integrad|modificad|unificad|intercambiad|revertid|colocad")}[oa]s?${end}`, "iu"),
  new RegExp(`${start}(?<!no\\s)${words("ajusté|añadí|agregué|actualicé|eliminé|quité|borré|vacié|limpié|liberé|reemplacé|sustituí|cambié|moví|incluí|programé|condensé|combiné|fusioné|reorganicé|reestructuré|acorté|incorporé|integré|modifiqué|unifiqué|intercambié")}${end}`, "iu"),
  new RegExp(`${start}(?<!no\\s)(?:(?:he|hemos)\\s+(?:ya\\s+)?colocado|puse|coloqué)${end}${NOT_IDEAS}`, "iu"),
  new RegExp(`${start}ahora\\s+(?:incluye|está\\s+(?:dedicad|programad|organizad|estructurad|ajustad|alinead|actualizad)[oa])${end}`, "iu"),
  new RegExp(`${start}aquí\\s+(?:tienes|está|están)\\s+(?:el|la|los|las|tu|tus|un|una)\\s+(?:plan|itinerario|versión|días?(?:\\s+\\d+)?)\\s+(?:actualizad|revisad|modificad|ajustad)[oa]s?${end}`, "iu"),
  // Italian
  new RegExp(`${start}(?<!non\\s)(?:ho|abbiamo)\\s+(?:già\\s+|anche\\s+|ora\\s+)?${words("aggiunto|aggiornato|rimosso|eliminato|cancellato|svuotato|liberato|tolto|sostituito|spostato|cambiato|inserito|incluso|programmato|salvato|modificato|condensato|combinato|unito|riorganizzato|ristrutturato|ridotto|accorciato|scambiato|incorporato|integrato|unificato|ripristinato|impostato")}${end}`, "iu"),
  new RegExp(`${start}(?<!non\\s)(?:ho|abbiamo)\\s+(?:già\\s+|anche\\s+|ora\\s+)?messo${end}${NOT_IDEAS}`, "iu"),
  new RegExp(`${start}(?:è|sono)\\s+stat[oaie]\\s+${words("mess|impostat|aggiunt|aggiornat|rimoss|eliminat|cancellat|svuotat|tolt|sostituit|spostat|cambiat|inserit|inclus|programmat|salvat|modificat|condensat|combinat|unit|riorganizzat|ristrutturat|ridott|accorciat|scambiat|incorporat|integrat|unificat|ripristinat")}[oaie]${end}`, "iu"),
  new RegExp(`${start}(?:ora|adesso)\\s+(?:include|comprende|è\\s+(?:dedicat|organizzat|strutturat|allineat|aggiornat)[oa])${end}`, "iu"),
  new RegExp(`${start}ecco\\s+(?:(?:il|la|i|le|un|una|il\\s+tuo|la\\s+tua|i\\s+tuoi)\\s+|l['’])(?:piano|itinerario|versione|giorn[oi](?:\\s+\\d+)?)\\s+(?:aggiornat|rivist|modificat)[oaie]${end}`, "iu"),
  // Portuguese
  new RegExp(`${start}(?<!não\\s)coloquei${end}${NOT_IDEAS}`, "iu"),
  new RegExp(`${start}(?<!não\\s)${words("ajustei|inseri|modifiquei|adicionei|acrescentei|atualizei|removi|apaguei|excluí|limpei|esvaziei|liberei|retirei|substituí|troquei|mudei|movi|incluí|agendei|guardei|salvei|alterei|condensei|combinei|juntei|reorganizei|reestruturei|reduzi|encurtei|incorporei|integrei|unifiquei|reverti")}${end}`, "iu"),
  new RegExp(`${start}(?:foi|foram)\\s+${words("colocad|ajustad|inserid|modificad|adicionad|acrescentad|atualizad|removid|apagad|excluíd|limpad|esvaziad|retirad|substituíd|trocad|mudad|movid|incluíd|agendad|guardad|salv|alterad|condensad|combinad|juntad|reorganizad|reestruturad|reduzid|encurtad|incorporad|integrad|unificad|revertid")}[oa]s?${end}`, "iu"),
  new RegExp(`${start}agora\\s+(?:inclui|está\\s+(?:dedicad|organizad|estruturad|alinhad|ajustad|atualizad)[oa])${end}`, "iu"),
  new RegExp(`${start}aqui\\s+(?:está|estão)\\s+(?:o|a|os|as|seu|sua|seus|suas|o\\s+seu|a\\s+sua)\\s+(?:plano|itinerário|versão|dias?(?:\\s+\\d+)?)\\s+(?:atualizad|revisad|modificad|ajustad)[oa]s?${end}`, "iu"),
  // A trip said to be finished or fitted to them (EN_FITTED above).
  new RegExp(`${start}(?:i|we)(?:['’]ve|\\s+have)?\\s+(?:now\\s+|also\\s+|just\\s+|already\\s+|successfully\\s+)?${EN_FITTED}\\s+${EN_THE_TRIP}${end}`, "iu"),
  new RegExp(`${start}(?<!no\\s)(?:(?:he|hemos)\\s+(?:ya\\s+)?${ES_FITTED}|${ES_FITTED_PAST})\\s+${ES_THE_TRIP}${end}`, "iu"),
  new RegExp(`${start}(?<!non\\s)(?:ho|abbiamo)\\s+(?:già\\s+|anche\\s+|ora\\s+)?${IT_FITTED}\\s+${IT_THE_TRIP}${end}`, "iu"),
  new RegExp(`${start}(?<!não\\s)${PT_FITTED}\\s+${PT_THE_TRIP}${end}`, "iu"),
  // A day said to be free now: "Day 3 is now free", "o dia 2 está agora livre".
  new RegExp(`${start}(?:is|are|it['’]s|they['’]re|that['’]s)\\s+now\\s+(?:free|clear|empty)${end}`, "iu"),
  new RegExp(`${start}(?:(?:está|están)\\s+ahora\\s+libres?|ahora\\s+(?:está|están|quedan?)\\s+libres?|(?:quedó|quedaron|ha\\s+quedado|han\\s+quedado)\\s+libres?)${end}`, "iu"),
  new RegExp(`${start}(?:(?:è|sono)\\s+ora\\s+liber[oiae]|ora\\s+(?:è|sono)\\s+liber[oiae]|(?:è|sono)\\s+stat[oaie]\\s+liberat[oaie])${end}`, "iu"),
  new RegExp(`${start}(?:(?:está|estão)\\s+agora\\s+livres?|agora\\s+(?:está|estão|fica|ficam)\\s+livres?|(?:ficou|ficaram)\\s+livres?)${end}`, "iu"),
  // A route or trip said to be what it now is: "Your route is now: Orlando → …", "il tuo percorso ora è…".
  new RegExp(`${start}(?:your|the)\\s+(?:new\\s+)?(?:route|trip|itinerary|plan)\\s+(?:is\\s+now|now\\s+is)${end}`, "iu"),
  new RegExp(`${start}(?:tu|su|el|la)\\s+(?:nuev[oa]\\s+)?(?:ruta|recorrido|itinerario|viaje|plan)\\s+(?:es\\s+ahora|ahora\\s+es)${end}`, "iu"),
  new RegExp(`${start}(?:il\\s+tuo|la\\s+tua|il|la)\\s+(?:nuov[oa]\\s+)?(?:percorso|itinerario|viaggio|piano)\\s+(?:è\\s+ora|ora\\s+è)${end}`, "iu"),
  new RegExp(`${start}(?:o\\s+seu|a\\s+sua|seu|sua|o|a)\\s+(?:nov[oa]\\s+)?(?:roteiro|percurso|itinerário|viagem|plano)\\s+(?:é\\s+agora|agora\\s+é)${end}`, "iu"),
];

// Promises (see EN_PROMISE_VERBS above)
const PROMISE_PATTERNS: RegExp[] = [
  new RegExp(`${start}(?:i(?:['’]ll|\\s+will)|let\\s+me|i(?:['’]m|\\s+am)\\s+(?:going|preparing|about)\\s+to)\\s+(?:now\\s+|just\\s+|also\\s+|go\\s+ahead\\s+and\\s+)?${EN_PROMISE_VERBS}${end}`, "iu"),
  new RegExp(`${start}(?<!no\\s)(?:voy\\s+a\\s+(?:lo\\s+|la\\s+|los\\s+|las\\s+)?${ES_INFINITIVES}|${ES_INFINITIVES}é)${end}`, "iu"),
  new RegExp(`${start}(?<!non\\s)(?:${IT_FUTURES}|sto\\s+per\\s+${IT_INFINITIVES})${end}`, "iu"),
  new RegExp(`${start}(?<!não\\s)(?:vou\\s+${PT_INFINITIVES}|${PT_FUTURES})${end}`, "iu"),
];

// A promise that waits for something from the traveller is not a claim: "Once
// you send me the list, I'll add each one", "assim que você me enviar os nomes".
const WAITS_FOR_THEM = new RegExp(
  `${start}(?:${[
    "(?:once|when|as\\s+soon\\s+as|after|if)\\s+you(?:['’]ve)?\\s+(?:send|sent|tell|told|share|shared|give|given|list|paste|let\\s+me\\s+know|confirm|choose|pick|decide)",
    "(?:quando|assim\\s+que|logo\\s+que|depois\\s+que|se|caso)\\s+(?:você\\s+)?(?:me\\s+)?(?:enviar|envie|mandar|mande|passar|passe|disser|diga|informar|informe|listar|compartilhar|indicar|escolher|confirmar)",
    "(?:cuando|en\\s+cuanto|apenas|una\\s+vez\\s+que|si)\\s+(?:me\\s+)?(?:envíes|envías|mandes|mandas|pases|pasas|digas|dices|indiques|indicas|compartas|compartes|confirmes|confirmas|elijas|eliges)",
    "(?:quando|appena|non\\s+appena|una\\s+volta\\s+che|se)\\s+(?:mi\\s+)?(?:mandi|invii|dici|indichi|scrivi|condividi|confermi|scegli)",
  ].join("|")})${end}`,
  "iu"
);

/** Does this reply say the itinerary was (or now is, or will be) changed? */
export function claimsItineraryChange(text: string | null | undefined): boolean {
  if (!text) return false;
  if (CLAIM_PATTERNS.some((re) => re.test(text))) return true;
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .some((sentence) => !WAITS_FOR_THEM.test(sentence) && PROMISE_PATTERNS.some((re) => re.test(sentence)));
}

// Handing over a proposal: "Ecco la proposta per rimuovere…", "Here is the
// proposed addition:", "I'll propose adding a Beer Spa…". True only with the
// change attached, so it is read only when nothing was prepared (unlike
// claimsItineraryChange, which also runs on a prepared change).
const PROPOSAL_PATTERNS: RegExp[] = [
  new RegExp(`${start}here(?:['’]s|\\s+is)\\s+(?:the|a|my)\\s+(?:proposal|proposed|suggested\\s+change)${end}`, "iu"),
  new RegExp(`${start}i(?:['’]ll|\\s+will|['’]m\\s+going\\s+to|\\s+am\\s+going\\s+to)?\\s+(?:now\\s+|also\\s+)?propose${end}`, "iu"),
  new RegExp(`${start}i(?:['’]m|\\s+am)\\s+proposing${end}`, "iu"),
  new RegExp(`${start}ecco\\s+(?:la\\s+mia|la|una)\\s+(?:proposta|modifica)${end}`, "iu"),
  new RegExp(`${start}(?:ti|vi)\\s+propongo\\s+(?:la|una|questa)\\s+(?:seguente\\s+)?(?:proposta|modifica)${end}`, "iu"),
  new RegExp(`${start}(?<!non\\s)(?:ti\\s+|vi\\s+)?proporrò${end}`, "iu"),
  new RegExp(`${start}aquí\\s+(?:tienes|está|va)\\s+(?:mi|la|una)\\s+propuesta${end}`, "iu"),
  new RegExp(`${start}te\\s+propongo\\s+(?:el|este|un|el\\s+siguiente)\\s+cambio${end}`, "iu"),
  new RegExp(`${start}(?<!no\\s)(?:te\\s+)?propondré${end}`, "iu"),
  new RegExp(`${start}aqui\\s+(?:está|vai)\\s+(?:a\\s+minha|a|uma|minha)\\s+proposta${end}`, "iu"),
  new RegExp(`${start}(?:te\\s+)?proponho\\s+(?:a\\s+seguinte|a|esta|uma)\\s+(?:alteração|mudança)${end}`, "iu"),
  new RegExp(`${start}(?<!não\\s)(?:vou\\s+(?:te\\s+)?propor|proporei)${end}`, "iu"),
  // The words the trip page's prompt gives a prepared change (READY_WORDING):
  // "Here's a new Day 6 with…", "Ready to swap Days 1 and 2:…", "Here are 7 new
  // days, ready to save:…". With nothing prepared, a promise: "aqui está um novo
  // dia 15 em Dublin, pronto para salvar" came with no change, four times.
  new RegExp(`${start}here(?:['’]s|\\s+is|\\s+are)\\s+(?:a|an|the|your|\\d+)\\s+(?:new|extra|additional)\\s+days?${end}(?!\\s*-?\\s*trips?)`, "iu"),
  // A day handed over empty: "Here is a blank Day 1 ready to save", "Ecco il giorno 1 libero".
  new RegExp(`${start}here(?:['’]s|\\s+is)\\s+(?:a|an|the|your)\\s+(?:blank|empty|free|clear)\\s+day(?:\\s+\\d+)?${end}`, "iu"),
  new RegExp(`${start}aquí\\s+(?:tienes|está|va)\\s+(?:el|un|tu)\\s+día\\s+\\d+\\s+(?:libre|vac[ií]o|en\\s+blanco)${end}`, "iu"),
  new RegExp(`${start}ecco\\s+(?:il|un|il\\s+tuo)\\s+giorno\\s+\\d+\\s+(?:libero|vuoto|in\\s+bianco)${end}`, "iu"),
  new RegExp(`${start}aqui\\s+(?:está|vai)\\s+(?:o|um|o\\s+seu|seu)\\s+dia\\s+\\d+\\s+(?:livre|vazio|em\\s+branco)${end}`, "iu"),
  new RegExp(`(?:${SENTENCE_START}|,\\s*)ready\\s+(?:for\\s+you\\s+)?to\\s+(?:save|apply|swap|switch)${end}`, "iu"),
  new RegExp(`${start}aquí\\s+(?:tienes|está|están|va|van)\\s+(?:el|un|tu|los|unos|\\d+)\\s+(?:nuevos?\\s+días?|días?\\s+(?:nuevos?|extras?|adicionales?))${end}`, "iu"),
  new RegExp(`(?:${SENTENCE_START}|,\\s*)list[oa]s?\\s+para\\s+(?:guardar|aplicar|cambiar|intercambiar)${end}`, "iu"),
  new RegExp(`${start}ecco\\s+(?:il|un|il\\s+tuo|i|dei|\\d+)\\s+(?:nuov[oi]\\s+giorn[oi]|giorn[oi]\\s+(?:nuov[oi]|extra|in\\s+più|aggiuntiv[oi]))${end}`, "iu"),
  new RegExp(`(?:${SENTENCE_START}|,\\s*)pront[oaie]\\s+(?:da\\s+salvare|da\\s+applicare|a\\s+(?:scambiare|salvare|applicare))${end}`, "iu"),
  new RegExp(`${start}aqui\\s+(?:está|estão|vai|vão)\\s+(?:o|um|o\\s+seu|seu|os|uns|\\d+)\\s+(?:novos?\\s+dias?|dias?\\s+(?:novos?|extras?|adicionais))${end}`, "iu"),
  new RegExp(`(?:${SENTENCE_START}|,\\s*)pront[oa]s?\\s+para\\s+(?:salvar|aplicar|guardar|trocar)${end}`, "iu"),
  // A change shown by its effect, or a plan said to be made for them: "Here's how walking instead of driving will
  // affect your days" with nothing prepared, for what no change to the plan can do.
  new RegExp(`${start}here(?:['’]s|\\s+is)\\s+how\\s+(?:your|the|this|these|that)\\s+(?:[${L}'’-]+\\s+){0,10}?(?:will|would)\\s+(?:affect|change|shape|impact|alter)${end}`, "iu"),
  new RegExp(`${start}here(?:['’]s|\\s+is|\\s+are)\\s+(?:the|your)\\s+(?:plan|itinerary|trip|schedule|days?(?:\\s+\\d+)?)\\s+(?:tailored|adjusted|adapted|updated|revised|optimi[sz]ed|reworked|rearranged|changed)${end}`, "iu"),
];

// How the days will be, promised: "I'll make sure every activity stays in the schedule", asked for fuller days and
// with nothing changed. A plan holds only what is put in it.
const planPromise = (promise: string, whose: string, part: string) =>
  new RegExp(`${start}${promise}(?:\\s+[^\\s.!?]+){0,8}?\\s+(?:${whose})\\s+(?:[${L}'’-]+\\s+){0,3}?(?:${part})${end}`, "iu");
const PLAN_PROMISES: RegExp[] = [
  planPromise(
    "(?:i|we)(?:['’]ll|\\s+will)\\s+(?:(?:also|always|now)\\s+)?(?:make\\s+sure|ensure|see\\s+to\\s+it)",
    "every|each|all|your|the",
    "activit(?:y|ies)|days?|stops?|sights?|places?|meals?|dinners?|lunch(?:es)?|restaurants?|itinerary|plan|schedule",
  ),
  planPromise(
    "(?<!no\\s)(?:me\\s+aseguraré|nos\\s+aseguraremos|voy\\s+a\\s+asegurarme)\\s+de",
    "cada|tod[oa]s?|tus?|el|la|los|las",
    "actividad(?:es)?|días?|paradas?|lugar(?:es)?|comidas?|cenas?|almuerzos?|restaurantes?|itinerario|plan",
  ),
  planPromise(
    "(?<!non\\s)(?:mi\\s+assicurerò|ci\\s+assicureremo|far(?:ò|emo)\\s+in\\s+modo)",
    "ogni|tutt[ei]|il|la|i|le|gli|tu[oa]|tuoi|tue",
    "attività|giorn[oi]|giornat[ae]|tapp[ae]|luogh?[oi]|past[oi]|cen[ae]|pranz[oi]|ristorant[ei]|itinerario|piano|programma",
  ),
  planPromise(
    "(?<!não\\s)(?:vou\\s+(?:garantir|me\\s+certificar)|garantirei|garantiremos|me\\s+certificarei|farei\\s+com)",
    "cada|tod[oa]s?|seus?|suas?|[oa]s?",
    "atividades?|dias?|paradas?|lugar(?:es)?|refeiç(?:ão|ões)|jantar(?:es)?|almoços?|restaurantes?|roteiro|itinerário|plano",
  ),
  // "Let's keep your days packed", "vamos a mantener los días llenos": fuller days asked for, and the plan as it was.
  ...[
    ["(?:(?:i|we)(?:['’]ll|\\s+will)|let['’]?s)\\s+keep", "your|the|every|each|all", "days?|schedule|plan|itinerary", "full|fuller|packed|busy"],
    ["(?:vamos\\s+a\\s+mantener|mantendr(?:é|emos)|mantengamos)", "tus|los|el|tu", "días|itinerario|plan", "llenos?|completos?|intensos?|aprovechados?"],
    ["(?:manteniamo|manterr(?:ò|emo)|terr(?:ò|emo))", "le|le\\s+tue|tutte\\s+le|il|il\\s+tuo", "giornate|itinerario|programma|piano", "pien[eo]|intens[eo]|ricc(?:he|o)"],
    ["(?:vamos\\s+(?:manter|deixar)|vou\\s+(?:manter|deixar)|manterei|manteremos)", "os|os\\s+seus|seus|o|o\\s+seu|seu", "dias|roteiro|plano", "cheios?|completos?|intensos?|aproveitados?"],
  ].map(
    ([keep, whose, days, full]) =>
      new RegExp(`${start}${keep}\\s+(?:${whose})\\s+(?:${days})\\s+(?:[${L}'’-]+\\s+){0,3}?(?:${full})${end}`, "iu"),
  ),
];

/** Does this reply say it comes with a proposed change, or promise how the days will be? */
export function announcesProposal(text: string | null | undefined): boolean {
  if (!text) return false;
  if (PROPOSAL_PATTERNS.some((re) => re.test(text))) return true;
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .some((sentence) => !WAITS_FOR_THEM.test(sentence) && PLAN_PROMISES.some((re) => re.test(sentence)));
}

// On the saved trip's page the trip is already saved, so "ready to save" can only hand a change over: "…your plan
// is all set and ready to save!" went out there with nothing attached. The planner may say "your trip is ready to
// save" of a new plan, which is true, so only the trip page reads these.
const SAVED_TRIP_HANDOVER: RegExp[] = [
  new RegExp(`${start}ready\\s+(?:for\\s+you\\s+)?to\\s+(?:save|apply)${end}`, "iu"),
  new RegExp(`${start}(?:changes?|updates?|edits?)\\s+(?:is|are)\\s+(?:now\\s+)?all\\s+set${end}`, "iu"),
  new RegExp(`${start}list[oa]s?\\s+para\\s+(?:guardar|aplicar)${end}`, "iu"),
  new RegExp(`${start}pront[oaie]\\s+(?:da|a|per)\\s+(?:salvare|applicare)${end}`, "iu"),
  new RegExp(`${start}pront[oa]s?\\s+para\\s+(?:salvar|aplicar|guardar)${end}`, "iu"),
];

/** On the saved trip's page: does this reply say a change is ready to save? */
export function handsOverOnSavedTrip(text: string | null | undefined): boolean {
  if (!text) return false;
  return SAVED_TRIP_HANDOVER.some((re) => re.test(text));
}

// Offering a change: "posso rimuovere la cena…", "I can add nightclubs on
// nights 2, 4 and 6", "vuoi che aggiunga…?".
const OFFER_PATTERNS: RegExp[] = [
  new RegExp(`${start}i\\s+(?:can|could)\\s+(?:also\\s+|certainly\\s+)?(?:add|remove|replace|swap|move|include|put|schedule|take\\s+out|drop|switch|insert|fit|slot|propose)${end}`, "iu"),
  new RegExp(`${start}(?:would\\s+you\\s+like|do\\s+you\\s+want|want)\\s+me\\s+to\\s+(?:add|remove|replace|swap|move|include|put|schedule|take|drop|switch|insert|fit|suggest|find)${end}`, "iu"),
  new RegExp(`${start}(?:shall|should)\\s+i\\s+(?:add|remove|replace|swap|move|include|put|schedule|take|drop|switch|insert|fit)${end}`, "iu"),
  new RegExp(`${start}(?<!non\\s)(?:posso|potrei|potremmo)\\s+(?:anche\\s+)?(?:aggiung|rimuov|togl|elimin|sostitu|spost|inser|includ|mett)\\p{L}*`, "iu"),
  new RegExp(`${start}(?:(?:ti|vi|te)\\s+)?propongo${end}`, "iu"),
  new RegExp(`${start}vuoi\\s+che\\s+(?:ti\\s+|lo\\s+|la\\s+|li\\s+|le\\s+)?(?:aggiung|rimuov|tolg|elimin|sostitu|spost|inser|includ|mett|suggerisc|propong)\\p{L}*`, "iu"),
  new RegExp(`${start}(?<!no\\s)(?:puedo|podría|podríamos)\\s+(?:también\\s+)?(?:añad|agreg|quit|elimin|sustitu|reemplaz|mov|inclu|pon)\\p{L}*`, "iu"),
  new RegExp(`${start}quieres\\s+que\\s+(?:te\\s+|lo\\s+|la\\s+|los\\s+|las\\s+)?(?:añad|agregu|quit|elimin|sustituy|reemplac|muev|incluy|pong|sugier|propong)\\p{L}*`, "iu"),
  new RegExp(`${start}(?<!não\\s)(?:posso|poderia|poderíamos)\\s+(?:também\\s+)?(?:adicion|acrescent|remov|tir|troc|substitu|mov|inclu|coloc)\\p{L}*`, "iu"),
  new RegExp(`${start}proponho${end}`, "iu"),
  new RegExp(`${start}quer\\s+que\\s+eu\\s+(?:adicion|acrescent|remov|tir|troqu|substitu|mov|inclu|coloqu|sugir|propon)\\p{L}*`, "iu"),
];

/** Does this reply offer to change the plan? */
export function offersChange(text: string | null | undefined): boolean {
  if (!text) return false;
  return OFFER_PATTERNS.some((re) => re.test(text));
}

// A short yes, maybe with a word or two more: "ok", "sì aggiungi", "dale".
const YES = new RegExp(
  `^${words(
    "yes|yeah|yep|yup|ok|okay|okey|k|sure|alright|fine|great|perfect|agreed|confirm|confirmed|go\\s+ahead|do\\s+it|do\\s+that|please\\s+do|sounds\\s+good|si|sì|sí|vale|dale|claro|perfecto|genial|venga|de\\s+acuerdo|hazlo|adelante|certo|perfetto|ottimo|va\\s+bene|d['’]accordo|procedi|fallo|confermo|esatto|sim|perfeito|ótimo|otimo|beleza|pode\\s+ser|combinado|isso|tudo\\s+bem|faz\\s+isso|faça\\s+isso"
  )}${end}`,
  "iu"
);

/** Is the message a short yes, the answer to an offer? */
export function isConfirmation(message: string | null | undefined): boolean {
  const t = (message ?? "").trim().replace(/^[^\p{L}]+/u, "");
  if (!t || t.includes("?")) return false;
  return t.split(/[^\p{L}\p{N}'’]+/u).filter(Boolean).length <= 4 && YES.test(t);
}

// Short words each language uses all the time and the others rarely do.
const COMMON_WORDS: Record<SupportedLanguage, Set<string>> = {
  en: new Set("the and your you with this here have has is are to of for on at day days added from will can".split(" ")),
  es: new Set("el los las del y para con tu tus aquí día días más muy he está son es por una un al como también hay".split(" ")),
  it: new Set("il gli della delle dei che ho ecco più molto per giorno giorni è sono una un tuo tua ai anche alla nel con".split(" ")),
  pt: new Set("os do da dos das em com você seu sua aqui mais muito é são dia dias não ao uma um também na para".split(" ")),
};

/**
 * The language a reply is written in, or undefined when unsure. The model
 * answers in the traveller's language, which can differ from the plan's.
 */
export function replyLanguage(text: string): SupportedLanguage | undefined {
  const words = text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  const scores = (Object.keys(COMMON_WORDS) as SupportedLanguage[])
    .map((l) => ({ l, n: words.filter((w) => COMMON_WORDS[l].has(w)).length }))
    .sort((a, b) => b.n - a.n);
  return scores[0].n >= 2 && scores[0].n >= 1.5 * scores[1].n ? scores[0].l : undefined;
}

/**
 * The reply when nothing was prepared or saved. It names the trip page's own
 * "Edit Trip" button (trips.detail.editTrip in each locale). Only English gets
 * a chat example, because the action parser only understands English commands.
 */
export function nothingChangedReply(language: string | undefined): string {
  return note(language, "nothingChanged");
}

/**
 * The reply when a change is prepared but the model's words claimed it done.
 * It stays true once the change is applied; pendingChangeNote, beside it while
 * the change waits, names the button.
 */
export function preparedChangeReply(language: string | undefined): string {
  return note(language, "preparedChange");
}

/**
 * The wizard assistant's reply when it prepared nothing but claimed a change.
 * The wizard has no "Edit Trip" button; its assistant understands every
 * language, so the example is the traveller's own.
 */
export function wizardNothingChangedReply(language: string | undefined): string {
  return note(language, "wizardNothingChanged");
}

/**
 * The planner assistant's reply when it said it noted a detail it cannot keep ("I've noted that your trip starts
 * from Toronto") and prepared nothing: only the last few messages come back with the next one.
 */
export function wizardNothingKeptReply(language: string | undefined): string {
  return note(language, "wizardNothingKept");
}

/**
 * The planner assistant's reply when it was told children are coming and still changed nothing: the planner's own
 * "Who's coming?" choice plans the days for them, or one change at a time here.
 */
export function wizardChildrenReply(language: string | undefined): string {
  return note(language, "wizardChildren");
}

/**
 * The trip page's reply to an ask about how they get between stops (getting-around.ts) whose answer claimed a change
 * or a memory: the plan doesn't hold it; the page's "Getting around" switch does, and its owner can turn it.
 */
export function gettingAroundReply(language: string | undefined): string {
  return note(language, "gettingAround");
}

/** Places offered for the whole trip, under a reply that claimed the trip already moved. */
export function elsewhereNote(language: string | undefined): string {
  return note(language, "elsewhereNote");
}

/**
 * Appended when the reply talks about days its edit does not include, e.g. a
 * "swap" that only prepared one side of it.
 */
export function uncoveredDaysNote(language: string | undefined, covered: number[], uncovered: number[]): string {
  return note(language, "uncoveredDays", { covered: covered.join(", "), uncovered: uncovered.join(", ") });
}

/**
 * Opens a wizard reply that talks as if a prepared edit were already done
 * ("I've updated Day 2"). Read first, so the Apply button isn't skipped; the
 * label is the wizard's button (trips.assistant.apply in each locale).
 */
export function notAppliedLead(language: string | undefined): string {
  return note(language, "notAppliedLead");
}

/** The assistant's reply when the only change asked was to a fixed plan, which stays as it was. */
export function lockedDayReply(language: string | undefined, dayNumber: number, names: string[]): string {
  return note(language, "lockedDay", { day: String(dayNumber), fixed: names.join(", ") });
}

/** Appended when places of another city came off a city's days. */
export function cityKeptNote(language: string | undefined, other: string, city: string, names: string[]): string {
  return note(language, "cityKept", { other, city, list: names.join(", ") });
}

/** Appended when places of another city went from a day of the wrong one to days of their own city. */
export function cityMovedNote(language: string | undefined, city: string, names: string[]): string {
  return note(language, "cityMoved", { city, list: names.join(", "), count: names.length });
}

/** Appended when a change leaves places on the day that already has them, rather than adding them again. */
export function notRepeatedNote(language: string | undefined, dayNumber: number, names: string[]): string {
  return note(language, "notRepeated", { day: String(dayNumber), list: names.join(", "), count: names.length });
}

/** Appended when a change would have moved or taken out a fixed plan, which stays as it was. */
export function fixedKeptNote(language: string | undefined, dayNumber: number, names: string[]): string {
  return note(language, "fixedKept", { day: String(dayNumber), fixed: names.join(", ") });
}

/** Appended when stops asked for shorter than a stop can be were set to the shortest. */
export function shortestStopNote(language: string | undefined, names: string[]): string {
  return note(language, "shortestStop", { names: names.join(", "), minutes: SHORTEST_STOP_MINUTES });
}

/** The wizard assistant's fallbacks when the model returned no reply text. */
export function wizardFallbackReply(language: string | undefined, prepared: boolean): string {
  return note(language, prepared ? "wizardFallbackPrepared" : "wizardFallbackIdle");
}

/** Appended when the reply meant to change the trip's length but couldn't. */
export function lengthUnchangedNote(language: string | undefined, days: number): string {
  return note(language, "lengthUnchanged", { days });
}

/** Places of a list they asked to add that the change doesn't hold, named after the reply. */
export function listMissingNote(language: string | undefined, names: string[]): string {
  return note(language, "listMissing", { list: names.join(", ") });
}

/** A new change that also holds the one still waiting for its button. */
export function waitingKeptNote(language: string | undefined): string {
  return note(language, "waitingKept");
}

// "Noted" and "recorded" tell the traveller that their hotel or flight is
// kept somewhere. The trip assistant keeps nothing but the last few messages.
const REMEMBER_PATTERNS: RegExp[] = [
  new RegExp(`${start}(?:has|have)\\s+been\\s+(?:noted|recorded|logged|registered)${end}`, "iu"),
  new RegExp(`${start}(?:i|we)(?:['’]ve|\\s+have)\\s+(?:noted|recorded|made\\s+a\\s+note|taken\\s+note)${end}`, "iu"),
  new RegExp(`${start}(?:i|we)(?:['’]ll|\\s+will)\\s+(?:keep|bear)\\s+(?:that|this|it|these|those)\\s+in\\s+mind${end}`, "iu"),
  // "I'll keep your itinerary reliant on trains": a promise about every later answer, which no plan keeps.
  new RegExp(`${start}(?:i|we)(?:['’]ll|\\s+will)\\s+(?:keep|make\\s+sure)\\s+(?:your|the)\\s+(?:itinerary|plan|trip)\\s+(?:stays\\s+|is\\s+)?(?:reliant|focused|based|centered|centred|built|limited|car-free)${end}`, "iu"),
  new RegExp(`${start}(?:is|are)\\s+(?:now\\s+)?(?:noted|recorded|on\\s+file)${end}`, "iu"),
  // "Noted!" and "Noted that you fly in from Toronto", not "Noted for its views".
  new RegExp(`^\\s*(?:noted|anotado|annotato)(?:[!.,]|\\s+(?:that|que|che)${end})`, "iu"),
  new RegExp(`${start}(?:he|hemos)\\s+tomado\\s+nota${end}`, "iu"),
  new RegExp(`${start}(?:queda|quedan|ha\\s+sido|han\\s+sido)\\s+(?:anotad|registrad)[oa]s?${end}`, "iu"),
  new RegExp(`${start}lo\\s+tendré\\s+en\\s+cuenta${end}`, "iu"),
  new RegExp(`${start}(?:ho|abbiamo)\\s+preso\\s+nota${end}`, "iu"),
  new RegExp(`${start}(?:è|sono)\\s+stat[oaie]\\s+(?:annotat|registrat)[oaie]${end}`, "iu"),
  new RegExp(`${start}(?:lo|ne)\\s+terrò\\s+(?:presente|a\\s+mente|conto)${end}`, "iu"),
  new RegExp(`${start}(?:tomei|tomamos)\\s+nota${end}`, "iu"),
  new RegExp(`${start}anotei${end}`, "iu"),
  new RegExp(`${start}(?:foi|foram)\\s+(?:anotad|registrad)[oa]s?${end}`, "iu"),
  new RegExp(`${start}(?:vou\\s+ter|terei)\\s+(?:isso|isto)\\s+em\\s+(?:conta|mente)${end}`, "iu"),
];

/** Does this reply tell the traveller that what they said is kept somewhere? */
export function claimsToRemember(text: string | null | undefined): boolean {
  if (!text) return false;
  return REMEMBER_PATTERNS.some((re) => re.test(text));
}

/**
 * The trip assistant's reply when it implied it kept a detail it cannot keep
 * (a hotel, a flight time). Same "Edit Trip" button as nothingChangedReply;
 * only English gets a chat example, for the same reason.
 */
export function nothingKeptReply(language: string | undefined): string {
  return note(language, "nothingKept");
}

// An answer that announces figures or a list, then stops: "Ecco un calcolo
// del costo totale stimato per il tuo viaggio." with no number after it.
const ANNOUNCE_LEAD = words(
  "here(?:['’]s|\\s+is|\\s+are)|below\\s+(?:is|are)|ecco|di\\s+seguito|qui\\s+sotto|aquí\\s+(?:tienes|está|están|va|te\\s+dejo)|a\\s+continuación|aqui\\s+(?:está|estão|vai|vão)|segue(?:m)?|abaixo\\s+(?:está|estão)"
);
const ANNOUNCE_NOUN = words(
  "calculation|breakdown|estimate|total|summary|list|overview|rundown|budget|calcolo|riepilogo|totale|elenco|lista|stima|preventivo|dettaglio|cálculo|calculo|desglose|resumen|estimación|estimacion|presupuesto|detalle|resumo|estimativa|orçamento|orcamento|detalhamento"
);
const ANNOUNCEMENT = new RegExp(`${start}${ANNOUNCE_LEAD}\\s+(?:[${L}'’-]+\\s+){0,4}?${ANNOUNCE_NOUN}${end}`, "iu");
const COST_WORD = new RegExp(
  `${start}${words("cost|costs|total|budget|price|prices|spend|calculation|costo|costi|totale|spesa|prezzi|calcolo|preventivo|coste|costes|precio|precios|gasto|cálculo|calculo|presupuesto|custo|custos|preço|preços|orçamento|orcamento")}${end}`,
  "iu"
);
// Figures count as an answer; a lone digit ("day 3", "9 giorni") does not.
const FIGURE = /\d{2,}|[€$£¥]\s?\d/;

/** Does the text give figures (a price, a time), not just a day number? */
export function hasFigures(text: string | null | undefined): boolean {
  return FIGURE.test(text ?? "");
}

/**
 * Does this reply announce an answer it doesn't give? "cost" when what it
 * announced was a figure (a total, a budget), "other" for a list or summary.
 * A colon that ends the reply introduced something that never came, even
 * after figures ("…the 22nd. Here are the updates:").
 */
export function announcedButMissing(text: string | null | undefined): "cost" | "other" | null {
  const t = (text ?? "").trim();
  const dangling = /:\s*$/.test(t);
  if (!t || (!dangling && FIGURE.test(t))) return null;
  const sentences = t.split(/(?<=[.!?…])\s+/).filter(Boolean);
  const last = sentences[sentences.length - 1] ?? "";
  if (!dangling && (/:\s*\S/.test(last) || !ANNOUNCEMENT.test(last))) return null;
  return COST_WORD.test(dangling && !FIGURE.test(t) ? t : last) ? "cost" : "other";
}

/** The reply without a last sentence that ends on a colon with nothing after it. */
export function withoutDanglingLead(text: string): string {
  const t = text.trim();
  if (!/:\s*$/.test(t)) return t;
  return t.split(/(?<=[.!?…])\s+/).filter(Boolean).slice(0, -1).join(" ").trim();
}

// Saying the plan fits a budget: "well under your 3,000 EUR budget", "keeping
// the total cost well under control". A claim with figures of its own is an
// answer the traveller can check; one whose only figure is their budget is a
// promise nobody checked.
const BUDGET_WORD = words("budget|presupuesto|orçamento|orcamento");
const MONEY_UNIT = "(?:k|usd|eur|gbp|inr|chf|€|\\$|£|dollars?|euros?|dólares|dolares|reais)";
const AN_AMOUNT = `(?:[€$£¥₹]\\s?\\d|\\d[\\d.,]*\\s?${MONEY_UNIT}(?![${L}]))`;
const NEAR = "[^.!?\\n]{0,30}?";
// "Com um orçamento de 5.000 EUR, o roteiro está super confortável, cobrindo
// com folga…": a claim only next to their budget. Alone it is about time
// ("chegue com folga ao aeroporto").
const ROOM_TO_SPARE = words(
  "room\\s+to\\s+spare|plenty\\s+of\\s+(?:room|headroom)|money\\s+left\\s+over|con\\s+holgura|de\\s+sobra|(?:mucho|bastante)\\s+margen|(?:ampio|abbondante|molto)\\s+margine|con\\s+margine|com\\s+folga|(?:bastante|muita)\\s+folga|(?:super|bem|muito)\\s+confortável"
);
const BUDGET_FIT: RegExp[] = [
  // English
  new RegExp(`${start}(?:under|within|below|inside|fits?|fitting)\\s+(?:${NEAR}\\s)?${BUDGET_WORD}${end}`, "iu"),
  new RegExp(`${start}(?:well|comfortably|safely|easily|nicely)\\s+(?:under|within|below)\\s+${NEAR}(?:${BUDGET_WORD}|control|\\d|[€$£¥₹])`, "iu"),
  new RegExp(`${start}(?:keep(?:s|ing)?|kept|stay(?:s|ing)?)\\s+(?:${NEAR}\\s)?(?:under|within|below)\\s+${AN_AMOUNT}`, "iu"),
  // Spanish
  new RegExp(`${start}(?:por\\s+debajo\\s+de(?:l)?|dentro\\s+de(?:l)?|(?:cabe|caben|encaja|se\\s+ajusta)\\s+(?:en|a)(?:l)?)\\s+(?:${NEAR}\\s)?${BUDGET_WORD}${end}`, "iu"),
  new RegExp(`${start}(?:muy|bien|holgadamente)\\s+por\\s+debajo\\s+${NEAR}(?:${BUDGET_WORD}|control|\\d|[€$£¥₹])`, "iu"),
  // Italian
  new RegExp(`${start}(?:sotto|entro|dentro|rientra(?:no)?\\s+(?:nel|nei))\\s+(?:${NEAR}\\s)?${BUDGET_WORD}${end}`, "iu"),
  new RegExp(`${start}ben\\s+(?:al\\s+di\\s+)?sotto\\s+${NEAR}(?:${BUDGET_WORD}|controllo|\\d|[€$£¥₹])`, "iu"),
  // Portuguese
  new RegExp(`${start}(?:abaixo\\s+d[oae]s?|dentro\\s+d[oa]|cabe(?:m)?\\s+n[oa])\\s+(?:${NEAR}\\s)?${BUDGET_WORD}${end}`, "iu"),
  new RegExp(`${start}bem\\s+abaixo\\s+${NEAR}(?:${BUDGET_WORD}|controle|\\d|[€$£¥₹])`, "iu"),
  // Room to spare, said of their budget in the same sentence (ROOM_TO_SPARE).
  new RegExp(`${start}${BUDGET_WORD}${end}[^\\n]{0,120}?${start}${ROOM_TO_SPARE}${end}`, "iu"),
  new RegExp(`${start}${ROOM_TO_SPARE}${end}[^\\n]{0,120}?${start}${BUDGET_WORD}${end}`, "iu"),
];

/** The reply's sentences, a question being an offer and no claim. */
function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?…])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

const claimsFitIn = (sentence: string) => !/\?\s*$/.test(sentence) && BUDGET_FIT.some((re) => re.test(sentence));

/** Does this reply say the plan fits a budget ("well under your budget", "dentro de tu presupuesto")? */
export function claimsBudgetFit(text: string | null | undefined): boolean {
  return sentencesOf(text ?? "").some(claimsFitIn);
}

/** The text without its sentences that say the plan fits a budget, line by line. */
export function withoutBudgetClaims(text: string): string {
  return text
    .split("\n")
    .map((line) => line.split(/(?<=[.!?…])\s+/).filter((s) => !claimsFitIn(s.trim())).join(" ").trim())
    .filter(Boolean)
    .join("\n");
}

// Every number written, as digits: "3,000", "3.000" and "3k" are all 3000.
export function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d[\d.,]*(\s?k(?![\p{L}]))?/giu)].map((m) => {
    const digits = m[0].replace(/\s?k$/i, "").replace(/[.,]+$/, "");
    if (!m[1]) return digits.replace(/[.,]/g, "");
    const [whole, part = ""] = digits.split(/[.,]/);
    return `${whole}${part.padEnd(3, "0").slice(0, 3)}`;
  });
}

// An amount of money: next to a currency, or big enough to be one. A year on
// its own ("your 2027 trip") is none.
const MONEY = new RegExp(`(?:[€$£¥₹]\\s?\\d[\\d.,]*|\\d[\\d.,]*\\s?${MONEY_UNIT}(?![${L}])|\\d{1,3}(?:[.,]\\d{3})+|\\d{3,})`, "giu");
const BARE_YEAR = /^(?:19|20)\d{2}$/;

/**
 * Does this reply say the plan fits a budget with no figures but the
 * traveller's own (their budget, how many are going)? Then nothing in it was
 * worked out. `theirs` is what the traveller wrote.
 */
export function unshownBudgetClaim(reply: string | null | undefined, theirs: string): boolean {
  if (!claimsBudgetFit(reply)) return false;
  const told = new Set(numbersIn(theirs));
  return [...(reply ?? "").matchAll(MONEY)]
    .map((m) => m[0])
    .filter((m) => !BARE_YEAR.test(m))
    .every((m) => numbersIn(m).every((n) => told.has(n)));
}

/** In place of such a claim: that the budget wasn't checked, then what the plan's activities cost, when known. */
export function budgetUncheckedReply(
  language: string | undefined,
  costs: { currency: string; total: number; shown?: { currency: string; total: number } } | null,
): string {
  const lead = note(language, "budgetUnchecked");
  return costs ? `${lead} ${planCostsReply(language, costs)}` : lead;
}

// Saying the trip got longer: "I've added two extra days", "esto extiende el viaje".
const LONGER_TRIP: RegExp[] = [
  new RegExp(`${start}(?:extend(?:s|ed)?|lengthen(?:s|ed)?)\\s+(?:your|the)\\s+(?:trip|itinerary|stay)${end}`, "iu"),
  new RegExp(`${start}(?:added|adding|adds)\\s+(?:an?|one|two|three|\\d{1,2})\\s+(?:extra\\s+|more\\s+|new\\s+|additional\\s+)?days?${end}`, "iu"),
  new RegExp(`${start}(?:trip|itinerary|plan)\\s+(?:is\\s+|now\\s+has\\s+)?now\\s+\\d{1,2}\\s+days${end}`, "iu"),
  new RegExp(`${start}(?:(?:extiende|alarga|amplía)\\s+(?:el|tu)\\s+viaje|un\\s+día\\s+más|(?:añadido|agregado|añadí|agregué)\\s+(?:un|dos|tres|\\d{1,2})\\s+días?)${end}`, "iu"),
  new RegExp(`${start}(?:(?:allunga|allungato|estende|esteso|prolunga|prolungato)\\s+il\\s+(?:tuo\\s+)?viaggio|un\\s+giorno\\s+in\\s+più|aggiunt[oi]\\s+(?:un|due|tre|\\d{1,2})\\s+giorn[oi])${end}`, "iu"),
  new RegExp(`${start}(?:(?:estende|prolonga|alonga)\\s+a\\s+(?:sua\\s+)?viagem|mais\\s+um\\s+dia|(?:adicionei|acrescentei)\\s+(?:um|dois|três|\\d{1,2})\\s+dias?)${end}`, "iu"),
];

/** Does this reply say the trip got longer? */
export function claimsLongerTrip(text: string | null | undefined): boolean {
  return !!text && LONGER_TRIP.some((re) => re.test(text));
}

// The whole trip's length as a reply gives it: "your trip to have 16 days",
// "a 16-day itinerary", "il viaggio a 16 giorni". A city's share of the days
// ("Paris gets 4 days", "a 3-day stay") isn't the trip's.
const TRIP_DAYS: RegExp[] = [
  /(?<![\p{L}\p{N}])(?:trip|itinerary|plan|journey)\s+(?:now\s+)?(?:to\s+have|has|have|of|is|lasts|spans|covers)\s+(?:now\s+)?(?:a\s+total\s+of\s+)?(\d{1,2})\s+(?:full\s+)?days(?!\p{L})/iu,
  /(?<![\p{L}\p{N}])(?:extend(?:ed)?|lengthen(?:ed)?|expand(?:ed)?|updated|changed|increased)\s+(?:your\s+|the\s+)?(?:trip|itinerary|plan)\s+to\s+(\d{1,2})\s+days(?!\p{L})/iu,
  /(?<![\p{L}\p{N}])(\d{1,2})[-\s]day\s+(?:trip|itinerary|plan|journey)(?!\p{L})/iu,
  /(?<![\p{L}\p{N}])(?:viaggio|itinerario|piano)\s+(?:ora\s+)?(?:di|a|ha|dura)\s+(\d{1,2})\s+giorni(?!\p{L})/iu,
  /(?<![\p{L}\p{N}])(?:viaje|itinerario|plan)\s+(?:ahora\s+)?(?:de|a|tiene|dura)\s+(\d{1,2})\s+días(?!\p{L})/iu,
  /(?<![\p{L}\p{N}])(?:viagem|roteiro|itinerário|plano)\s+(?:agora\s+)?(?:de|para|tem|dura)\s+(\d{1,2})\s+dias(?!\p{L})/iu,
];

/** How many days this reply says the whole trip has, or null when it says none. */
export function claimedTripDays(text: string | null | undefined): number | null {
  if (!text) return null;
  for (const re of TRIP_DAYS) {
    const m = re.exec(text);
    if (m) return Number(m[1]);
  }
  return null;
}

// A count of days a reply states: "28 Nov to 6 Dec is indeed 8 days total", "9
// days in total", "let's count it as 8 days", "son 8 días", "sono 9 giorni",
// "são 9 dias". An offer ("an 8-day trip instead") states none.
const STATED_DAYS: RegExp[] = [
  /(?<![\p{L}])(?:is|are|it['’]s|that['’]s|makes|spans|comes\s+to|count\s+it\s+as|counts\s+as)\s+(?:indeed\s+|actually\s+|exactly\s+|really\s+|in\s+fact\s+|only\s+|just\s+|still\s+)?(\d{1,2})\s+days(?![\p{L}'’])/giu,
  /(?<![\p{L}\p{N}])(\d{1,2})\s+days\s+(?:in\s+)?total(?![\p{L}])/giu,
  /(?<![\p{L}])(?:son|es|serían|suman)\s+(?:en\s+realidad\s+|exactamente\s+|realmente\s+|efectivamente\s+|solo\s+)?(\d{1,2})\s+días(?![\p{L}])/giu,
  /(?<![\p{L}\p{N}])(\d{1,2})\s+días\s+en\s+total(?![\p{L}])/giu,
  /(?<![\p{L}])(?:sono|è|fanno)\s+(?:in\s+realtà\s+|esattamente\s+|davvero\s+|effettivamente\s+|solo\s+)?(\d{1,2})\s+giorni(?![\p{L}])/giu,
  /(?<![\p{L}\p{N}])(\d{1,2})\s+giorni\s+in\s+totale(?![\p{L}])/giu,
  /(?<![\p{L}])(?:são|é|dá|dão|somam)\s+(?:na\s+verdade\s+|exatamente\s+|realmente\s+|mesmo\s+|só\s+|apenas\s+)?(\d{1,2})\s+dias(?![\p{L}])/giu,
  /(?<![\p{L}\p{N}])(\d{1,2})\s+dias\s+(?:no\s+total|ao\s+todo)(?![\p{L}])/giu,
];

/** Every count of days the reply states for the trip or its dates. */
export function statedDayCounts(text: string | null | undefined): number[] {
  if (!text) return [];
  return STATED_DAYS.flatMap((re) => [...text.matchAll(re)].map((m) => Number(m[1])));
}

/** A trip's first and last dates and its number of days, as notes give them. */
export interface TripSpan {
  from: string;
  to: string;
  days: number;
}

function spanValues(language: string | undefined, span: TripSpan) {
  const format = new Intl.DateTimeFormat(resolveAiLanguage(language), { day: "numeric", month: "long", timeZone: "UTC" });
  const date = (iso: string) => format.format(new Date(`${iso}T00:00:00Z`));
  return { from: date(span.from), to: date(span.to), days: span.days, nights: Math.max(0, span.days - 1) };
}

/** The reply when nothing changes and it gave the trip another count, or a shorter trip nobody asked for. */
export function dayCountReply(language: string | undefined, span: TripSpan): string {
  return note(language, "dayCount", spanValues(language, span));
}

/** The reply when they take out the trip's first date: the trip starts a day later by its dates, which the page changes. */
export function startsLaterReply(language: string | undefined, span: TripSpan): string {
  const { from } = spanValues(language, { ...span, from: addIsoDays(span.from, 1) ?? span.from });
  const { to } = spanValues(language, span);
  return note(language, "startsLater", { from, to });
}

/** A reply that wanted more days than a trip may have: none were added, and what can be done instead. */
export function tripCapReply(language: string | undefined, max: number, days: number): string {
  return note(language, "tripCap", { max, room: Math.max(0, max - days) });
}

/** Appended when a change's reply gives the trip another count than its dates. */
export function dayCountNote(language: string | undefined, span: TripSpan): string {
  return note(language, "dayCountNote", spanValues(language, span));
}

// A reply that says the change is on every day of the trip: "all 13 days", "to every day", "in tutti i giorni", "para
// todos los días". What a place does every day ("open every day", "aperto tutti i giorni") says nothing of the change.
const ON_EVERY_DAY = new RegExp(
  `${start}(?:${[
    "all\\s+(?:(?:of\\s+)?(?:the|your)\\s+)?(?:other\\s+)?(?:\\d{1,2}\\s+)?days",
    "(?:to|for|on|across|in|changed|updated)\\s+every\\s+(?:single\\s+)?day|every\\s+(?:single\\s+)?day\\s+of\\s+(?:the|your)",
    "(?:en|a|para|de)\\s+todos\\s+los\\s+días|todos\\s+los\\s+días\\s+del?|los\\s+\\d{1,2}\\s+días",
    "(?:in|a|per|da|di)\\s+tutti\\s+i\\s+giorni|tutti\\s+i\\s+(?:\\d{1,2}\\s+)?giorni\\s+del|tutti\\s+e\\s+\\d{1,2}\\s+i\\s+giorni",
    "(?:em|a|para|de)\\s+todos\\s+os\\s+dias|todos\\s+os\\s+(?:\\d{1,2}\\s+)?dias\\s+d[aeo]|os\\s+\\d{1,2}\\s+dias",
  ].join("|")})${end}`,
  "iu"
);

/** Does this reply say the change is on every day of the trip? */
export function claimsEveryDay(text: string | null | undefined): boolean {
  return !!text && ON_EVERY_DAY.test(text);
}

/** Appended when a change concerned more days than could be prepared in time. */
export function daysLeftNote(language: string | undefined, days: number[]): string {
  return note(language, "daysLeft", { list: days.join(", ") });
}

/** Appended when a longer trip got some of its new days but not the last ones in time. */
export function daysNotAddedNote(language: string | undefined, days: number[]): string {
  return note(language, "daysNotAdded", { count: days.length, list: days.join(", ") });
}

/**
 * Appended when a changed day still plans something outside the hours around
 * an arrival or a departure, after the model was asked to fix it.
 */
/**
 * What holding a changed day to the traveller's times did, one note each (lib/ai/assistant/travel-times.ts
 * fitTravelTimes): what moved after the arrival or the ride, what was cut to end before they set off, what came out.
 */
export function travelTimesFitNotes(
  language: string | undefined,
  fit: { day: number; arrives?: string; leaves?: string; from: string | null; until: string | null; journey?: true; moved: string[]; shortened: string[]; left: string[] },
): string[] {
  const day = String(fit.day);
  const notes: string[] = [];
  if (fit.moved.length > 0) {
    const names = fit.moved.join(", ");
    notes.push(
      fit.journey
        ? note(language, "travelTimesMovedBetween", { day, leaves: String(fit.leaves), arrives: String(fit.arrives), from: String(fit.from), names })
        : note(language, "travelTimesMoved", { day, arrives: String(fit.arrives), from: String(fit.from), names }),
    );
  }
  if (fit.shortened.length > 0) {
    notes.push(note(language, "travelTimesShortened", { day, leaves: String(fit.leaves), until: String(fit.until), names: fit.shortened.join(", ") }));
  }
  if (fit.left.length > 0) notes.push(note(language, "travelTimesLeftOut", { day, names: fit.left.join(", "), count: fit.left.length }));
  return notes;
}

/** Appended when a changed day's stop for the sunset moved to that day's sunset (lib/ai/assistant/sunset-edits.ts). */
export function sunsetMovedNote(language: string | undefined, move: { day: number; name: string; sunset: string; start: string }): string {
  return note(language, "sunsetMoved", { day: String(move.day), name: move.name, sunset: move.sunset, start: move.start });
}

/** Appended for each visit on a changed day kept inside its place's hours, or left outside them (hours-edits.ts). */
export function hoursNote(language: string | undefined, change: HoursChange): string {
  const values = {
    day: String(change.day),
    name: change.name,
    start: change.start,
    open: change.open,
    close: change.close,
    // Said only when the visit was planned after the last entry, the reason a place still open turned it away.
    last: change.last ?? "none",
    other: change.with ?? "",
    sunset: change.sunset ?? "",
  };
  if (change.done === "opens") return note(language, "hoursOpens", values);
  if (change.done === "swapped") return note(language, change.sunset ? "hoursSwappedSunset" : "hoursSwapped", values);
  if (change.done === "shortened") return note(language, change.sunset ? "hoursShortenedSunset" : "hoursShortened", values);
  return note(language, change.sunset ? "hoursLeftSunset" : "hoursLeft", values);
}

export function travelTimesNote(
  language: string | undefined,
  v: { day: number; arrives?: string; leaves?: string; from: string | null; until: string | null; journey?: true; names: string[] },
): string {
  const names = v.names.join(", ");
  const day = String(v.day);
  if (v.journey) {
    return note(language, "travelTimesBetween", { day, leaves: String(v.leaves), arrives: String(v.arrives), until: String(v.until), from: String(v.from), names });
  }
  if (v.leaves) return note(language, "travelTimesLeaves", { day, leaves: v.leaves, until: String(v.until), names });
  if (v.from !== null && v.from >= "22:00") return note(language, "travelTimesLate", { day, arrives: String(v.arrives), names });
  return note(language, "travelTimesArrives", { day, arrives: String(v.arrives), from: String(v.from), names });
}

/**
 * The trip page's answer when an editor asked for more days: they move the
 * trip's dates, which stay with the owner. The days made anyway are listed as
 * ideas: "Here are some ideas for Day 4 and Day 5" was followed by none.
 */
export function ownerAddsDaysReply(language: string | undefined, days: number, ideas: string[]): string {
  const list = ideas.map((idea) => `\n- ${idea}`).join("");
  const reply = note(language, "ownerAddsDays", { days });
  return list ? `${reply} ${note(language, "ownerAddsDaysIdeas", { list })}` : reply;
}

/**
 * Follows a trip-page reply that talks as if a change waiting for the button
 * were already saved. The reply comes first: it is the answer. It travels
 * beside the reply (pendingNote), and the chat shows it only while that change
 * waits: once applied, cancelled or followed by another reply it would be wrong.
 */
export function pendingChangeNote(language: string | undefined, buttonLabel: string): string {
  return note(language, "pendingChangeNote", { button: buttonLabel });
}

/**
 * Stands in for an announced total that never came: what the plan's
 * activities add up to, in the currency the traveller sees.
 */
export function planCostsReply(language: string | undefined, costs: Total): string {
  return note(language, "planCosts", { amount: totalShown(language, costs) });
}

type Total = { currency: string; total: number; shown?: { currency: string; total: number } };

const totalShown = (language: string | undefined, costs: Total): string => {
  const shown = costs.shown ?? costs;
  return `${new Intl.NumberFormat(resolveAiLanguage(language)).format(shown.total)} ${shown.currency}`;
};

/** After a change made to spend less: what the plan's activities come to now, and before it when that was another sum. */
export function costsNowReply(language: string | undefined, before: Total | null | undefined, after: Total): string {
  const [was, now] = [before ? totalShown(language, before) : "", totalShown(language, after)];
  return was && was !== now ? note(language, "costsNow", { before: was, after: now }) : planCostsReply(language, after);
}

/** Beside the plan's sum: it is still more than the most they said they'd spend (budget-limit.ts). */
export function overLimitReply(language: string | undefined, limit: { amount: number; currency: string }): string {
  return note(language, "overLimit", { limit: totalShown(language, { currency: limit.currency, total: limit.amount }) });
}

// Asking for something to go: "remove", "take out", "instead", "quita", "togli"…
const REMOVAL_ASK = new RegExp(
  `${start}${words(
    REMOVE + "|removing|take\\s+out|delete|drop|skip|cut|get\\s+rid|without|replace|replacing|instead|swap|no\\s+more|quita|quite|quitar|elimina|elimine|eliminar|borra|borre|sin|en\\s+vez|en\\s+lugar|sustituye|sustituya|cambia|cambie|togli|tolga|togliere|rimuovi|rimuova|cancella|cancelli|senza|invece|sostituisci|sostituisca|tira|tire|tirar|retire|retirar|remova|exclua|apaga|apague|sem|em\\s+vez|troca|troque|substitua"
  )}${end}`,
  "iu"
);

// Saying what must stay is not asking for it to go: "não substitua o jantar",
// "don't replace the dinner", "sin quitar nada", "senza togliere niente".
const KEPT = new RegExp(
  `${start}${words("don['’]?t|do\\s+not|never|without|não|nao|nunca|sem|no|sin|non|mai|senza")}\\s+(?:[${L}'’]+\\s+){0,3}?${words(
    REMOVE + "|removing|take\\s+out|taking\\s+out|delete|deleting|drop|dropping|cut|cutting|replace|replacing|swap|swapping|skip|skipping|lose|losing|touch|touching|change|changing|quites|quitar|quitando|elimines|eliminar|borres|borrar|sustituyas|sustituir|reemplaces|reemplazar|cambies|cambiar|saques|sacar|toques|tocar|togliere|togli|togliendo|rimuovere|rimuovi|eliminare|elimina|cancellare|cancella|sostituire|sostituisci|cambiare|cambia|toccare|tocca|remova|remover|removendo|retire|retirar|tire|tirar|exclua|excluir|apague|apagar|substitua|substituir|troque|trocar|elimine|mexa|mexer|mude|mudar"
  )}${end}`,
  "giu"
);

// Saying how to plan it is not asking for something to go: "cluster it by areas
// instead of jumping around", "en vez de ir de un lado a otro".
const HOW_TO_PLAN = new RegExp(
  `${start}${words("instead\\s+of|en\\s+vez\\s+de|en\\s+lugar\\s+de|invece\\s+di|em\\s+vez\\s+de|ao\\s+inv[eé]s\\s+de")}\\s+(?:[${L}'’]+\\s+){0,3}?${words(
    "around|back\\s+and\\s+forth|all\\s+over|from\\s+place\\s+to\\s+place|de\\s+un\\s+lado\\s+(?:a|para)\\s+otro|de\\s+un\\s+sitio\\s+a\\s+otro|avanti\\s+e\\s+indietro|da\\s+una\\s+parte\\s+all['’]altra|qua\\s+e\\s+l[aà]|de\\s+um\\s+lado\\s+(?:pro|pra|para\\s+o)\\s+outro|indo\\s+e\\s+voltando"
  )}${end}`,
  "giu"
);

/** Does the traveller's message ask for something to be taken out or swapped? */
export function asksToRemove(message: string | null | undefined): boolean {
  return REMOVAL_ASK.test((message ?? "").replace(KEPT, " ").replace(HOW_TO_PLAN, " "));
}

// Asking for something to go for good: "remove", "take out", "quita", "togli"…
// A swap ("replace them with Seoul sights", "instead") changes what a day holds.
const TAKE_OUT = new RegExp(
  `${start}${words(
    REMOVE + "|removing|take\\s+out|delete|drop|skip|cut|get\\s+rid|no\\s+more|quita|quite|quitar|elimina|elimine|eliminar|borra|borre|togli|tolga|togliere|rimuovi|rimuova|cancella|cancelli|tira|tire|tirar|retire|retirar|remova|exclua|apaga|apague"
  )}${end}`,
  "iu"
);

/** Does the traveller's message ask for something to go for good, not for a swap? */
export function asksToTakeOut(message: string | null | undefined): boolean {
  return TAKE_OUT.test((message ?? "").replace(KEPT, " ").replace(HOW_TO_PLAN, " "));
}

/**
 * Names the activities a change takes out when the traveller only asked to
 * add or adjust: "add a Jameson tour" quietly replaced a Guinness visit.
 */
export function takesOutNote(language: string | undefined, names: string[]): string {
  const list = names.slice(0, 4).join(", ") + (names.length > 4 ? ", …" : "");
  return note(language, "takesOut", { list });
}

/** Stands in for an announced list or summary that never came. */
export function missingAnswerReply(language: string | undefined): string {
  return note(language, "missingAnswer");
}

/**
 * The trip assistant's reply as the user may read it: no card or words that
 * show a change as done, no claim of a memory, and the server's action, not the
 * model's. Changes `reply` in place; says whether its words were replaced, and
 * the note about a change waiting for its button.
 */
export async function honestReply(
  reply: StructuredAssistantResponse,
  turn: {
    action: StructuredAssistantResponse["action"];
    /** The edit engine's own words, when they are the reply. */
    engineReply: string | null;
    language: SupportedLanguage;
  }
): Promise<{ guarded: boolean; pendingNote?: string }> {
  const { action, engineReply, language } = turn;
  // Cards that show a change as done ("Activity Replaced", "Added") never
  // reach the reply: nothing is saved on this turn, and the confirm card
  // already shows the before and after. The model writes such cards too, so
  // whatever it produces is filtered.
  const CHANGE_CARDS = new Set(["activity_replacement", "activity_added", "activity_suggestion", "confirmation"]);
  if (Array.isArray(reply.cards)) {
    reply.cards = reply.cards.filter(
      (c) => !CHANGE_CARDS.has((c as { type?: string })?.type ?? "")
    );
  }

  // The words as well as the cards. Nothing was saved on this turn, so the
  // reply may not say otherwise, whatever the prompt got out of the model
  // (the prompt rule alone doesn't hold). lib/ai/assistant/honesty.ts.
  // "Noted" and "recorded" claim a memory this assistant does not have:
  // only the last few messages come back with the next prompt.
  let guarded = false;
  let pendingNote: string | undefined;
  // "Here's the proposal" is true of a prepared change, so it counts only
  // when there is none. This is the trip page, where "ready to save" can only
  // mean a change.
  const claimedChange =
    claimsItineraryChange(reply.summary) ||
    (!action && (announcesProposal(reply.summary) || handsOverOnSavedTrip(reply.summary)));
  if (claimedChange || claimsToRemember(reply.summary)) {
    console.warn(
      `[AI Assistant] honesty guard replaced a ${claimedChange ? "change" : "memory"} claim (${action ? "change pending" : "nothing prepared"}): "${String(reply.summary).slice(0, 120)}"`
    );
    // The engine's words are the answer and say what each day gets: they
    // stay, and the truth about the button follows them, just above it.
    // Put first, it read "Not saved yet: … Absolutely! I've extended…".
    // Other words become "I've prepared this change", true before and after
    // the button.
    if (action) {
      reply.summary = engineReply !== null && claimedChange ? engineReply : preparedChangeReply(language);
      pendingNote = pendingChangeNote(language, await applyButtonLabel(language));
    } else {
      reply.summary = claimedChange ? nothingChangedReply(language) : nothingKeptReply(language);
    }
    guarded = true;
  }

  // The action metadata is the SERVER's, unconditionally — including when
  // the server did nothing, in which case it is `undefined` and the model's
  // own claim is discarded.
  //
  // This assignment used to sit behind `if (<the change's card>) ... else if
  // (action)`, so whenever neither existed the model's invented action
  // survived into the response and the saved history. That is how 12
  // "remove_activity ... applied: true" records exist for an intent that has
  // no handler in this file at all: the user asked, nothing ran, and the
  // model filled in the blank from the prompt's own example.
  //
  // Structural actions (add_day / apply_draft) carry no chat card — their
  // confirm-first UI is the client's PendingChange card — but their metadata
  // must still ride the message: it drives the badge and the history.
  reply.action = action;

  return { guarded, pendingNote };
}
