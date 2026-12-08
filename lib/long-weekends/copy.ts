import type { DateWords } from "./format";

/**
 * The words of each long-weekend page, in the one language the page is written in. Each page is about one country's
 * holidays, so it has no translations: it reads the same whichever language the visitor's address carries.
 */
export interface PageCopy {
  /** The document's language, for <html lang> inside the page's own block. */
  lang: string;
  dates: DateWords;
  /** "a, b e c". */
  list: (items: string[]) => string;
  /** The country's name, as the other pages in this language link to it. */
  place: string;
  title: string;
  description: string;
  breadcrumb: string;
  h1: string;
  /** Under the heading: how many holidays the year has, and how many fall on a working day. */
  intro: (holidays: number, onWorkdays: number) => string;
  /** A line under the intro, where the dates need one. */
  note?: string;
  leaveQuestion: string;
  fewer: string;
  more: string;
  leave: (n: number) => string;
  daysOff: (n: number) => string;
  /** "Con 5 giorni di ferie: 18 giorni liberi". */
  planResult: (leave: string, daysOff: string) => string;
  /** When the leave buys no run at all. */
  planNone: string;
  /** The leave days a run takes: "Prendi 4–5 gen". */
  take: (days: string) => string;
  noLeave: string;
  readyMadeTitle: string;
  planTrip: string;
  planTripFor: (range: string) => string;
  stretchesTitle: string;
  stretchesIntro: string;
  columns: { leave: string; daysOff: string; dates: string };
  holidaysTitle: string;
  /** Beside a holiday that falls on a Saturday or Sunday. */
  onWeekend: string;
  /** Beside a holiday of the chosen place's own, named: "in Scotland". Not "only": others may have it too. */
  regional: (place: string) => string;
  /** Beside a town's own day where the page's places also have a region's days: "feriado municipal". */
  local?: string;
  /** Under the place picker, the link to where the chosen place's own days come from: "Fonte per Milano". */
  regionSource?: (place: string) => string;
  /** Beside a day many but not all get off. */
  optionalNote: string;
  regionLabel: string;
  /** The region choice that keeps to the national days. */
  noRegion: string;
  optionalLabel: string;
  share: string;
  shareText: (summary: string) => string;
  copied: string;
  monthGuide: (month: string) => string;
  /** Before the links to the other countries' pages in the same language. */
  otherPlaces: string;
  source: string;
  updated: string;
}

/** "a, b and c", the word chosen by what follows it where the language asks for that. */
const and = (word: string | ((next: string) => string), oxford = false) => (items: string[]) => {
  if (items.length <= 1) return items.join("");
  const last = items[items.length - 1];
  const joiner = typeof word === "string" ? word : word(last);
  return `${items.slice(0, -1).join(", ")}${oxford && items.length > 2 ? "," : ""} ${joiner} ${last}`;
};

/** Italian writes "ed" before a word that starts with e: "Capodanno ed Epifania". */
const itAnd = (next: string) => (/^[eèé]/i.test(next) ? "ed" : "e");

/** Spanish writes "e" before an i sound, "y" before "hie": "Constitución e Inmaculada", "nieve y hielo". */
const esAnd = (next: string) => (/^h?[ií](?![aeoáéó])/i.test(next) ? "e" : "y");

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other).replace("#", String(n));

/** "all of them" when every one is counted, else "7 of them". */
const ofThem = (n: number, total: number) => (n === total ? "all of them" : `${n} of them`);

// A lone day's weekday in full: "mar" would read as March.
const IT_WEEKDAYS_LONG = ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"];

const IT_DATES: DateWords = {
  weekdays: IT_WEEKDAYS_LONG,
  weekdaysLong: IT_WEEKDAYS_LONG,
  months: ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"],
  monthsLong: ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"],
  order: "dm",
  long: (weekday, day, month) => `${weekday} ${day} ${month}`,
  withYear: (day, month, year) => `${day} ${month} ${year}`,
};

// A lone day's weekday in full: "mar" would read as March.
const ES_WEEKDAYS_LONG = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

const ES_DATES: DateWords = {
  weekdays: ES_WEEKDAYS_LONG,
  weekdaysLong: ES_WEEKDAYS_LONG,
  months: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"],
  monthsLong: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
  order: "dm",
  long: (weekday, day, month) => `${weekday} ${day} de ${month}`,
  withYear: (day, month, year) => `${day} de ${month} de ${year}`,
};

const PT_DATES: DateWords = {
  weekdays: ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"],
  weekdaysLong: ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"],
  months: ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"],
  monthsLong: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
  order: "dm",
  long: (weekday, day, month) => `${weekday}, ${day} de ${month}`,
  withYear: (day, month, year) => `${day} de ${month} de ${year}`,
};

const EN_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const EN_WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EN_MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const US_DATES: DateWords = {
  weekdays: EN_WEEKDAYS,
  weekdaysLong: EN_WEEKDAYS_LONG,
  months: EN_MONTHS,
  monthsLong: EN_MONTHS_LONG,
  order: "md",
  long: (weekday, day, month) => `${weekday}, ${month} ${day}`,
  withYear: (day, month, year) => `${month} ${day}, ${year}`,
};

const UK_DATES: DateWords = {
  weekdays: EN_WEEKDAYS,
  weekdaysLong: EN_WEEKDAYS_LONG,
  months: EN_MONTHS,
  monthsLong: EN_MONTHS_LONG,
  order: "dm",
  long: (weekday, day, month) => `${weekday} ${day} ${month}`,
  withYear: (day, month, year) => `${day} ${month} ${year}`,
};

const ITALY: PageCopy = {
  lang: "it-IT",
  dates: IT_DATES,
  list: and(itAnd),
  place: "Italia",
  title: "Ponti 2027: le date e i giorni di ferie da prendere",
  description:
    "Tutti i ponti del 2027 in Italia, con le date e i giorni di ferie da prendere. Dicci quanti giorni hai: ti mostriamo come avere più giorni liberi.",
  breadcrumb: "Ponti 2027",
  h1: "Ponti 2027",
  intro: (holidays, onWorkdays) =>
    `Nel 2027 l'Italia ha ${holidays} festività nazionali e ${onWorkdays} cadono in un giorno feriale. Scegli la tua città per aggiungere la festa del patrono e vedere tutti i tuoi ponti.`,
  note: "La festa del patrono non la stabilisce la legge, tranne a Roma: la prevedono i contratti di lavoro, quindi controlla il tuo. Le date vengono dai Comuni.",
  leaveQuestion: "Quanti giorni di ferie vuoi usare per i ponti?",
  fewer: "Un giorno in meno",
  more: "Un giorno in più",
  leave: (n) => plural(n, "# giorno di ferie", "# giorni di ferie"),
  daysOff: (n) => plural(n, "# giorno libero", "# giorni liberi"),
  planResult: (leave, daysOff) => `Con ${leave}: ${daysOff}`,
  planNone: "Con così pochi giorni di ferie non c'è un ponte da fare: prova con uno in più.",
  take: (days) => `Prendi ${days}`,
  noLeave: "Senza ferie",
  readyMadeTitle: "Weekend lunghi senza prendere ferie",
  planTrip: "Pianifica il viaggio",
  planTripFor: (range) => `Pianifica un viaggio per ${range}`,
  stretchesTitle: "Tutti i ponti del 2027",
  stretchesIntro: "Per ogni festività, quanti giorni liberi ottieni a seconda dei giorni di ferie che prendi.",
  columns: { leave: "Ferie", daysOff: "Giorni liberi", dates: "Date" },
  holidaysTitle: "Le festività del 2027",
  onWeekend: "nel weekend",
  regional: (place) => `a ${place}`,
  regionSource: (place) => `Fonte per ${place}`,
  optionalNote: "non per tutti",
  regionLabel: "Festa del patrono",
  noRegion: "Nessuna",
  optionalLabel: "Conta anche i giorni che non tutti hanno liberi",
  share: "Mandalo a chi parte con te",
  shareText: (summary) => `${summary}. I ponti del 2027:`,
  copied: "Link copiato",
  monthGuide: (month) => `Dove andare a ${month}`,
  otherPlaces: "In altri paesi",
  source: "Fonte",
  updated: "Date controllate il",
};

const SPAIN: PageCopy = {
  lang: "es-ES",
  dates: ES_DATES,
  list: and(esAnd),
  place: "España",
  title: "Puentes 2027 en España: fechas y días que pedir",
  description:
    "Todos los puentes de 2027 en España, por comunidad autónoma, y los días de vacaciones que conviene pedir. Dinos cuántos días tienes y te damos el mejor plan.",
  breadcrumb: "Puentes 2027",
  h1: "Puentes 2027 en España",
  intro: (holidays, onWorkdays) =>
    `En 2027 España tiene ${holidays} festivos nacionales y ${onWorkdays} caen en día laborable. Elige tu ciudad o tu comunidad para sumar sus festivos y ver todos tus puentes.`,
  note: "Cada municipio tiene además dos fiestas locales: aquí están las de las ciudades más grandes que ya las han publicado, del boletín oficial o del ayuntamiento. Si tu ciudad no está, elige tu comunidad.",
  leaveQuestion: "¿Cuántos días de vacaciones quieres usar en puentes?",
  fewer: "Un día menos",
  more: "Un día más",
  leave: (n) => plural(n, "# día de vacaciones", "# días de vacaciones"),
  daysOff: (n) => plural(n, "# día libre", "# días libres"),
  planResult: (leave, daysOff) => `Con ${leave}: ${daysOff}`,
  planNone: "Con tan pocos días no sale ningún puente: prueba con uno más.",
  take: (days) => `Pide ${days}`,
  noLeave: "Sin pedir días",
  readyMadeTitle: "Fines de semana largos sin pedir días",
  planTrip: "Planifica el viaje",
  planTripFor: (range) => `Planifica un viaje para ${range}`,
  stretchesTitle: "Todos los puentes de 2027",
  stretchesIntro: "Para cada festivo, cuántos días libres consigues según los días de vacaciones que pidas.",
  columns: { leave: "Vacaciones", daysOff: "Días libres", dates: "Fechas" },
  holidaysTitle: "Los festivos de 2027",
  onWeekend: "en fin de semana",
  regional: () => "festivo autonómico",
  local: "festivo local",
  regionSource: (place) => `Fuente: ${place}`,
  optionalNote: "no para todos",
  regionLabel: "Dónde trabajas",
  noRegion: "Solo festivos nacionales",
  optionalLabel: "Contar también los días que no todos tienen libres",
  share: "Envíaselo a quien viaja contigo",
  shareText: (summary) => `${summary}. Los puentes de 2027:`,
  copied: "Enlace copiado",
  monthGuide: (month) => `Adónde ir en ${month}`,
  otherPlaces: "En otros países",
  source: "Fuente",
  updated: "Fechas comprobadas el",
};

const PORTUGAL: PageCopy = {
  lang: "pt-PT",
  dates: PT_DATES,
  list: and("e"),
  place: "Portugal",
  title: "Pontes 2027 em Portugal: datas e dias de férias a tirar",
  description:
    "Todas as pontes de 2027 em Portugal, com as datas e os dias de férias a tirar. Diga quantos dias tem e mostramos como ter mais dias livres.",
  breadcrumb: "Pontes 2027",
  h1: "Pontes 2027 em Portugal",
  intro: (holidays, onWorkdays) =>
    `Em 2027 Portugal tem ${holidays} feriados nacionais e ${onWorkdays} calham em dia útil. Aqui estão todas as pontes que dão e a melhor forma de usar as suas férias. Escolha onde trabalha para juntar o feriado municipal do seu concelho e, na Madeira e nos Açores, os feriados regionais.`,
  note: "O feriado municipal não é obrigatório por lei: aplica-se quando a convenção coletiva ou o contrato de trabalho o prevê, por isso confirme o seu. As datas vêm das câmaras municipais e, na Madeira e nos Açores, dos decretos regionais.",
  leaveQuestion: "Quantos dias de férias quer usar em pontes?",
  fewer: "Menos um dia",
  more: "Mais um dia",
  leave: (n) => plural(n, "# dia de férias", "# dias de férias"),
  daysOff: (n) => plural(n, "# dia livre", "# dias livres"),
  planResult: (leave, daysOff) => `Com ${leave}: ${daysOff}`,
  planNone: "Com tão poucos dias não há ponte a fazer: experimente com mais um.",
  take: (days) => `Tire ${days}`,
  noLeave: "Sem tirar férias",
  readyMadeTitle: "Fins de semana prolongados sem tirar férias",
  planTrip: "Planear a viagem",
  planTripFor: (range) => `Planear uma viagem para ${range}`,
  stretchesTitle: "Todas as pontes de 2027",
  stretchesIntro: "Para cada feriado, quantos dias livres consegue conforme os dias de férias que tirar.",
  columns: { leave: "Férias", daysOff: "Dias livres", dates: "Datas" },
  holidaysTitle: "Os feriados de 2027",
  onWeekend: "ao fim de semana",
  regional: () => "feriado regional",
  local: "feriado municipal",
  regionSource: (place) => `Fonte: ${place}`,
  optionalNote: "tolerância de ponto, não para todos",
  regionLabel: "Onde trabalha",
  noRegion: "Só feriados nacionais",
  optionalLabel: "Contar o Carnaval (tolerância de ponto)",
  share: "Envie a quem vai consigo",
  shareText: (summary) => `${summary}. As pontes de 2027:`,
  copied: "Link copiado",
  monthGuide: (month) => `Para onde ir em ${month}`,
  otherPlaces: "Noutros países",
  source: "Fonte",
  updated: "Datas verificadas a",
};

const BRAZIL: PageCopy = {
  lang: "pt-BR",
  dates: PT_DATES,
  list: and("e"),
  place: "Brasil",
  title: "Feriados prolongados 2027: datas e quando emendar",
  description:
    "Todos os feriados prolongados de 2027 no Brasil e os dias para emendar. Diga quantos dias de férias você tem e mostramos o melhor plano.",
  breadcrumb: "Feriados prolongados 2027",
  h1: "Feriados prolongados 2027",
  intro: (holidays, onWorkdays) =>
    `Em 2027 o Brasil tem ${holidays} feriados nacionais e ${onWorkdays} caem em dia útil. Veja todos os feriados prolongados e as emendas que valem a pena.`,
  note: "Os pontos facultativos de 2027 saem em portaria do governo federal no fim de dezembro. Até lá, seguimos os de 2026: Carnaval e Corpus Christi, como todo ano.",
  leaveQuestion: "Quantos dias de férias você quer usar para emendar feriados?",
  fewer: "Menos um dia",
  more: "Mais um dia",
  leave: (n) => plural(n, "# dia de férias", "# dias de férias"),
  daysOff: (n) => plural(n, "# dia de folga", "# dias de folga"),
  planResult: (leave, daysOff) => `Com ${leave}: ${daysOff}`,
  planNone: "Com tão poucos dias não dá para emendar nenhum feriado: tente com mais um.",
  take: (days) => `Tire ${days}`,
  noLeave: "Sem tirar férias",
  readyMadeTitle: "Feriados prolongados sem tirar férias",
  planTrip: "Planejar a viagem",
  planTripFor: (range) => `Planejar uma viagem para ${range}`,
  stretchesTitle: "Todos os feriados prolongados de 2027",
  stretchesIntro: "Para cada feriado, quantos dias de folga você consegue conforme os dias de férias que tirar.",
  columns: { leave: "Férias", daysOff: "Dias de folga", dates: "Datas" },
  holidaysTitle: "Os feriados de 2027",
  onWeekend: "no fim de semana",
  regional: (place) => `em ${place}`,
  optionalNote: "ponto facultativo",
  regionLabel: "Estado",
  noRegion: "Só feriados nacionais",
  optionalLabel: "Contar os pontos facultativos (Carnaval, Corpus Christi)",
  share: "Mande para quem vai viajar com você",
  shareText: (summary) => `${summary}. Os feriados prolongados de 2027:`,
  copied: "Link copiado",
  monthGuide: (month) => `Para onde ir em ${month}`,
  otherPlaces: "Em outros países",
  source: "Fonte",
  updated: "Datas conferidas em",
};

const UNITED_STATES: PageCopy = {
  lang: "en-US",
  dates: US_DATES,
  list: and("and", true),
  place: "United States",
  title: "Long Weekends 2027: Federal Holidays and PTO Days to Take",
  description:
    "Every long weekend of 2027 in the US, and the PTO days that turn federal holidays into longer breaks. Tell us how many days you have and get the best plan.",
  breadcrumb: "Long weekends 2027",
  h1: "Long weekends 2027",
  intro: (holidays, onWorkdays) =>
    `The US has ${holidays} federal holidays in 2027, ${ofThem(onWorkdays, holidays)} on a weekday once observed. Here is every long weekend they make, and the best way to spend your PTO. Private employers may give fewer.`,
  leaveQuestion: "How many PTO days do you want to use?",
  fewer: "One day fewer",
  more: "One day more",
  leave: (n) => plural(n, "# PTO day", "# PTO days"),
  daysOff: (n) => plural(n, "# day off", "# days off"),
  planResult: (leave, daysOff) => `With ${leave}: ${daysOff}`,
  planNone: "That's too few days to bridge a holiday this year: try one more.",
  take: (days) => `Take ${days}`,
  noLeave: "No PTO needed",
  readyMadeTitle: "Long weekends with no PTO",
  planTrip: "Plan the trip",
  planTripFor: (range) => `Plan a trip for ${range}`,
  stretchesTitle: "Every long weekend of 2027",
  stretchesIntro: "For each holiday, how many days off you get for the PTO you take.",
  columns: { leave: "PTO", daysOff: "Days off", dates: "Dates" },
  holidaysTitle: "2027 federal holidays",
  onWeekend: "on a weekend",
  regional: (place) => `in ${place}`,
  optionalNote: "not everyone gets it",
  regionLabel: "State",
  noRegion: "Federal holidays only",
  optionalLabel: "Count the day after Thanksgiving",
  share: "Send it to your travel crew",
  shareText: (summary) => `${summary}. The long weekends of 2027:`,
  copied: "Link copied",
  monthGuide: (month) => `Where to go in ${month}`,
  otherPlaces: "In other countries",
  source: "Source",
  updated: "Dates checked on",
};

const UNITED_KINGDOM: PageCopy = {
  lang: "en-GB",
  dates: UK_DATES,
  list: and("and"),
  place: "United Kingdom",
  title: "Bank Holidays 2027: Dates and Annual Leave to Book",
  description:
    "Every 2027 bank holiday in England, Wales, Scotland and Northern Ireland, and the days of annual leave that turn them into longer breaks.",
  breadcrumb: "Bank holidays 2027",
  h1: "Bank holidays 2027",
  intro: (holidays, onWorkdays) =>
    `England and Wales have ${holidays} bank holidays in 2027, ${ofThem(onWorkdays, holidays)} on a weekday once substitute days are counted. Choose Scotland or Northern Ireland for theirs, then see the best way to spend your annual leave.`,
  leaveQuestion: "How many days of annual leave do you want to use?",
  fewer: "One day fewer",
  more: "One day more",
  leave: (n) => plural(n, "# day of annual leave", "# days of annual leave"),
  daysOff: (n) => plural(n, "# day off", "# days off"),
  planResult: (leave, daysOff) => `With ${leave}: ${daysOff}`,
  planNone: "That's too few days to bridge a bank holiday this year: try one more.",
  take: (days) => `Book ${days}`,
  noLeave: "No leave needed",
  readyMadeTitle: "Long weekends with no leave",
  planTrip: "Plan the trip",
  planTripFor: (range) => `Plan a trip for ${range}`,
  stretchesTitle: "Every long weekend and break of 2027",
  stretchesIntro: "For each bank holiday, how many days off you get for the leave you book.",
  columns: { leave: "Leave", daysOff: "Days off", dates: "Dates" },
  holidaysTitle: "2027 bank holidays",
  onWeekend: "at the weekend",
  regional: (place) => `in ${place}`,
  optionalNote: "not everyone gets it",
  regionLabel: "Where you work",
  noRegion: "England and Wales",
  optionalLabel: "Count days not everyone gets off",
  share: "Send it to whoever you're travelling with",
  shareText: (summary) => `${summary}. The 2027 bank holidays:`,
  copied: "Link copied",
  monthGuide: (month) => `Where to go in ${month}`,
  otherPlaces: "In other countries",
  source: "Source",
  updated: "Dates checked on",
};

const INDIA: PageCopy = {
  lang: "en-IN",
  dates: UK_DATES,
  list: and("and"),
  place: "India",
  title: "Long Weekends 2027 in India: Holiday List and Leave Plan",
  description:
    "Every long weekend of 2027 in India, and the days of leave that turn its holidays into longer breaks. Tell us how many days you have and get the best plan.",
  breadcrumb: "Long weekends 2027 in India",
  h1: "Long weekends 2027 in India",
  intro: (holidays, onWorkdays) =>
    `Central government offices in India have ${holidays} days of compulsory holidays in 2027, ${ofThem(onWorkdays, holidays)} on a weekday. Here is every long weekend they make, and the best way to spend your leave. Offices in each state add three more: choose Delhi or Uttarakhand to count theirs.`,
  note: "Independence Day and Milad-un-Nabi share Sunday 15 August, so the 14 holidays take 13 days. Counted for a Monday-to-Friday week, as in central government offices. Id-ul-Fitr, Id-ul-Zuha, Muharram and Milad-un-Nabi follow the moon and may move at short notice; where a state marks Diwali the day before, offices there close on Thursday 28 October instead. States and private employers set their own lists.",
  leaveQuestion: "How many days of leave do you want to use?",
  fewer: "One day fewer",
  more: "One day more",
  leave: (n) => plural(n, "# day of leave", "# days of leave"),
  daysOff: (n) => plural(n, "# day off", "# days off"),
  planResult: (leave, daysOff) => `With ${leave}: ${daysOff}`,
  planNone: "That's too few days to bridge a holiday this year: try one more.",
  take: (days) => `Take ${days}`,
  noLeave: "No leave needed",
  readyMadeTitle: "Long weekends with no leave",
  planTrip: "Plan the trip",
  planTripFor: (range) => `Plan a trip for ${range}`,
  stretchesTitle: "Every long weekend of 2027",
  stretchesIntro: "For each holiday, how many days off you get for the leave you take.",
  columns: { leave: "Leave", daysOff: "Days off", dates: "Dates" },
  holidaysTitle: "2027 holidays",
  onWeekend: "on a weekend",
  regional: (place) => `in ${place}`,
  regionSource: (place) => `Source for ${place}`,
  optionalNote: "not everyone gets it",
  regionLabel: "Where you work",
  noRegion: "Compulsory holidays only",
  optionalLabel: "Count days not everyone gets off",
  share: "Send it to your travel group",
  shareText: (summary) => `${summary}. The long weekends of 2027 in India:`,
  copied: "Link copied",
  monthGuide: (month) => `Where to go in ${month}`,
  otherPlaces: "In other countries",
  source: "Source",
  updated: "Dates checked on",
};

const MEXICO: PageCopy = {
  lang: "es-MX",
  dates: ES_DATES,
  list: and(esAnd),
  place: "México",
  title: "Puentes 2027 en México: días festivos y cómo alargarlos",
  description:
    "Todos los puentes de 2027 en México con los días de descanso obligatorio. Dinos cuántos días de vacaciones tienes y te mostramos cómo sumar más días libres.",
  breadcrumb: "Puentes 2027",
  h1: "Puentes 2027 en México",
  intro: (holidays, onWorkdays) =>
    `En 2027 México tiene ${holidays} días de descanso obligatorio y ${onWorkdays} caen entre semana. Aquí están todos los puentes que dan y la mejor forma de usar tus vacaciones.`,
  note: "Jueves y Viernes Santo y el 2 de noviembre no son de descanso obligatorio por ley, aunque muchos los tienen libres y los bancos cierran: marca la casilla de abajo para contarlos.",
  leaveQuestion: "¿Cuántos días de vacaciones quieres usar en puentes?",
  fewer: "Un día menos",
  more: "Un día más",
  leave: (n) => plural(n, "# día de vacaciones", "# días de vacaciones"),
  daysOff: (n) => plural(n, "# día libre", "# días libres"),
  planResult: (leave, daysOff) => `Con ${leave}: ${daysOff}`,
  planNone: "Con tan pocos días no sale ningún puente: prueba con uno más.",
  take: (days) => `Pide ${days}`,
  noLeave: "Sin pedir días",
  readyMadeTitle: "Fines de semana largos sin pedir días",
  planTrip: "Planea el viaje",
  planTripFor: (range) => `Planea un viaje para ${range}`,
  stretchesTitle: "Todos los puentes de 2027",
  stretchesIntro: "Para cada día festivo, cuántos días libres consigues según los días de vacaciones que pidas.",
  columns: { leave: "Vacaciones", daysOff: "Días libres", dates: "Fechas" },
  holidaysTitle: "Los días festivos de 2027",
  onWeekend: "en fin de semana",
  regional: (place) => `en ${place}`,
  optionalNote: "no obligatorio por ley",
  regionLabel: "Estado",
  noRegion: "Solo días de descanso obligatorio",
  optionalLabel: "Contar también los días que muchos tienen libres",
  share: "Mándaselo a quien viaja contigo",
  shareText: (summary) => `${summary}. Los puentes de 2027:`,
  copied: "Enlace copiado",
  monthGuide: (month) => `A dónde ir en ${month}`,
  otherPlaces: "En otros países",
  source: "Fuente",
  updated: "Fechas revisadas el",
};

// Argentina's page speaks as Argentina does: vos, "fin de semana largo", "día no laborable".
const ARGENTINA: PageCopy = {
  lang: "es-AR",
  dates: ES_DATES,
  list: and(esAnd),
  place: "Argentina",
  title: "Feriados 2027 en Argentina: los fines de semana largos",
  description:
    "Todos los feriados y fines de semana largos de 2027 en Argentina. Decinos cuántos días de vacaciones tenés y te mostramos cómo sumar más días libres.",
  breadcrumb: "Feriados 2027",
  h1: "Feriados 2027 en Argentina",
  intro: (holidays, onWorkdays) =>
    `En 2027 la Argentina tiene ${holidays} feriados nacionales y ${onWorkdays} caen en día hábil. Acá están todos los fines de semana largos que dan y la mejor forma de usar tus vacaciones.`,
  note: "Los días no laborables con fines turísticos de 2027 todavía no salieron por decreto, y el 20 de noviembre cae sábado: el Gobierno puede pasarlo al viernes 19 o al lunes 22. Actualizamos la página cuando se publiquen.",
  leaveQuestion: "¿Cuántos días de vacaciones querés usar?",
  fewer: "Un día menos",
  more: "Un día más",
  leave: (n) => plural(n, "# día de vacaciones", "# días de vacaciones"),
  daysOff: (n) => plural(n, "# día libre", "# días libres"),
  planResult: (leave, daysOff) => `Con ${leave}: ${daysOff}`,
  planNone: "Con tan pocos días no sale ningún fin de semana largo: probá con uno más.",
  take: (days) => `Pedí ${days}`,
  noLeave: "Sin pedir días",
  readyMadeTitle: "Fines de semana largos sin pedir días",
  planTrip: "Armá el viaje",
  planTripFor: (range) => `Armá un viaje para ${range}`,
  stretchesTitle: "Todos los fines de semana largos de 2027",
  stretchesIntro: "Para cada feriado, cuántos días libres conseguís según los días de vacaciones que pidas.",
  columns: { leave: "Vacaciones", daysOff: "Días libres", dates: "Fechas" },
  holidaysTitle: "Los feriados de 2027",
  onWeekend: "en fin de semana",
  regional: (place) => `en ${place}`,
  optionalNote: "día no laborable",
  regionLabel: "Provincia",
  noRegion: "Solo feriados nacionales",
  optionalLabel: "Contar también los días no laborables",
  share: "Mandáselo a quien viaja con vos",
  shareText: (summary) => `${summary}. Los fines de semana largos de 2027:`,
  copied: "Link copiado",
  monthGuide: (month) => `Adónde viajar en ${month}`,
  otherPlaces: "En otros países",
  source: "Fuente",
  updated: "Fechas revisadas el",
};

const COLOMBIA: PageCopy = {
  lang: "es-CO",
  dates: ES_DATES,
  list: and(esAnd),
  place: "Colombia",
  title: "Festivos 2027 en Colombia: los puentes y cómo alargarlos",
  description:
    "Todos los festivos y puentes de 2027 en Colombia. Dinos cuántos días de vacaciones tienes y te mostramos cómo sumar más días libres.",
  breadcrumb: "Festivos 2027",
  h1: "Festivos 2027 en Colombia",
  intro: (holidays, onWorkdays) =>
    `En 2027 Colombia tiene ${holidays} festivos y ${onWorkdays} caen entre semana. Aquí están todos los puentes que dan y la mejor forma de usar tus vacaciones.`,
  note: "Por la Ley Emiliani, la mayoría de los festivos se pasan al lunes: por eso hay tantos puentes. Desde 2026 hay uno más, el de la Virgen de Chiquinquirá, que en 2027 cae el lunes 12 de julio.",
  leaveQuestion: "¿Cuántos días de vacaciones quieres usar en puentes?",
  fewer: "Un día menos",
  more: "Un día más",
  leave: (n) => plural(n, "# día de vacaciones", "# días de vacaciones"),
  daysOff: (n) => plural(n, "# día libre", "# días libres"),
  planResult: (leave, daysOff) => `Con ${leave}: ${daysOff}`,
  planNone: "Con tan pocos días no sale ningún puente: prueba con uno más.",
  take: (days) => `Pide ${days}`,
  noLeave: "Sin pedir días",
  readyMadeTitle: "Puentes sin pedir días",
  planTrip: "Planea el viaje",
  planTripFor: (range) => `Planea un viaje para ${range}`,
  stretchesTitle: "Todos los puentes de 2027",
  stretchesIntro: "Para cada festivo, cuántos días libres consigues según los días de vacaciones que pidas.",
  columns: { leave: "Vacaciones", daysOff: "Días libres", dates: "Fechas" },
  holidaysTitle: "Los festivos de 2027",
  onWeekend: "en fin de semana",
  regional: (place) => `en ${place}`,
  optionalNote: "no para todos",
  regionLabel: "Departamento",
  noRegion: "Solo festivos nacionales",
  optionalLabel: "Contar también los días que no todos tienen libres",
  share: "Envíaselo a quien viaja contigo",
  shareText: (summary) => `${summary}. Los puentes festivos de 2027:`,
  copied: "Enlace copiado",
  monthGuide: (month) => `Adónde ir en ${month}`,
  otherPlaces: "En otros países",
  source: "Fuente",
  updated: "Fechas revisadas el",
};

const PERU: PageCopy = {
  lang: "es-PE",
  dates: ES_DATES,
  list: and(esAnd),
  place: "Perú",
  title: "Feriados 2027 en Perú: los feriados largos y cómo alargarlos",
  description:
    "Todos los feriados y feriados largos de 2027 en el Perú. Dinos cuántos días de vacaciones tienes y te mostramos cómo sumar más días libres.",
  breadcrumb: "Feriados 2027",
  h1: "Feriados 2027 en Perú",
  intro: (holidays, onWorkdays) =>
    `En 2027 el Perú tiene ${holidays} feriados nacionales y ${onWorkdays} caen entre semana. Aquí están todos los feriados largos que dan y la mejor forma de usar tus vacaciones.`,
  note: "Los días no laborables de 2027 todavía no salieron por decreto, y el plan del Gobierno de pasar algunos feriados al lunes aún no es ley: por ahora cada feriado se queda en su fecha, aunque caiga en fin de semana. Actualizamos la página cuando se publiquen.",
  leaveQuestion: "¿Cuántos días de vacaciones quieres usar en feriados largos?",
  fewer: "Un día menos",
  more: "Un día más",
  leave: (n) => plural(n, "# día de vacaciones", "# días de vacaciones"),
  daysOff: (n) => plural(n, "# día libre", "# días libres"),
  planResult: (leave, daysOff) => `Con ${leave}: ${daysOff}`,
  planNone: "Con tan pocos días no sale ningún feriado largo: prueba con uno más.",
  take: (days) => `Pide ${days}`,
  noLeave: "Sin pedir días",
  readyMadeTitle: "Feriados largos sin pedir días",
  planTrip: "Planea el viaje",
  planTripFor: (range) => `Planea un viaje para ${range}`,
  stretchesTitle: "Todos los feriados largos de 2027",
  stretchesIntro: "Para cada feriado, cuántos días libres consigues según los días de vacaciones que pidas.",
  columns: { leave: "Vacaciones", daysOff: "Días libres", dates: "Fechas" },
  holidaysTitle: "Los feriados de 2027",
  onWeekend: "en fin de semana",
  regional: (place) => `en ${place}`,
  optionalNote: "día no laborable",
  regionLabel: "Región",
  noRegion: "Solo feriados nacionales",
  optionalLabel: "Contar también los días no laborables",
  share: "Envíaselo a quien viaja contigo",
  shareText: (summary) => `${summary}. Los feriados largos de 2027:`,
  copied: "Enlace copiado",
  monthGuide: (month) => `Adónde viajar en ${month}`,
  otherPlaces: "En otros países",
  source: "Fuente",
  updated: "Fechas revisadas el",
};

const CANADA: PageCopy = {
  lang: "en-CA",
  dates: US_DATES,
  list: and("and"),
  place: "Canada",
  title: "Long Weekends 2027 in Canada: Stat Holidays by Province",
  description:
    "Every 2027 statutory holiday and long weekend in each Canadian province and territory, and the vacation days that turn them into longer breaks.",
  breadcrumb: "Long weekends 2027 in Canada",
  h1: "Long weekends 2027 in Canada",
  intro: (holidays, onWorkdays) =>
    `Ontario has ${holidays} statutory holidays in 2027, ${ofThem(onWorkdays, holidays)} on a weekday. Choose your province or territory for its own, then see the best way to spend your vacation days.`,
  note: "Statutory holidays only, for a Monday-to-Friday week. Christmas and New Year's Day 2028 fall on a Saturday: most provinces then give another day off, set with your employer, which the plan can't count; in Manitoba it's the Monday after. Ontario's Civic Holiday on August 2 isn't a statutory holiday, though many employers give it. Federally regulated workplaces (banks, airlines, telecoms) follow the Canada Labour Code instead. Yukon isn't listed yet.",
  leaveQuestion: "How many vacation days do you want to use?",
  fewer: "One day fewer",
  more: "One day more",
  leave: (n) => plural(n, "# vacation day", "# vacation days"),
  daysOff: (n) => plural(n, "# day off", "# days off"),
  planResult: (leave, daysOff) => `With ${leave}: ${daysOff}`,
  planNone: "That's too few days to bridge a holiday this year: try one more.",
  take: (days) => `Take ${days}`,
  noLeave: "No vacation days needed",
  readyMadeTitle: "Long weekends with no vacation days",
  planTrip: "Plan the trip",
  planTripFor: (range) => `Plan a trip for ${range}`,
  stretchesTitle: "Every long weekend of 2027",
  stretchesIntro: "For each holiday, how many days off you get for the vacation days you take.",
  columns: { leave: "Vacation", daysOff: "Days off", dates: "Dates" },
  holidaysTitle: "2027 statutory holidays",
  onWeekend: "on a weekend",
  regional: (place) => `in ${place}`,
  regionSource: (place) => `Source for ${place}`,
  optionalNote: "not everyone gets it",
  regionLabel: "Where you work",
  noRegion: "National holidays only",
  optionalLabel: "Count days not everyone gets off",
  share: "Send it to whoever you're travelling with",
  shareText: (summary) => `${summary}. The long weekends of 2027 in Canada:`,
  copied: "Link copied",
  monthGuide: (month) => `Where to go in ${month}`,
  otherPlaces: "In other countries",
  source: "Source",
  updated: "Dates checked on",
};

const AUSTRALIA: PageCopy = {
  lang: "en-AU",
  dates: UK_DATES,
  list: and("and"),
  place: "Australia",
  title: "Long Weekends 2027 in Australia: Public Holidays by State",
  description:
    "Every 2027 public holiday and long weekend in each Australian state and territory, and the days of annual leave that turn them into longer breaks.",
  breadcrumb: "Long weekends 2027 in Australia",
  h1: "Long weekends 2027 in Australia",
  intro: (holidays, onWorkdays) =>
    `New South Wales has ${holidays} public holidays in 2027, ${ofThem(onWorkdays, holidays)} on a weekday once additional days are counted. Choose your state or territory for its own, then see the best way to spend your annual leave.`,
  note: "Melbourne Cup Day counts for Victoria, though some country councils swap it for a local show day. Brisbane's Ekka, Tasmania's and the Northern Territory's regional show days and Victoria's Friday before the AFL Grand Final, whose 2027 date isn't set yet, aren't counted. Counted for a Monday-to-Friday week.",
  leaveQuestion: "How many days of annual leave do you want to use?",
  fewer: "One day fewer",
  more: "One day more",
  leave: (n) => plural(n, "# day of annual leave", "# days of annual leave"),
  daysOff: (n) => plural(n, "# day off", "# days off"),
  planResult: (leave, daysOff) => `With ${leave}: ${daysOff}`,
  planNone: "That's too few days to bridge a public holiday this year: try one more.",
  take: (days) => `Take ${days}`,
  noLeave: "No leave needed",
  readyMadeTitle: "Long weekends with no leave",
  planTrip: "Plan the trip",
  planTripFor: (range) => `Plan a trip for ${range}`,
  stretchesTitle: "Every long weekend of 2027",
  stretchesIntro: "For each public holiday, how many days off you get for the leave you take.",
  columns: { leave: "Leave", daysOff: "Days off", dates: "Dates" },
  holidaysTitle: "2027 public holidays",
  onWeekend: "on a weekend",
  regional: (place) => `in ${place}`,
  regionSource: (place) => `Source for ${place}`,
  optionalNote: "not everyone gets it",
  regionLabel: "Where you work",
  noRegion: "National holidays only",
  optionalLabel: "Count days not everyone gets off",
  share: "Send it to whoever you're travelling with",
  shareText: (summary) => `${summary}. The long weekends of 2027 in Australia:`,
  copied: "Link copied",
  monthGuide: (month) => `Where to go in ${month}`,
  otherPlaces: "In other countries",
  source: "Source",
  updated: "Dates checked on",
};

const SINGAPORE: PageCopy = {
  lang: "en-SG",
  dates: UK_DATES,
  list: and("and"),
  place: "Singapore",
  title: "Long Weekends 2027 in Singapore: Holiday List and Leave Plan",
  description:
    "Every long weekend of 2027 in Singapore, and the days of leave that turn its holidays into longer breaks. Tell us how many days you have and get the best plan.",
  breadcrumb: "Long weekends 2027 in Singapore",
  h1: "Long weekends 2027 in Singapore",
  intro: (holidays, onWorkdays) =>
    `Singapore has ${holidays} public holidays in 2027, ${ofThem(onWorkdays, holidays)} on a weekday once Chinese New Year's Sunday moves to Monday 8 February. Here is every long weekend they make, and the best way to spend your annual leave.`,
  note: "Chinese New Year's first day, Labour Day and Christmas Day fall on a Saturday in 2027, and no weekday replaces them. If Saturday isn't one of your working days, the Ministry of Manpower says you get another day off or a day's pay instead. Counted for a Monday-to-Friday week.",
  leaveQuestion: "How many days of leave do you want to use?",
  fewer: "One day fewer",
  more: "One day more",
  leave: (n) => plural(n, "# day of leave", "# days of leave"),
  daysOff: (n) => plural(n, "# day off", "# days off"),
  planResult: (leave, daysOff) => `With ${leave}: ${daysOff}`,
  planNone: "That's too few days to bridge a holiday this year: try one more.",
  take: (days) => `Take ${days}`,
  noLeave: "No leave needed",
  readyMadeTitle: "Long weekends with no leave",
  planTrip: "Plan the trip",
  planTripFor: (range) => `Plan a trip for ${range}`,
  stretchesTitle: "Every long weekend of 2027",
  stretchesIntro: "For each holiday, how many days off you get for the leave you take.",
  columns: { leave: "Leave", daysOff: "Days off", dates: "Dates" },
  holidaysTitle: "2027 public holidays",
  onWeekend: "on a weekend",
  regional: (place) => `in ${place}`,
  optionalNote: "not everyone gets it",
  regionLabel: "Where you work",
  noRegion: "Public holidays only",
  optionalLabel: "Count days not everyone gets off",
  share: "Send it to your travel group",
  shareText: (summary) => `${summary}. The long weekends of 2027 in Singapore:`,
  copied: "Link copied",
  monthGuide: (month) => `Where to go in ${month}`,
  otherPlaces: "In other countries",
  source: "Source",
  updated: "Dates checked on",
};

const MALAYSIA: PageCopy = {
  lang: "en-MY",
  dates: UK_DATES,
  list: and("and"),
  place: "Malaysia",
  title: "Long Weekends 2027 in Malaysia: Public Holidays by State",
  description:
    "Every 2027 public holiday and long weekend in each Malaysian state and federal territory, and the days of annual leave that turn them into longer breaks.",
  breadcrumb: "Long weekends 2027 in Malaysia",
  h1: "Long weekends 2027 in Malaysia",
  intro: (holidays, onWorkdays) =>
    `Kuala Lumpur has ${holidays} public holidays in 2027, ${ofThem(onWorkdays, holidays)} on a weekday once replacement days are counted. Choose your state or federal territory for its own, then see the best way to spend your annual leave.`,
  note: "When a national holiday falls on a Sunday, the law gives the next day that isn't already a holiday: those days are counted, though the government's calendar doesn't list them. Sarawak's day for Awal Muharam, whose Monday is already the Agong's birthday, and a state's own holiday on a Sunday aren't counted until they're announced. The government marks Hari Raya Puasa, Hari Raya Haji, Awal Ramadan and Deepavali as subject to change. Kedah, Kelantan and Terengganu, whose weekend is Friday and Saturday, aren't listed. Counted for a Monday-to-Friday week.",
  leaveQuestion: "How many days of annual leave do you want to use?",
  fewer: "One day fewer",
  more: "One day more",
  leave: (n) => plural(n, "# day of annual leave", "# days of annual leave"),
  daysOff: (n) => plural(n, "# day off", "# days off"),
  planResult: (leave, daysOff) => `With ${leave}: ${daysOff}`,
  planNone: "That's too few days to bridge a public holiday this year: try one more.",
  take: (days) => `Take ${days}`,
  noLeave: "No leave needed",
  readyMadeTitle: "Long weekends with no leave",
  planTrip: "Plan the trip",
  planTripFor: (range) => `Plan a trip for ${range}`,
  stretchesTitle: "Every long weekend of 2027",
  stretchesIntro: "For each public holiday, how many days off you get for the leave you take.",
  columns: { leave: "Leave", daysOff: "Days off", dates: "Dates" },
  holidaysTitle: "2027 public holidays",
  onWeekend: "on a weekend",
  regional: (place) => `in ${place}`,
  regionSource: (place) => `Source for ${place}`,
  optionalNote: "not everyone gets it",
  regionLabel: "Where you work",
  noRegion: "National holidays only",
  optionalLabel: "Count days not everyone gets off",
  share: "Send it to whoever you're travelling with",
  shareText: (summary) => `${summary}. The long weekends of 2027 in Malaysia:`,
  copied: "Link copied",
  monthGuide: (month) => `Where to go in ${month}`,
  otherPlaces: "In other countries",
  source: "Source",
  updated: "Dates checked on",
};

const CHILE: PageCopy = {
  lang: "es-CL",
  dates: ES_DATES,
  list: and(esAnd),
  place: "Chile",
  title: "Feriados 2027 en Chile: los fines de semana largos",
  description:
    "Todos los feriados y fines de semana largos de 2027 en Chile. Dinos cuántos días de vacaciones tienes y te mostramos cómo sumar más días libres.",
  breadcrumb: "Feriados 2027",
  h1: "Feriados 2027 en Chile",
  intro: (holidays, onWorkdays) =>
    `En 2027 Chile tiene ${holidays} feriados nacionales y ${onWorkdays} caen entre semana. Aquí están todos los fines de semana largos que dan y la mejor forma de usar tus vacaciones. Si trabajas en Arica y Parinacota, Chillán o Chillán Viejo, elígelo para sumar su feriado.`,
  note: "San Pedro y San Pablo y el Día del Descubrimiento de Dos Mundos pasan al lunes anterior, el 28 de junio y el 11 de octubre, como manda la ley. El viernes 17 de septiembre también es feriado, porque el 18 y el 19 caen en fin de semana.",
  leaveQuestion: "¿Cuántos días de vacaciones quieres usar en fines de semana largos?",
  fewer: "Un día menos",
  more: "Un día más",
  leave: (n) => plural(n, "# día de vacaciones", "# días de vacaciones"),
  daysOff: (n) => plural(n, "# día libre", "# días libres"),
  planResult: (leave, daysOff) => `Con ${leave}: ${daysOff}`,
  planNone: "Con tan pocos días no sale ningún fin de semana largo: prueba con uno más.",
  take: (days) => `Pide ${days}`,
  noLeave: "Sin pedir días",
  readyMadeTitle: "Fines de semana largos sin pedir días",
  planTrip: "Planea el viaje",
  planTripFor: (range) => `Planea un viaje para ${range}`,
  stretchesTitle: "Todos los fines de semana largos de 2027",
  stretchesIntro: "Para cada feriado, cuántos días libres consigues según los días de vacaciones que pidas.",
  columns: { leave: "Vacaciones", daysOff: "Días libres", dates: "Fechas" },
  holidaysTitle: "Los feriados de 2027",
  onWeekend: "en fin de semana",
  regional: (place) => `en ${place}`,
  regionSource: (place) => `Fuente: ${place}`,
  optionalNote: "no para todos",
  regionLabel: "Dónde trabajas",
  noRegion: "Solo feriados nacionales",
  optionalLabel: "Contar también los días que no todos tienen libres",
  share: "Envíaselo a quien viaja contigo",
  shareText: (summary) => `${summary}. Los fines de semana largos de 2027 en Chile:`,
  copied: "Enlace copiado",
  monthGuide: (month) => `Adónde viajar en ${month}`,
  otherPlaces: "En otros países",
  source: "Fuente",
  updated: "Fechas revisadas el",
};

export const COPY = {
  "ponti-2027": ITALY,
  "puentes-2027": SPAIN,
  "puentes-2027-mexico": MEXICO,
  "feriados-2027-argentina": ARGENTINA,
  "festivos-2027-colombia": COLOMBIA,
  "feriados-2027-peru": PERU,
  "pontes-2027": PORTUGAL,
  "feriados-prolongados-2027": BRAZIL,
  "long-weekends-2027": UNITED_STATES,
  "bank-holidays-2027": UNITED_KINGDOM,
  "long-weekends-2027-india": INDIA,
  "long-weekends-2027-canada": CANADA,
  "long-weekends-2027-australia": AUSTRALIA,
  "long-weekends-2027-singapore": SINGAPORE,
  "long-weekends-2027-malaysia": MALAYSIA,
  "feriados-2027-chile": CHILE,
} as const satisfies Record<string, PageCopy>;
