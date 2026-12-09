/**
 * The closing days of the sights plans hold most, each from its official page (or the city's or region's official
 * tourism page where the place's own is unreachable). The closing-day question (closing-days.ts) asks the model, and
 * its answer for the same place changes from one call to the next. For a listed place the list decides instead:
 * on a trip inside the window its dates were checked for, the model's answer for it is replaced by the trip's dates
 * the list shuts it on; on a later trip the list's dates are added to the model's answer. Places of any kind are
 * listed, gardens and markets too, and places open every day, so a wrong "closed" from the model doesn't move them.
 */
import type { Weekday } from "@/lib/ai/closing-days";
import { easterSunday } from "@/lib/ai/easter";
import { isMealStop } from "@/lib/trip/pace";

/** Sunday first, as Date.getUTCDay() counts (closing-days.ts imports this file, so its own list isn't used here). */
const WEEKDAYS: readonly Weekday[] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The window the list's dated closures were checked for. Weekly and yearly rules hold beyond it. */
export const CHECKED_FROM = "2026-11-15";
export const CHECKED_UNTIL = "2027-03-31";

/** Days of every year, as month-day (MM-DD), both ends included. A span may run into the new year (12-29 to 01-03). */
type YearlySpan = { from: string; to: string };

type Rule =
  /** Shut every week on these days. With `holidayShift`, a Japanese national holiday on one of them opens the place
   * and the next day that is neither a holiday nor shut anyway is shut instead (Japan's museums and gardens). */
  | { weekly: Weekday[]; holidayShift?: "jp" }
  /** Shut on the nth (1-5) of a weekday in each month, e.g. the 2nd and 4th Tuesday. */
  | { nth: Weekday; of: number[] }
  /** Shut from one date to another, both included. */
  | { from: string; to: string }
  /** Shut on the same days every year. Only where the official page states it as a standing rule ("closed 1 January,
   * 1 May and 25 December"), not a dated notice. */
  | { yearly: YearlySpan }
  /** Shut on Thanksgiving Day in the US, the fourth Thursday of November. */
  | { thanksgiving: true }
  /** Shut on Easter Sunday, the Western churches' or the Orthodox churches', whose date moves each year. */
  | { easter: "western" | "orthodox" }
  /** Shut on Sundays except the last Sunday of the month. */
  | { sundaysButLast: true };

export type KnownClosing = {
  /** What a plan calls it. */
  names: RegExp;
  /** Names it shares with other places. */
  notNames?: RegExp;
  /** The trip's destination, as the traveller wrote it. */
  city: RegExp;
  /** None: open every day. */
  rules: Rule[];
  /** Days it is shut that its page doesn't give: its keeper's order, made known days before and the same in the
   * winters before. The plan keeps it off them, and no note names them, since the page a note links to doesn't. */
  unposted?: Rule[];
  /** Days a rule above would shut it, that it is open. */
  openOn?: string[];
  /** Seasons of every year it is open every day, its weekly closure aside (Shinjuku Gyoen's cherry-blossom weeks). */
  openEveryYear?: YearlySpan[];
  /** Its opening hours through the year, from its official page. The first row that matches a date holds. */
  hours?: HoursRow[];
  /** The page the hours come from, when it isn't `source`. */
  hoursSource?: string;
  /** The official page the rules come from. */
  source: string;
};

/** Opening hours, local time ("09:00"), on the days of every year from one month-day to another, on some weekdays
 * only when `days` is given (the Louvre's late Wednesdays and Fridays come before its usual row). */
export type HoursRow = { from: string; to: string; days?: Weekday[]; open: string; close: string; lastEntry?: string };

/** A day's opening hours, in minutes after midnight. */
export type OpenHours = { open: number; close: number; lastEntry?: number };

/**
 * Japan's national holidays, from the Cabinet Office's list (https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html,
 * syukujitsu.csv), substitute holidays included. It covers the years the Cabinet Office has published; a trip after
 * them gets the plain weekly closure.
 */
export const JAPAN_HOLIDAYS = new Set([
  "2026-01-01", "2026-01-12", "2026-02-11", "2026-02-23", "2026-03-20", "2026-04-29", "2026-05-03", "2026-05-04",
  "2026-05-05", "2026-05-06", "2026-07-20", "2026-08-11", "2026-09-21", "2026-09-22", "2026-09-23", "2026-10-12",
  "2026-11-03", "2026-11-23", "2027-01-01", "2027-01-11", "2027-02-11", "2027-02-23", "2027-03-21", "2027-03-22",
  "2027-04-29", "2027-05-03", "2027-05-04", "2027-05-05", "2027-07-19", "2027-08-11", "2027-09-20", "2027-09-23",
  "2027-10-11", "2027-11-03", "2027-11-23",
]);

const TOKYO = /\btok[iy]o\b|\bt[oó]quio\b|東京/i;
const KYOTO = /\bkyoto\b|\bkioto\b|\bquioto\b|京都/i;
const BANGKOK = /\bbangkok\b|\bbangkoc\b|\bbanguecoque\b|กรุงเทพ/i;
const PARIS = /\bparis\b|\bparigi\b|\bpar[ií]s\b/i;
const ROME = /\brom[ae]\b|\broma\b/i;
const BARCELONA = /\bbarcelon[ae]\b/i;
const LONDON = /\blondon\b|\blondres\b|\blondra\b/i;
const NEW_YORK = /\bnew york\b|\bnueva york\b|\bnova york\b|\bnyc\b/i;
const MEXICO_CITY = /\bmexico city\b|\bciudad de m[eé]xico\b|\bcdmx\b|\bcitt[aà] del messico\b|\bcidade do m[eé]xico\b/i;
const KANAZAWA = /\bkanazawa\b|金沢/i;
/** Nara is a day out from Kyoto or Osaka as often as a stay. */
const NARA_KYOTO_OSAKA = /\bnara\b|奈良|\bkyoto\b|\bkioto\b|\bquioto\b|京都|\bosaka\b|大阪/i;
const ATHENS = /\bathens\b|\batene\b|\batenas\b|αθήνα/i;
const GRANADA = /\bgranada\b/i;
const EDINBURGH = /\bedinburgh\b|\bedimburgo\b/i;
const MADRID = /\bmadrid\b|\bmadri\b/i;
/** Neuschwanstein is a day out from Munich or Füssen. */
const BAVARIA = /\bm[uü]nchen\b|\bmunich\b|\bm[uú]nich\b|\bmunique\b|\bmonaco di baviera\b|\bf[uü]ssen\b|\bschwangau\b|\bbavaria\b|\bbaviera\b|\bbayern\b/i;
const VIENNA = /\bvienna\b|\bwien\b|\bviena\b|\bvienne\b/i;
const KRAKOW = /\bkrak[oó]w\b|\bcrac[oó]via\b|\bkrakau\b|\bcracow\b/i;
const HANOI = /\bha ?noi\b|\bh[aà] n[oộ]i\b/i;
const BALI = /\bbali\b|\bubud\b|\bseminyak\b|\bcanggu\b|\bcanga\b|\bkuta\b|\buluwat[ui]\b|\bsanur\b|\bnusa dua\b|\bdenpasar\b|\bjimbaran\b|\btampaksiring\b/i;
const GOA = /\bgoa\b|\bpanaji\b|\bpanjim\b/i;
const MUNNAR = /\bmunnar\b|\bkerala\b|\bidukki\b/i;
const OSAKA = /\bosaka\b|\bosaca\b|大阪/i;
const SEOUL = /\bseoul\b|\bse[uú]l\b|서울/i;
const DUBAI = /\bdubai\b|\bdub[aá]i\b|دبي/i;
const SYDNEY = /\bsydney\b|\bs[ií]dney\b|\bsidn[eé]i\b/i;
const SANTORINI = /\bsantorini\b|\bsantor[ií]n\b|\bthira\b|\bfira\b|\boia\b/i;
const AGRA = /\bagra\b|आगरा/i;
const DELHI = /\bdelhi\b|\bnova d[eé]li\b|दिल्ली/i;
const JODHPUR = /\bjodhpur\b/i;
const HYDERABAD = /\bhyderabad\b|\bhaidarabad\b/i;
// Ajanta and Ellora are reached from Chhatrapati Sambhajinagar, until 2023 Aurangabad.
const AJANTA_ELLORA = /\baurangabad\b|\bsambhajinagar\b|\bajanta\b|\bellora\b/i;
const MUMBAI = /\bmumbai\b|\bbombay\b|\bbombaim\b|मुंबई/i;
const MYSURU = /\bmysuru\b|\bmysore\b/i;
const KOCHI = /\bkochi\b|\bcochin\b|\bmattancherry\b|\bernakulam\b|\bkerala\b/i;
const CHENNAI = /\bchennai\b|\bmadras\b/i;
const FLORENCE = /\bflorence\b|\bfirenze\b|\bfloren[cç]i?a\b/i;
const AMSTERDAM = /\bamsterdam\b|ámsterdam\b|\bamsterdã|\bamesterdão/i;
const ISTANBUL = /\bistanbul\b|İstanbul|\bestambul\b|\bistambul\b/i;
const VENICE = /\bvenice\b|\bvenezia\b|\bvenecia\b|\bveneza\b/i;
const MILAN = /\bmilano?\b|\bmil[aá]n\b|\bmil[aã]o\b/i;
/** Gyeongju is a day out from Busan as often as a stay. */
const GYEONGJU_BUSAN = /\bgyeongju\b|\bkyongju\b|\bkyeongju\b|경주|\bbusan\b|\bpusan\b|부산/i;
/** Lisbon, with the towns its day trips go to: a day in Sintra is planned under Lisbon's name. */
const LISBON = /\blisbon\b|\blisboa\b|\blisbona\b|\blisbonne\b|\bsintra\b|\bcascais\b|\bestoril\b/i;

const day = (date: string) => ({ from: date, to: date });
/** Shut every year from one month-day to another (or on one), e.g. yearly("12-29", "01-03"). */
const yearly = (from: string, to = from): Rule => ({ yearly: { from, to } });
const OPEN_EVERY_DAY: Rule[] = [];
/** India's national holidays: Republic Day, Independence Day and Gandhi Jayanti. */
const INDIA_NATIONAL_HOLIDAYS: Rule[] = [yearly("01-26"), yearly("08-15"), yearly("10-02")];
/** Portugal's national monuments and museums: 1 January, Easter Sunday, 1 May, 13 June (Lisbon's day) and 25 December. */
const PORTUGAL_MONUMENT_DAYS: Rule[] = [yearly("01-01"), { easter: "western" }, yearly("05-01"), yearly("06-13"), yearly("12-25")];
/** Their keeper shuts them all on 24 and 31 December when the state gives its staff the two days, as it has in the
 * winters before, and says so days ahead. Their pages give neither day: held for this winter, to be read again. */
const PORTUGAL_MONUMENT_EVES: Rule[] = [day("2026-12-24"), day("2026-12-31")];

export const KNOWN_CLOSINGS: KnownClosing[] = [
  // Tokyo
  {
    // The two decks shut on alternate days, so one is always open; both shut over the New Year but on New Year's Day.
    names: /\btokyo metropolitan government\b|\bmetropolitan government (?:building|bldg)\b|\btocho\b|東京都庁/i,
    city: TOKYO,
    rules: [yearly("12-29", "12-31"), yearly("01-02", "01-03")],
    hours: [
      { from: "01-01", to: "12-31", open: "09:30", close: "22:00", lastEntry: "21:30" },
    ],
    source: "https://www.zaimu.metro.tokyo.lg.jp/tochousha/goannai/tenbou",
  },
  { names: /\bmeiji (?:jingu|shrine)\b|明治神宮/i, city: TOKYO, rules: OPEN_EVERY_DAY, hours: [{ from: "01-01", to: "01-31", open: "06:40", close: "16:20" }, { from: "02-01", to: "02-29", open: "06:20", close: "16:50" }, { from: "03-01", to: "03-31", open: "05:40", close: "17:20" }, { from: "04-01", to: "04-30", open: "05:10", close: "17:50" }, { from: "05-01", to: "05-31", open: "05:00", close: "18:10" }, { from: "06-01", to: "06-30", open: "05:00", close: "18:30" }, { from: "07-01", to: "07-31", open: "05:00", close: "18:20" }, { from: "08-01", to: "08-31", open: "05:00", close: "18:00" }, { from: "09-01", to: "09-30", open: "05:20", close: "17:20" }, { from: "10-01", to: "10-31", open: "05:40", close: "16:40" }, { from: "11-01", to: "11-30", open: "06:10", close: "16:10" }, { from: "12-01", to: "12-31", open: "06:40", close: "16:00" }], source: "https://www.meijijingu.or.jp/en/visit/" },
  { names: /\bsens[oō]-?ji\b|\basakusa kannon\b|浅草寺/i, city: TOKYO, rules: OPEN_EVERY_DAY, source: "https://www.senso-ji.jp/visit/" },
  {
    names: /\btokyo national museum\b|東京国立博物館|\bmuseo nacional de tokio\b|\bmuseo nazionale di tokyo\b|\bmuseu nacional de t[oó]quio\b/i,
    city: TOKYO,
    rules: [{ weekly: ["Monday"], holidayShift: "jp" }, day("2026-12-15"), { from: "2026-12-26", to: "2026-12-31" }],
    openOn: ["2027-03-29"],
    hours: [
      { from: "01-01", to: "12-31", days: ["Friday", "Saturday"], open: "09:30", close: "20:00", lastEntry: "19:30" },
      { from: "01-01", to: "12-31", open: "09:30", close: "17:00", lastEntry: "16:30" },
    ],
    source: "https://www.tnm.jp/modules/r_free_page/index.php?id=113&lang=en",
  },
  {
    names: /\bteamlab planets\b/i,
    city: TOKYO,
    rules: [day("2026-12-03"), day("2027-01-14")],
    hours: [
      { from: "01-01", to: "01-02", open: "08:00", close: "20:00", lastEntry: "19:00" },
      { from: "12-31", to: "12-31", open: "08:00", close: "20:00", lastEntry: "19:00" },
      { from: "01-01", to: "12-31", open: "08:00", close: "22:00", lastEntry: "21:00" },
    ],
    source: "https://www.teamlab.art/e/planets/",
  },
  {
    // The east gardens only: the outer gardens and Nijubashi stay open.
    names: /\bimperial palace east gardens?\b|\beast gardens? of the imperial palace\b|\bhigashi[- ]?gyoen\b|皇居東御苑|\bjard[ií]n(?:es)? (?:del )?este del palacio imperial\b|\bgiardin[oi] orientali? del palazzo imperiale\b|\bjardi(?:m|ns) (?:do )?leste do pal[aá]cio imperial\b/i,
    city: TOKYO,
    rules: [{ weekly: ["Monday", "Friday"], holidayShift: "jp" }, yearly("12-28", "01-03")],
    openOn: ["2026-11-30", "2026-12-04"],
    hours: [
      { from: "03-01", to: "04-14", open: "09:00", close: "17:00", lastEntry: "16:30" },
      { from: "04-15", to: "08-31", open: "09:00", close: "18:00", lastEntry: "17:30" },
      { from: "09-01", to: "09-30", open: "09:00", close: "17:00", lastEntry: "16:30" },
      { from: "10-01", to: "10-31", open: "09:00", close: "16:30", lastEntry: "16:00" },
      { from: "11-01", to: "02-29", open: "09:00", close: "16:00", lastEntry: "15:30" },
    ],
    source: "https://www.kunaicho.go.jp/en/visit/event/higashigyoen/index.html",
  },
  {
    // Open on Mondays too in the cherry-blossom weeks and the chrysanthemum show.
    names: /\bshinjuku gyoen\b|新宿御苑/i,
    city: TOKYO,
    rules: [{ weekly: ["Monday"], holidayShift: "jp" }, yearly("12-29", "01-03")],
    openEveryYear: [{ from: "03-25", to: "04-24" }, { from: "11-01", to: "11-15" }],
    hours: [
      { from: "06-11", to: "07-31", open: "09:00", close: "19:00", lastEntry: "18:30" },
      { from: "03-15", to: "09-30", open: "09:00", close: "18:00", lastEntry: "17:30" },
      { from: "10-01", to: "03-14", open: "09:00", close: "16:30", lastEntry: "16:00" },
    ],
    source: "https://policies.env.go.jp/national-garden/shinjukugyoen/guide/information/",
  },
  {
    names: /\bghibli museum\b|\bmuseo ghibli\b|\bmus[eé]e ghibli\b|\bmuseu ghibli\b|ジブリ美術館/i,
    city: TOKYO,
    rules: [{ weekly: ["Tuesday"] }, { from: "2026-11-04", to: "2026-11-18" }, { from: "2026-12-27", to: "2027-01-02" }],
    openOn: ["2027-01-05", "2027-02-23"],
    hours: [
      { from: "01-01", to: "12-31", open: "10:00", close: "18:00" },
    ],
    hoursSource: "https://www.ghibli-museum.jp/en/hours-and-directions/",
    source: "https://www.ghibli-museum.jp/en/tickets/",
  },
  // Tokyo's metropolitan gardens: open every day but over the New Year.
  {
    names: /\bhama[- ]?rikyu\b|浜離宮/i,
    city: TOKYO,
    rules: [yearly("12-29", "01-01")],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "17:00", lastEntry: "16:30" },
    ],
    source: "https://www.tokyo-park.or.jp/teien/en/hama-rikyu/outline.html",
  },
  { names: /\brikugi-?en\b|六義園/i, city: TOKYO, rules: [yearly("12-29", "01-01")], hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "17:00", lastEntry: "16:30" }], source: "https://www.tokyo-park.or.jp/teien/en/rikugien/outline.html" },
  {
    // Not the University of Tokyo's Koishikawa Botanical Garden, a different place.
    names: /\bkoishikawa[- ]?k[oō]rakuen\b|小石川後楽園/i,
    city: TOKYO,
    rules: [yearly("12-29", "01-01")],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "17:00", lastEntry: "16:30" },
    ],
    source: "https://www.tokyo-park.or.jp/teien/en/koishikawa/outline.html",
  },
  {
    // The garden only, not the Kiyosumi-Shirakawa neighbourhood and its cafés.
    names: /\bkiyosumi (?:gardens?|teien)\b|清澄庭園/i,
    city: TOKYO,
    rules: [yearly("12-29", "01-01")],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "17:00", lastEntry: "16:30" },
    ],
    source: "https://www.tokyo-park.or.jp/teien/en/kiyosumi/outline.html",
  },
  {
    names: /\bkyu[- ]?shiba[- ]?rikyu\b|\bformer shiba detached palace\b|旧芝離宮/i,
    city: TOKYO,
    rules: [yearly("12-29", "01-01")],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "17:00", lastEntry: "16:30" },
    ],
    source: "https://www.tokyo-park.or.jp/teien/en/kyu-shiba/outline.html",
  },
  {
    names: /\bkyu[- ]?furukawa\b|\bformer furukawa\b|旧古河庭園/i,
    city: TOKYO,
    rules: [yearly("12-29", "01-01")],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "17:00", lastEntry: "16:30" },
    ],
    source: "https://www.tokyo-park.or.jp/teien/en/kyu-furukawa/outline.html",
  },
  {
    names: /\bkyu[- ]?iwasaki[- ]?tei\b|\bformer iwasaki (?:residence|house)\b|旧岩崎邸/i,
    city: TOKYO,
    rules: [yearly("12-29", "01-01")],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "17:00", lastEntry: "16:30" },
    ],
    source: "https://www.tokyo-park.or.jp/teien/en/kyu-iwasaki/outline.html",
  },
  { names: /\btonogayato\b|殿ヶ谷戸/i, city: TOKYO, rules: [yearly("12-29", "01-01")], hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "17:00", lastEntry: "16:30" }], source: "https://www.tokyo-park.or.jp/teien/en/tonogayato/outline.html" },
  {
    // Its New Year closure runs two days longer than the other gardens'.
    names: /\bmukojima[- ]?hyakkaen\b|向島百花園/i,
    city: TOKYO,
    rules: [yearly("12-29", "01-03")],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "17:00", lastEntry: "16:30" },
    ],
    source: "https://www.tokyo-park.or.jp/teien/en/mukojima/outline.html",
  },
  {
    names: /\bginza (?:six|6)\b|ギンザシックス/i,
    city: TOKYO,
    rules: [{ from: "2027-01-01", to: "2027-01-02" }],
    hours: [
      { from: "01-01", to: "12-31", open: "10:30", close: "20:30" },
    ],
    hoursSource: "https://ginza6.tokyo/hours/",
    source: "https://ginza6.tokyo/news/detail/info/224389",
  },
  {
    names: /\bnational museum of nature and science\b|国立科学博物館/i,
    city: TOKYO,
    rules: [{ weekly: ["Monday"], holidayShift: "jp" }, { from: "2026-12-28", to: "2027-01-01" }],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "17:00", lastEntry: "16:30" },
    ],
    source: "https://www.kahaku.go.jp/english/riyou/nyukan-annai/",
  },
  // Kyoto
  {
    names: /\bkyoto imperial palace\b|\bkyoto gosho\b|京都御所|\bpalacio imperial de kioto\b|\bpalazzo imperiale di kyoto\b|\bpal[aá]cio imperial de quioto\b/i,
    notNames: /\bsento\b/i,
    city: KYOTO,
    rules: [{ weekly: ["Monday"], holidayShift: "jp" }, yearly("12-28", "01-04")],
    // Entry until 15:20, 15:50 or 16:20 by season, out by 16:00, 16:30 or 17:00.
    hours: [
      { from: "03-01", to: "03-31", open: "09:00", close: "16:30", lastEntry: "15:50" },
      { from: "04-01", to: "08-31", open: "09:00", close: "17:00", lastEntry: "16:20" },
      { from: "09-01", to: "09-30", open: "09:00", close: "16:30", lastEntry: "15:50" },
      { from: "01-01", to: "12-31", open: "09:00", close: "16:00", lastEntry: "15:20" },
    ],
    hoursSource: "https://sankan.kunaicho.go.jp/multilingual/information.html",
    source: "https://kyoto-gosho.kunaicho.go.jp/en",
  },
  {
    names: /\bkyoto national museum\b|京都国立博物館/i,
    city: KYOTO,
    rules: [{ weekly: ["Monday"], holidayShift: "jp" }],
    hours: [
      { from: "01-01", to: "12-31", days: ["Friday"], open: "09:30", close: "20:00", lastEntry: "19:30" },
      { from: "01-01", to: "12-31", open: "09:30", close: "17:00", lastEntry: "16:30" },
    ],
    hoursSource: "https://www.kyohaku.go.jp/eng/visit/info/",
    source: "https://www.kyohaku.go.jp/eng/visit/faq/",
  },
  { names: /\bfushimi inari\b|伏見稲荷/i, city: KYOTO, rules: OPEN_EVERY_DAY, source: "https://kyoto.travel/en/travel-inspiration/11-secret-tips-for-enjoying-kyoto-from-a-local-taxi-driver/" },
  { names: /\barashiyama bamboo\b|\bsagano bamboo\b|嵐山.*竹/i, city: KYOTO, rules: OPEN_EVERY_DAY, source: "https://kyoto.travel/en/see-and-do/Taste_of_Kyoto_Sightseeing.html" },
  // Bangkok
  {
    // The general market keeps Friday to Sunday; on other days only the plant section opens.
    names: /\bchatuchak\b|\bjatujak\b|\bjj market\b/i,
    notNames: /\bpark\b|\bparque\b|\bparco\b/i,
    city: BANGKOK,
    rules: [{ weekly: ["Monday", "Tuesday", "Wednesday", "Thursday"] }],
    hours: [
      { from: "01-01", to: "12-31", open: "05:00", close: "18:00" },
    ],
    source: "https://publicspace.bangkok.go.th/Spaces/Info/2FBD1377-1BC8-4565-86CA-2C647E59F18A",
  },
  { names: /\bjim thompson house\b/i, city: BANGKOK, rules: OPEN_EVERY_DAY, hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "17:00" }], source: "https://jimthompsonhouse.org/visitor-information/" },
  { names: /\bor tor kor\b/i, city: BANGKOK, rules: OPEN_EVERY_DAY, source: "https://www.mof.or.th/posts?m_id=19&ac_id=461" },
  { names: /\bwat pho\b|\breclining buddha\b|\bwat phra chetuphon\b/i, city: BANGKOK, rules: OPEN_EVERY_DAY, hours: [{ from: "01-01", to: "12-31", open: "08:00", close: "19:30" }], source: "https://www.watpho.com/th/contact/plan" },
  { names: /\blum(?:ph|p)ini park\b/i, city: BANGKOK, rules: OPEN_EVERY_DAY, hours: [{ from: "01-01", to: "12-31", open: "04:30", close: "22:00" }], source: "https://publicspace.bangkok.go.th/Spaces/Info/B38EC1D0-49FE-4544-A709-AF9ED243ECCD" },
  { names: /\basiatique\b/i, city: BANGKOK, rules: OPEN_EVERY_DAY, source: "https://www.asiatiquethailand.com/" },
  { names: /\bgrand palace\b|\bwat phra kaew\b|\bemerald buddha\b|\bgran palacio\b|\bgrande? palazzo reale\b|\bgrande pal[aá]cio\b/i, city: BANGKOK, rules: OPEN_EVERY_DAY, hours: [{ from: "01-01", to: "12-31", open: "08:30", close: "16:30", lastEntry: "15:30" }], source: "https://www.royalgrandpalace.th/en/visit/practical-information" },
  // Paris
  {
    names: /\bmus[eé]e d.orsay\b|\borsay museum\b|\bmuse[ou] d(?:e |.)orsay\b/i,
    city: PARIS,
    rules: [{ weekly: ["Monday"] }, yearly("05-01"), yearly("12-25")],
    hours: [
      { from: "01-01", to: "12-31", days: ["Thursday"], open: "09:30", close: "21:45" },
      { from: "01-01", to: "12-31", open: "09:30", close: "18:00", lastEntry: "17:00" },
    ],
    source: "https://www.visitparisregion.com/en/musee-d-orsay",
  },
  {
    names: /\bsainte[- ]chapelle\b/i,
    city: PARIS,
    rules: [yearly("01-01"), yearly("05-01"), yearly("12-25")],
    hours: [
      { from: "04-01", to: "09-30", open: "09:00", close: "19:00", lastEntry: "18:30" },
      { from: "10-01", to: "03-31", open: "09:00", close: "17:00", lastEntry: "16:30" },
    ],
    source: "https://www.sainte-chapelle.fr/en/visit/practical-information",
  },
  {
    names: /\blouvre\b/i,
    notNames: /\babu dhabi\b|\blens\b|\bdes antiquaires\b/i,
    city: PARIS,
    rules: [{ weekly: ["Tuesday"] }, yearly("01-01"), yearly("05-01"), yearly("12-25")],
    hours: [
      { from: "01-01", to: "12-31", days: ["Wednesday", "Friday"], open: "09:00", close: "21:00", lastEntry: "20:00" },
      { from: "01-01", to: "12-31", open: "09:00", close: "18:00", lastEntry: "17:00" },
    ],
    source: "https://www.louvre.fr/en/visit/hours-admission",
  },
  {
    // The covered market is shut after a fire, with no reopening date; a few stalls trade on the street outside.
    names: /\benfants[- ]rouges\b/i,
    city: PARIS,
    rules: [{ from: CHECKED_FROM, to: CHECKED_UNTIL }],
    hours: [
      { from: "01-01", to: "12-31", days: ["Sunday"], open: "08:30", close: "17:00" },
      { from: "01-01", to: "12-31", open: "08:30", close: "20:30" },
    ],
    source: "https://www.paris.fr/lieux/marche-couvert-des-enfants-rouges-5461",
  },
  { names: /\bsacr[eé][- ]c(?:œ|oe|o)ur\b/i, city: PARIS, rules: OPEN_EVERY_DAY, hours: [{ from: "01-01", to: "12-31", open: "06:30", close: "22:30" }], source: "https://www.sacre-coeur-montmartre.com/en/info-and-visits/practical-information/hours-and-directions/" },
  { names: /\bmus[eé]e de montmartre\b|\bmuse[ou] d[ei] montmartre\b|\bjardins? renoir\b/i, city: PARIS, rules: OPEN_EVERY_DAY, hours: [{ from: "03-01", to: "09-30", open: "10:00", close: "19:00", lastEntry: "18:15" }, { from: "10-01", to: "02-29", open: "10:00", close: "18:00", lastEntry: "17:15" }], source: "https://www.museedemontmartre.fr/en/practical-informations" },
  // Rome
  {
    names: /\bcastel sant.?angelo\b|\bcastillo de sant.?angelo\b|\bcastelo de sant.?angelo\b|\bmausoleum of hadrian\b/i,
    city: ROME,
    rules: [{ weekly: ["Monday"] }, yearly("12-25"), yearly("01-01")],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "19:30", lastEntry: "18:30" },
    ],
    source: "https://www.turismoroma.it/en/places/santangelo-castle",
  },
  {
    names: /\bpantheon\b|\bpante[oó]n\b|\bpante[aã]o\b/i,
    city: ROME,
    rules: [yearly("12-25"), yearly("01-01")],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "19:00", lastEntry: "18:30" },
    ],
    source: "https://www.pantheonroma.com/en/openings-info/",
  },
  {
    // Open the last Sunday of the month, except on Easter (28 March 2027).
    names: /\bvatican museums?\b|\bmusei vaticani\b|\bmuseos vaticanos\b|\bmuseus do vaticano\b|\bsistine chapel\b|\bcappella sistina\b|\bcapilla sixtina\b|\bcapela sistina\b/i,
    city: ROME,
    rules: [
      { sundaysButLast: true },
      day("2026-12-08"),
      { from: "2026-12-25", to: "2026-12-26" },
      day("2027-01-01"),
      day("2027-01-06"),
      day("2027-02-11"),
      day("2027-03-19"),
      { from: "2027-03-28", to: "2027-03-29" },
    ],
    hours: [
      { from: "01-01", to: "12-31", days: ["Sunday"], open: "09:00", close: "14:00", lastEntry: "12:30" },
      { from: "01-01", to: "12-31", open: "08:00", close: "20:00", lastEntry: "18:00" },
    ],
    hoursSource: "https://www.museivaticani.va/content/museivaticani/en/info/orari-musei-vaticani.html",
    source: "https://www.museivaticani.va/content/dam/museivaticani/pdf/utilities/calendario_musei.pdf",
  },
  {
    names: /\bcolosse(?:um|o)\b|\bcoliseo\b|\bcoliseu\b|\broman forum\b|\bforo romano\b|\bf[oó]rum romano\b|\bpalatin(?:e|o) hill\b|\bmonte palatino\b/i,
    // The Square Colosseum (Palazzo della Civiltà Italiana) in EUR is another building.
    notNames: /\bquadrato\b|\bsquare colosseum\b/i,
    city: ROME,
    rules: [day("2026-12-25"), day("2027-01-01")],
    hours: [
      { from: "03-01", to: "03-28", open: "08:30", close: "17:30", lastEntry: "16:30" },
      { from: "03-29", to: "09-30", open: "08:30", close: "19:15", lastEntry: "18:15" },
      { from: "10-01", to: "10-24", open: "08:30", close: "18:30", lastEntry: "17:30" },
      { from: "10-25", to: "02-29", open: "08:30", close: "16:30", lastEntry: "15:30" },
    ],
    source: "https://www.turismoroma.it/en/node/1155",
  },
  {
    names: /\bgaller(?:ia|y|ie)\s+borghese\b|\bborghese gallery\b/i,
    city: ROME,
    rules: [{ weekly: ["Monday"] }, yearly("12-25"), yearly("01-01")],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "19:00", lastEntry: "17:45" },
    ],
    hoursSource: "https://www.turismoroma.it/en/places/borghese-gallery",
    source: "https://galleriaborghese.cultura.gov.it/visita/",
  },
  {
    names: /\bcapitoline museums?\b|\bmusei capitolini\b|\bmuseos capitolinos\b|\bmuseus capitolinos\b/i,
    city: ROME,
    rules: [yearly("05-01"), yearly("12-25")],
    hours: [
      { from: "12-24", to: "12-24", open: "09:30", close: "14:00", lastEntry: "13:00" },
      { from: "12-31", to: "12-31", open: "09:30", close: "14:00", lastEntry: "13:00" },
      { from: "01-01", to: "12-31", open: "09:30", close: "19:30", lastEntry: "18:30" },
    ],
    source: "https://www.museicapitolini.org/en/informazioni_pratiche/orari_e_indirizzi",
  },
  // Barcelona
  // The market's Christmas notices, the same each year: shut on Christmas Day, St Stephen's Day, New Year's Day and Epiphany.
  { names: /\bboqueria\b|\bmercat de sant josep\b/i, city: BARCELONA, rules: [{ weekly: ["Sunday"] }, yearly("12-25", "12-26"), yearly("01-01"), yearly("01-06")], hours: [{ from: "01-01", to: "12-31", open: "08:00", close: "20:30" }], hoursSource: "https://ajuntament.barcelona.cat/memoriademocratica/en/detail/mercat-boqueria-sant-josep_92086009447", source: "https://www.boqueria.barcelona/boqueria-opening-hours-during-christmas-n-352-en" },
  {
    // Tickets are for a time band, with half an hour to go in; the park itself shuts at 22:00.
    names: /\bpar(?:k|c|que) g[uü]ell\b/i,
    city: BARCELONA,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "02-08", to: "02-29", open: "09:30", close: "22:00", lastEntry: "18:30" },
      { from: "03-01", to: "06-30", open: "09:30", close: "22:00", lastEntry: "20:00" },
      { from: "07-01", to: "08-31", open: "09:00", close: "22:00", lastEntry: "20:00" },
      { from: "09-01", to: "10-31", open: "09:30", close: "22:00", lastEntry: "20:00" },
      { from: "01-01", to: "12-31", open: "09:30", close: "22:00", lastEntry: "18:00" },
    ],
    source: "https://parkguell.barcelona/en/planning-your-visit/prices-and-times",
  },
  { names: /\bsagrada fam[ií]lia\b/i, city: BARCELONA, rules: OPEN_EVERY_DAY, hours: [{ from: "12-25", to: "12-26", open: "09:00", close: "14:00" }, { from: "01-01", to: "01-01", open: "09:00", close: "14:00" }, { from: "01-06", to: "01-06", open: "09:00", close: "14:00" }, { from: "11-01", to: "02-29", days: ["Sunday"], open: "10:30", close: "18:00" }, { from: "11-01", to: "02-29", open: "09:00", close: "18:00" }, { from: "03-01", to: "03-31", days: ["Saturday"], open: "09:00", close: "18:00" }, { from: "03-01", to: "03-31", days: ["Sunday"], open: "10:30", close: "19:00" }, { from: "03-01", to: "03-31", open: "09:00", close: "19:00" }, { from: "10-01", to: "10-31", days: ["Saturday"], open: "09:00", close: "18:00" }, { from: "10-01", to: "10-31", days: ["Sunday"], open: "10:30", close: "19:00" }, { from: "10-01", to: "10-31", open: "09:00", close: "19:00" }, { from: "04-01", to: "09-30", days: ["Saturday"], open: "09:00", close: "18:00" }, { from: "04-01", to: "09-30", days: ["Sunday"], open: "10:30", close: "20:00" }, { from: "04-01", to: "09-30", open: "09:00", close: "20:00" }], source: "https://sagradafamilia.org/en/schedules-how-to-get" },
  // London
  {
    // Shut on Mondays, but open every day from 30 November through December.
    names: /\bborough market\b/i,
    city: LONDON,
    rules: [{ weekly: ["Monday"] }, { from: "2026-12-25", to: "2026-12-27" }, day("2027-01-01")],
    openOn: ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"],
    hours: [
      { from: "01-01", to: "12-31", days: ["Saturday"], open: "09:00", close: "17:00" },
      { from: "01-01", to: "12-31", days: ["Sunday"], open: "10:00", close: "16:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "17:00" },
    ],
    hoursSource: "https://boroughmarket.org.uk/visit-us/",
    source: "https://boroughmarket.org.uk/events/bank-holiday-opening-times/",
  },
  {
    names: /\bnatural history museum\b|\bmuseo de historia natural\b|\bmuseo di storia naturale\b|\bmuseu de hist[oó]ria natural\b/i,
    city: LONDON,
    rules: [yearly("12-24", "12-26")],
    hours: [
      { from: "01-01", to: "12-31", open: "10:00", close: "17:50", lastEntry: "17:30" },
    ],
    source: "https://www.nhm.ac.uk/visit.html",
  },
  // New York
  {
    names: /\bmetropolitan museum of art\b|\bthe met\b|\bmet (?:fifth avenue|museum)\b/i,
    notNames: /\bcloisters\b|\bbreuer\b|\bopera\b/i,
    city: NEW_YORK,
    rules: [{ weekly: ["Wednesday"] }, { thanksgiving: true }, day("2026-12-25"), day("2027-01-01")],
    hours: [
      { from: "01-01", to: "12-31", days: ["Friday", "Saturday"], open: "10:00", close: "21:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "17:00" },
    ],
    hoursSource: "https://www.metmuseum.org/plan-your-visit/met-fifth-avenue",
    source: "https://www.metmuseum.org/plan-your-visit",
  },
  {
    names: /\bstatue of liberty\b|\bellis island\b|\bliberty island\b/i,
    city: NEW_YORK,
    rules: [{ thanksgiving: true }, yearly("12-25")],
    hours: [
      { from: "11-21", to: "11-29", open: "08:30", close: "17:00", lastEntry: "15:30" },
      { from: "11-30", to: "12-18", open: "09:00", close: "17:00", lastEntry: "15:30" },
      { from: "12-19", to: "01-04", open: "08:30", close: "17:00", lastEntry: "15:30" },
    ],
    source: "https://statuecitycruises.com/plan-your-visit/schedule",
  },
  {
    names: /\bamerican museum of natural history\b|\bamnh\b/i,
    city: NEW_YORK,
    rules: [{ thanksgiving: true }, day("2026-12-25")],
    // The holiday season's later evenings, as this season's page lists them.
    hours: [
      { from: "11-28", to: "11-28", open: "09:00", close: "20:00" },
      { from: "11-27", to: "11-29", open: "09:00", close: "17:30" },
      { from: "12-05", to: "12-05", open: "10:00", close: "20:00" },
      { from: "12-19", to: "12-19", open: "10:00", close: "20:00" },
      { from: "12-26", to: "12-30", open: "09:00", close: "20:00" },
      { from: "01-02", to: "01-02", open: "10:00", close: "20:00" },
      { from: "01-09", to: "01-09", open: "10:00", close: "20:00" },
      { from: "01-16", to: "01-16", open: "10:00", close: "20:00" },
      { from: "01-23", to: "01-23", open: "10:00", close: "20:00" },
      { from: "01-30", to: "01-30", open: "10:00", close: "20:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "17:30" },
    ],
    hoursSource: "https://www.amnh.org/plan-your-visit/hours",
    source: "https://www.amnh.org/plan-your-visit",
  },
  // Mexico City
  {
    names: /\bmuseo nacional de antropolog[ií]a\b|\bnational museum of anthropology\b|\bmuseo (?:nazionale )?di antropologia\b|\bmuseu nacional de antropologia\b/i,
    city: MEXICO_CITY,
    rules: [{ weekly: ["Monday"] }],
    hours: [
      { from: "01-01", to: "12-31", open: "09:00", close: "18:00" },
    ],
    hoursSource: "https://www.inah.gob.mx/images/boletines/2026/187/Boletin_187.pdf",
    source: "https://www.mna.inah.gob.mx/",
  },
  // Kanazawa
  {
    names: /\bkenroku-?en\b|兼六園/i,
    city: KANAZAWA,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "03-01", to: "10-15", open: "07:00", close: "18:00" },
      { from: "10-16", to: "02-29", open: "08:00", close: "17:00" },
    ],
    source: "https://shiro-niwa.pref.ishikawa.lg.jp/kenrokuen-garden/e/info.html",
  },
  // Kyoto
  {
    names: /\bkinkaku-?ji\b|\bgolden pavilion\b|\bpabell[oó]n dorado\b|\bpadiglione d.oro\b|\bpavilh[aã]o dourado\b|金閣寺/i,
    city: KYOTO,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "17:00" }],
    source: "https://www.shokoku-ji.jp/en/kinkakuji/faq/",
  },
  {
    names: /\bginkaku-?ji\b|\bsilver pavilion\b|\bpabell[oó]n de plata\b|\bpadiglione d.argento\b|\bpavilh[aã]o de prata\b|銀閣寺/i,
    city: KYOTO,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "03-01", to: "11-30", open: "08:30", close: "17:20", lastEntry: "17:00" },
      { from: "12-01", to: "02-29", open: "09:00", close: "16:50", lastEntry: "16:30" },
    ],
    source: "https://www.shokoku-ji.jp/en/ginkakuji/faq/",
  },
  {
    // Its spring and autumn night openings keep their hours: a stop named for the night isn't checked (visit-hours.ts).
    names: /\bkiyomizu-?dera\b|清水寺/i,
    city: KYOTO,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "07-01", to: "08-31", open: "06:00", close: "18:30" },
      { from: "01-01", to: "12-31", open: "06:00", close: "18:00" },
    ],
    source: "https://www.kiyomizudera.or.jp/access.php",
  },
  {
    // The castle; its Ninomaru Palace also shuts some Tuesdays, which the list doesn't hold.
    names: /\bnij[oō]-?j[oō]\b|\bnij[oō] castle\b|\bcastillo (?:de )?nij[oō]\b|\bcastello (?:di )?nij[oō]\b|\bcastelo (?:de )?nij[oō]\b|二条城/i,
    city: KYOTO,
    rules: [yearly("12-29", "12-31")],
    hours: [{ from: "01-01", to: "12-31", open: "08:45", close: "17:00", lastEntry: "16:00" }],
    source: "https://nijo-jocastle.city.kyoto.lg.jp/guide/annai/",
  },
  {
    names: /\btenry[uū]-?ji\b|天龍寺/i,
    city: KYOTO,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "08:30", close: "17:00", lastEntry: "16:50" }],
    source: "https://www.tenryuji.com/en/visit/index.html",
  },
  // Nara
  {
    names: /\bt[oō]dai-?ji\b|東大寺/i,
    city: NARA_KYOTO_OSAKA,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "04-01", to: "10-31", open: "07:30", close: "17:30" },
      { from: "11-01", to: "03-31", open: "08:00", close: "17:00" },
    ],
    source: "https://www.todaiji.or.jp/en/information/haikan/",
  },
  // Athens
  {
    // The site itself: the Acropolis Museum below it keeps other hours.
    names: /\bacropol(?:is|i|e)\b|\bacr[oó]pol(?:e|is)\b|\bparthenon\b|\bpartenone\b|\bparten[oó]n\b|ακρόπολη/i,
    notNames: /\bmuse(?:um|o|u)\b|μουσείο/i,
    city: ATHENS,
    rules: [yearly("01-01"), yearly("03-25"), yearly("05-01"), { easter: "orthodox" }, yearly("12-25", "12-26")],
    hours: [
      { from: "04-01", to: "08-31", open: "08:00", close: "20:00", lastEntry: "19:40" },
      { from: "09-01", to: "09-15", open: "08:00", close: "19:30", lastEntry: "19:10" },
      { from: "09-16", to: "09-30", open: "08:00", close: "19:00", lastEntry: "18:40" },
      { from: "10-01", to: "10-15", open: "08:00", close: "18:30", lastEntry: "18:10" },
      { from: "10-16", to: "10-31", open: "08:00", close: "18:00", lastEntry: "17:40" },
      { from: "11-01", to: "03-31", open: "08:00", close: "17:00", lastEntry: "16:40" },
    ],
    source: "https://www.hh.gr/en/?p=1582",
  },
  {
    names: /\bancient agora\b|\bagora of athens\b|\bathenian agora\b|\b[aá]gora (?:antigua|antica|antiga)\b|αρχαία αγορά/i,
    notNames: /\broman agora\b|\b[aá]gora romana\b/i,
    city: ATHENS,
    rules: [yearly("01-01"), yearly("03-25"), yearly("05-01"), { easter: "orthodox" }, yearly("12-25", "12-26")],
    // Last entry 20 minutes before closing. September and October hold the later of the page's table and its notice.
    hours: [
      { from: "04-01", to: "08-31", open: "08:00", close: "20:00", lastEntry: "19:40" },
      { from: "09-01", to: "10-31", open: "08:00", close: "19:30", lastEntry: "19:10" },
      { from: "01-01", to: "12-31", open: "08:00", close: "17:00", lastEntry: "16:40" },
    ],
    source: "https://www.hh.gr/en/destinations/ancient-agora-athens/",
  },
  // Granada
  {
    // A viewpoint across the valley isn't a visit.
    names: /\balhambra\b|\bgeneralife\b/i,
    notNames: /\bmirador\b|\bviews?\b|\bvista\b|\bviewpoint\b/i,
    city: GRANADA,
    rules: [yearly("12-25"), yearly("01-01")],
    hours: [
      { from: "04-01", to: "10-14", open: "08:30", close: "20:00" },
      { from: "10-15", to: "03-31", open: "08:30", close: "18:00" },
    ],
    source: "https://www.alhambra-patronato.es/en/visit/opening-hours-and-prices",
  },
  // London
  {
    // Sundays are for worship only. Its opening-times page: 9:30 to 4:30, last entry 3:30; Saturdays 9:00 to 4:00.
    names: /\bwestminster abbey\b|\babad[ií]a de westminster\b|\babbazia di westminster\b/i,
    city: LONDON,
    rules: [{ weekly: ["Sunday"] }, yearly("12-25")],
    hours: [
      { from: "01-01", to: "12-31", days: ["Saturday"], open: "09:00", close: "16:00", lastEntry: "15:00" },
      { from: "01-01", to: "12-31", open: "09:30", close: "16:30", lastEntry: "15:30" },
    ],
    hoursSource: "https://www.westminster-abbey.org/visit-us/opening-times-and-prices/",
    source: "https://www.westminster-abbey.org/faq",
  },
  // Edinburgh
  {
    names: /\bedinburgh castle\b|\bcastillo de edimburgo\b|\bcastello di edimburgo\b|\bcastelo de edimburgo\b/i,
    city: EDINBURGH,
    rules: [yearly("12-25", "12-26")],
    hours: [
      { from: "12-24", to: "12-24", open: "09:30", close: "16:00", lastEntry: "15:00" },
      { from: "01-01", to: "01-01", open: "11:00", close: "17:00", lastEntry: "16:00" },
      { from: "04-01", to: "09-30", open: "09:30", close: "18:00", lastEntry: "17:00" },
      { from: "10-01", to: "03-31", open: "09:30", close: "17:00", lastEntry: "16:00" },
    ],
    source: "https://www.edinburghcastle.scot/plan-your-visit/opening-times/",
  },
  // Bavaria
  {
    names: /\bneuschwanstein\b/i,
    city: BAVARIA,
    rules: [yearly("12-24", "12-25"), yearly("12-31", "01-01")],
    hours: [
      { from: "03-28", to: "10-15", open: "09:00", close: "18:00" },
      { from: "10-16", to: "03-27", open: "10:00", close: "16:00" },
    ],
    source: "https://www.neuschwanstein.de/englisch/tourist/opening.htm",
  },
  // London
  {
    names: /\btate modern\b/i,
    city: LONDON,
    rules: [yearly("12-24", "12-26")],
    hours: [
      { from: "01-01", to: "12-31", days: ["Friday", "Saturday"], open: "10:00", close: "21:00", lastEntry: "20:30" },
      { from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:30" },
    ],
    source: "https://www.tate.org.uk/visit/tate-modern",
  },
  // Paris
  {
    names: /\bmus[eé]e rodin\b|\brodin museum\b|\bmuseo rodin\b|\bmuseu rodin\b/i,
    city: PARIS,
    rules: [{ weekly: ["Monday"] }, yearly("01-01"), yearly("05-01"), yearly("12-25")],
    hours: [
      { from: "12-24", to: "12-24", open: "10:00", close: "17:30", lastEntry: "16:45" },
      { from: "12-31", to: "12-31", open: "10:00", close: "17:30", lastEntry: "16:45" },
      { from: "01-01", to: "12-31", open: "10:00", close: "18:30", lastEntry: "17:45" },
    ],
    source: "https://www.musee-rodin.fr/en/plan-your-visit/plan-your-visit-musee-rodin",
  },
  // Vienna
  {
    // The Upper Belvedere; the Lower Belvedere keeps other hours.
    names: /\bupper belvedere\b|\bbelvedere (?:palace|museum)\b|\bschloss belvedere\b|\boberes belvedere\b|\bpalacio (?:del )?belvedere\b|\bpalazzo belvedere\b|\bpal[aá]cio belvedere\b/i,
    notNames: /\blower belvedere\b|\bunteres belvedere\b/i,
    city: VIENNA,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "18:00" }],
    source: "https://www.belvedere.at/en/visit/upper-belvedere",
  },
  // New York
  {
    names: /\bwhitney museum\b|\bthe whitney\b/i,
    city: NEW_YORK,
    rules: [{ weekly: ["Tuesday"] }, { thanksgiving: true }, yearly("12-25")],
    // Open on the two Tuesdays before New Year.
    openOn: ["2026-12-22", "2026-12-29"],
    hours: [
      { from: "12-24", to: "12-24", open: "10:30", close: "17:00" },
      { from: "12-31", to: "12-31", open: "10:30", close: "17:00" },
      { from: "01-01", to: "12-31", days: ["Friday"], open: "10:30", close: "22:00" },
      { from: "01-01", to: "12-31", open: "10:30", close: "18:00" },
    ],
    source: "https://whitney.org/visit",
  },
  // Hanoi
  {
    names: /\btemple of literature\b|\bv[aă]n mi[eế]u\b|\bquoc tu giam\b|\btempio della letteratura\b|\btemplo de la literatura\b|\btemplo da literatura\b/i,
    city: HANOI,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "08:00", close: "17:00" }],
    source: "https://vanmieu.gov.vn/en/introduction/visitor-information",
  },
  {
    names: /\bmuseum of ethnology\b|\bmuseo (?:vietnamita )?de etnolog[ií]a\b|\bmuseo (?:vietnamita )?di etnologia\b|\bmuseu (?:vietnamita )?de etnologia\b/i,
    city: HANOI,
    rules: [{ weekly: ["Monday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "08:30", close: "17:30" }],
    source: "https://vme-en.vass.gov.vn/",
  },
  // Bali
  {
    names: /\btirta empul\b/i,
    city: BALI,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "08:00", close: "18:00" }],
    source: "https://www.indonesia.travel/id-id/travel-ideas/pilgrimage/pura-tirta-empul/",
  },
  {
    names: /\bmonkey forest\b|\bmandala suci wenara wana\b|\bforesta (?:sacra )?delle scimmie\b|\bbosque (?:sagrado )?de (?:los )?monos\b|\bfloresta (?:sagrada )?dos macacos\b/i,
    city: BALI,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "18:00", lastEntry: "17:00" }],
    source: "https://monkeyforestubud.com/visit/",
  },
  // Goa
  {
    names: /\bbom jesus\b/i,
    city: GOA,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "01-01", to: "12-31", days: ["Sunday"], open: "10:30", close: "18:30" },
      { from: "01-01", to: "12-31", open: "09:00", close: "18:30" },
    ],
    source: "https://www.goa.gov.in/places/basilica-church-for-churches/",
  },
  // Munnar
  {
    // Shut while the Nilgiri tahr calve. Its page gives the entry window (8:00 to 14:00) but no closing time: no hours.
    names: /\beravikulam\b|\brajamala\b/i,
    city: MUNNAR,
    rules: [yearly("02-01", "03-31")],
    source: "https://eravikulamnationalpark.in/",
  },
  // Osaka
  {
    // The main tower; the park around it stays open. The castle's own pages state no hours: the city's tourism bureau.
    names: /\bosaka castle\b|\bosaka-?jo\b|\bcastillo de osaka\b|\bcastello di osaka\b|\bcastelo de osaka\b|大阪城/i,
    notNames: /\bpark\b|\bparque\b|\bparco\b|公園/i,
    city: OSAKA,
    rules: [yearly("12-28", "01-01")],
    hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "18:00", lastEntry: "17:30" }],
    source: "https://osaka-info.jp/en/spot/osaka-castle-main-keep/",
  },
  // Tokyo
  {
    names: /\btokyo skytree\b|\bskytree\b|東京スカイツリー/i,
    notNames: /\bskytree town\b|\bsolamachi\b/i,
    city: TOKYO,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "01-01", to: "12-31", days: ["Saturday", "Sunday"], open: "09:00", close: "22:00", lastEntry: "21:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "22:00", lastEntry: "21:00" },
    ],
    source: "https://en.tokyo-skytree.jp/open-hours/day_hours/",
  },
  // Agra
  {
    // Open from half an hour before sunrise to half an hour before sunset: no clock hours to hold a visit to.
    names: /\btaj mahal\b|ताज महल/i,
    notNames: /\bhotel\b|\bpalace\b|\bmehtab\b|\bview(?:point)?\b/i,
    city: AGRA,
    rules: [{ weekly: ["Friday"] }],
    source: "https://tajmahal.gov.in/visiting-hours.aspx",
  },
  // Delhi
  {
    // Open on Mondays since February 2026; shut for the Independence Day preparations, about 15 July to 15 August.
    names: /\bred fort\b|\blal qil[ae]\b|\bfuerte rojo\b|\bforte rosso\b|\bforte vermelho\b|लाल किला/i,
    notNames: /\bagra\b/i,
    city: DELHI,
    rules: [yearly("07-15", "08-15")],
    source: "https://asi.paygov.org.in/asi-webapp/#/ticketbooking",
  },
  {
    names: /\bnational museum\b|\bmuseo nacional\b|\bmuseo nazionale\b|\bmuseu nacional\b/i,
    city: DELHI,
    rules: [{ weekly: ["Monday"] }, ...INDIA_NATIONAL_HOLIDAYS],
    hours: [
      { from: "01-01", to: "12-31", days: ["Saturday", "Sunday"], open: "10:00", close: "20:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "18:00" },
    ],
    source: "https://nationalmuseumindia.gov.in/en/visiting",
  },
  {
    names: /\bakshardham\b|अक्षरधाम/i,
    city: DELHI,
    rules: [{ weekly: ["Monday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "20:00", lastEntry: "18:30" }],
    source: "https://akshardham.com/visitor-info/",
  },
  {
    names: /\blotus temple\b|\bbah[aá]'?[ií] house of worship\b|\btempio del loto\b|\btemplo (?:del|do) l[oó]to\b|\btemplo (?:del|do) l[oó]tus\b/i,
    city: DELHI,
    rules: [{ weekly: ["Monday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "08:30", close: "18:00" }],
    source: "https://bahaihouseofworship.in/plan-a-visit/",
  },
  // Jodhpur
  {
    names: /\bmehrangarh\b/i,
    city: JODHPUR,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "17:00" }],
    source: "https://www.mehrangarh.org/visit/mehrangarh-museum/",
  },
  // Hyderabad
  {
    names: /\bsalar ?jung\b/i,
    city: HYDERABAD,
    rules: [{ weekly: ["Friday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:15" }],
    source: "https://salarjungmuseum.in/plan-your-visit/",
  },
  {
    names: /\bchow ?mahall?a\b/i,
    city: HYDERABAD,
    rules: [{ weekly: ["Friday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "17:00" }],
    source: "https://www.chowmahalla.in/visit/",
  },
  // Ajanta and Ellora
  {
    // The two official pages give different hours (sunrise to sunset, or 9:00 to 17:00): the closing day only.
    names: /\bajanta\b/i,
    city: AJANTA_ELLORA,
    rules: [{ weekly: ["Monday"] }],
    source: "https://asi.paygov.org.in/asi-webapp/#/ticketbooking",
  },
  {
    names: /\bellora\b|\bkailasa temple\b/i,
    city: AJANTA_ELLORA,
    rules: [{ weekly: ["Tuesday"] }],
    source: "https://asi.paygov.org.in/asi-webapp/#/ticketbooking",
  },
  // Mumbai
  {
    names: /\belephanta\b/i,
    city: MUMBAI,
    rules: [{ weekly: ["Monday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "17:30" }],
    source: "https://asi.nic.in/pages/m_category/isTicketed/monument/HQ",
  },
  {
    names: /\bchhatrapati shivaji maharaj vastu sangrahalaya\b|\bcsmvs\b|\bprince of wales museum\b/i,
    city: MUMBAI,
    rules: [yearly("05-01"), ...INDIA_NATIONAL_HOLIDAYS],
    hours: [{ from: "01-01", to: "12-31", open: "10:15", close: "18:00", lastEntry: "17:45" }],
    source: "https://www.csmvs.in/visit-us.html",
  },
  // Mysuru
  {
    // The palace's evening illumination is named as such and isn't held to these hours (lib/ai/visit-hours.ts).
    names: /\bmys(?:ore|uru) palace\b|\bamba vilas\b|\bpalazzo di mysore\b|\bpalacio de mysore\b|\bpal[aá]cio de mysore\b/i,
    city: MYSURU,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "17:30", lastEntry: "17:00" }],
    source: "https://karnatakatourism.org/en/attractions/mysuru-palace/",
  },
  // Kochi
  {
    names: /\bmattancherry palace\b|\bdutch palace\b|\bpalazzo olandese\b|\bpalacio holand[eé]s\b|\bpal[aá]cio holand[eê]s\b/i,
    city: KOCHI,
    rules: [{ weekly: ["Friday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "17:00" }],
    source: "https://www.keralatourism.org/destination/mattancherry-palace-kochi/178/",
  },
  // Chennai
  {
    // Also shut for Deepavali and Pongal, whose dates move: not held here.
    names: /\bgovernment museum\b|\begmore museum\b|\bmadras museum\b/i,
    city: CHENNAI,
    rules: [{ weekly: ["Friday"] }, ...INDIA_NATIONAL_HOLIDAYS],
    hours: [{ from: "01-01", to: "12-31", open: "10:30", close: "18:30" }],
    source: "https://govtmuseumchennai.org/",
  },
  // Paris
  {
    // Rome's Pantheon is listed above under Rome. The first working Monday of each month it opens at 12:00, which the
    // hours below don't hold.
    names: /\bpanth[eé]on\b|\bpante[oó]n\b|\bpante[aã]o\b/i,
    notNames: /\bsorbonne\b|\bwalk\b|\bpaseo\b|\bpasseggiata\b|\bpasseio\b|\bquart(?:er|ier|iere)\b|\bbarrio\b|\bbairro\b|\barea\b/i,
    city: PARIS,
    rules: [yearly("01-01"), yearly("05-01"), yearly("12-25")],
    hours: [
      { from: "12-24", to: "12-24", open: "10:00", close: "17:00", lastEntry: "16:15" },
      { from: "12-31", to: "12-31", open: "10:00", close: "17:00", lastEntry: "16:15" },
      { from: "04-01", to: "09-30", open: "10:00", close: "18:30", lastEntry: "17:45" },
      { from: "10-01", to: "03-31", open: "10:00", close: "18:00", lastEntry: "17:15" },
    ],
    source: "https://www.paris-pantheon.fr/en/visit/practical-information",
  },
  {
    names: /\bcarnavalet\b/i,
    city: PARIS,
    rules: [{ weekly: ["Monday"] }, yearly("01-01"), yearly("05-01"), yearly("12-25")],
    hours: [
      { from: "12-24", to: "12-24", open: "10:00", close: "17:00" },
      { from: "12-31", to: "12-31", open: "10:00", close: "17:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:15" },
    ],
    source: "https://www.carnavalet.paris.fr/visiter/informations-pratiques",
  },
  // London
  {
    names: /\btower of london\b|\btorre de londres\b|\btorre di londra\b/i,
    city: LONDON,
    rules: [yearly("12-24", "12-26"), yearly("01-01")],
    hours: [
      { from: "03-01", to: "10-31", days: ["Sunday", "Monday"], open: "10:00", close: "17:30", lastEntry: "17:00" },
      { from: "03-01", to: "10-31", open: "09:00", close: "17:30", lastEntry: "17:00" },
      { from: "11-01", to: "02-29", days: ["Sunday", "Monday"], open: "10:00", close: "16:30", lastEntry: "16:00" },
      { from: "11-01", to: "02-29", open: "09:00", close: "16:30", lastEntry: "16:00" },
    ],
    // Historic Royal Palaces' own access guide: its hours page turns away automated reads.
    source: "https://media.hrp.org.uk/media/qgtbo2vf/tower-of-london-access-guide.pdf",
  },
  {
    names: /\bvictoria (?:and|&) albert\b|\bv ?& ?a (?:museum|south kensington)\b|\bmuseo victoria (?:y|e) alberto\b/i,
    city: LONDON,
    rules: [yearly("12-24", "12-26")],
    hours: [
      { from: "01-01", to: "12-31", days: ["Friday"], open: "10:00", close: "22:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "17:45" },
    ],
    source: "https://www.vam.ac.uk/south-kensington/visit",
  },
  { names: /\bcamden (?:lock )?market\b|\bmercado de camden\b|\bmercato di camden\b/i, city: LONDON, rules: [yearly("12-25")], source: "https://camdenmarket.com/faqs/when-are-you-open" },
  {
    names: /\blondon eye\b|\bocchio di londra\b|\bolho de londres\b|\bojo de londres\b/i,
    city: LONDON,
    // Shut on Christmas Day, and for its yearly maintenance "throughout January" (the page's FAQ).
    rules: [yearly("12-25"), { from: "2027-01-01", to: "2027-01-31" }],
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "20:30", lastEntry: "19:45" }],
    source: "https://www.londoneye.com/plan-your-visit/before-you-visit/opening-hours/",
  },
  // Kraków
  {
    names: /\bwawel (?:royal )?castle\b|\broyal castle (?:on|at) wawel\b|\bzamek kr[oó]lewski\b|\bcastello (?:reale )?(?:del |di )?wawel\b|\bcastillo (?:real )?de wawel\b|\bcastelo (?:real )?de wawel\b/i,
    // The cathedral and the dragon's den on the same hill are others' to open; on 26 December only the castle's
    // underground tour opens, which plans name apart.
    notNames: /\bcathedral\b|\bcattedrale\b|\bcatedral\b|\bkatedra\b|\bdragon\b|\bdrago\b|\bdrag[aã]o\b|\bunderground\b|\bsotterrane[io]\b|\bsubterr[aâ]neo\b/i,
    city: KRAKOW,
    rules: [{ from: "2026-12-24", to: "2026-12-26" }, { from: "2027-01-01", to: "2027-01-01" }],
    hours: [
      { from: "11-01", to: "03-31", days: ["Monday"], open: "10:00", close: "16:00", lastEntry: "15:00" },
      { from: "11-01", to: "03-31", open: "09:00", close: "17:00", lastEntry: "16:00" },
    ],
    source: "https://wawel.krakow.pl/en/what-to-see",
  },
  {
    // The gallery upstairs in the Cloth Hall, not the hall's market stalls, which open every day.
    names: /\bgallery of 19th[- ]century polish art\b|\b19th[- ]century polish art\b|\bsukiennice (?:museum|gallery)\b|\bgaleria sztuki polskiej xix\b|\bmuseo (?:de |di )?(?:las |le )?sukiennice\b/i,
    city: KRAKOW,
    rules: [{ weekly: ["Monday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "18:00" }],
    source: "https://mnk.pl/en/opening-hours/",
  },
  {
    names: /\bbarbican\b|\bbarbakan\b|\bbarbacana?\b|\bbarbac[aã]\b/i,
    city: KRAKOW,
    // The branch page reads "Oddział tymczasowo zamknięty" (temporarily closed); it opens for the tourist season.
    rules: [{ from: "2026-11-15", to: "2027-03-31" }],
    source: "https://muzeumkrakowa.pl/oddzialy/barbakan",
  },
  {
    names: /\bschindler'?s? (?:enamel )?factory\b|\boskar schindler\b|\bfabryka emalia\b|\bfabryka schindlera\b|\bfabbrica (?:di )?schindler\b|\bf[aá]brica (?:de )?schindler\b/i,
    city: KRAKOW,
    rules: [{ nth: "Tuesday", of: [1] }, { from: "2026-12-24", to: "2026-12-25" }, { from: "2027-01-01", to: "2027-01-01" }, { from: "2027-01-06", to: "2027-01-06" }],
    hours: [
      { from: "12-26", to: "12-26", open: "10:00", close: "18:00" },
      { from: "12-31", to: "12-31", open: "10:00", close: "15:00" },
      { from: "01-01", to: "12-31", days: ["Monday"], open: "10:00", close: "15:00" },
      { from: "01-01", to: "12-31", open: "09:00", close: "20:00" },
    ],
    source: "https://muzeumkrakowa.pl/godziny-otwarcia-i-ceny-biletow",
  },
  {
    names: /\brynek underground\b|\bpodziemia rynku\b|\brynek podziemny\b|\bmain (?:market )?square underground\b|\bunderground museum (?:of|under|beneath) the (?:main )?market square\b/i,
    city: KRAKOW,
    rules: [{ nth: "Monday", of: [2] }, { from: "2026-12-24", to: "2026-12-25" }, { from: "2027-01-01", to: "2027-01-01" }, { from: "2027-01-06", to: "2027-01-06" }],
    hours: [
      { from: "12-26", to: "12-26", open: "10:00", close: "18:00" },
      { from: "12-31", to: "12-31", open: "10:00", close: "15:00" },
      { from: "01-01", to: "12-31", days: ["Tuesday"], open: "10:00", close: "15:00" },
      { from: "01-01", to: "12-31", days: ["Friday", "Saturday", "Sunday"], open: "10:00", close: "20:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "19:00" },
    ],
    source: "https://muzeumkrakowa.pl/godziny-otwarcia-i-ceny-biletow",
  },
  // Edinburgh
  {
    names: /\bnational museum of scotland\b|\bmuseo nacional de escocia\b|\bmuseo nazionale di scozia\b|\bmuseu nacional da esc[oó]cia\b/i,
    city: EDINBURGH,
    rules: [yearly("12-25")],
    hours: [
      { from: "12-26", to: "12-26", open: "12:00", close: "17:00" },
      { from: "01-01", to: "01-01", open: "12:00", close: "17:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "17:00" },
    ],
    source: "https://www.nms.ac.uk/national-museum-of-scotland",
  },
  // Barcelona
  {
    names: /\bmuse(?:u|o|um) picasso\b|\bpicasso museum\b|\bmus[eé]e picasso\b/i,
    city: BARCELONA,
    rules: [{ weekly: ["Monday"] }, yearly("01-01"), yearly("05-01"), yearly("06-24"), yearly("12-25")],
    hours: [
      { from: "12-24", to: "12-24", open: "10:00", close: "14:00", lastEntry: "13:30" },
      { from: "12-31", to: "12-31", open: "10:00", close: "14:00", lastEntry: "13:30" },
      { from: "01-01", to: "12-31", open: "10:00", close: "19:00", lastEntry: "18:30" },
    ],
    source: "https://museupicassobcn.cat/en/plan-your-visit/buy-tickets-and-opening-hours",
  },
  // Its own pages give three different sets of hours: none held here.
  // No word boundary after the "ó": a boundary only follows a letter of a to z.
  { names: /\bcasa batll[oó]/i, city: BARCELONA, rules: OPEN_EVERY_DAY, source: "https://www.casabatllo.es/en/visit/" },
  {
    // Its page lists dated closures, not a standing rule: Christmas Day, and a week of January. The evening
    // shows keep other hours and are left out. No word boundary after the "à": one only follows a to z.
    names: /\bcasa mil[aà]|\bla pedrera\b/i,
    notNames: /\bnight\b|\bnoche\b|\bnotte\b|\bnoite\b|\bnit\b|\bjazz\b/i,
    city: BARCELONA,
    rules: [day("2026-12-25"), { from: "2027-01-11", to: "2027-01-17" }],
    hours: [
      { from: "01-01", to: "01-01", open: "11:00", close: "20:30" },
      { from: "12-26", to: "01-03", open: "09:00", close: "20:30" },
      { from: "11-02", to: "02-25", open: "09:00", close: "18:30" },
      { from: "02-26", to: "11-01", open: "09:00", close: "20:30" },
    ],
    source: "https://www.lapedrera.com/en/practical-information/",
  },
  // Madrid
  {
    names: /\bmuseo (?:nacional )?del prado\b|\bprado museum\b|\bmus[eé]e du prado\b|\bmuseu do prado\b|\bthe prado\b/i,
    city: MADRID,
    rules: [yearly("01-01"), yearly("05-01"), yearly("12-25")],
    hours: [
      { from: "12-24", to: "12-24", open: "10:00", close: "14:00", lastEntry: "13:30" },
      { from: "12-31", to: "12-31", open: "10:00", close: "14:00", lastEntry: "13:30" },
      { from: "01-06", to: "01-06", open: "10:00", close: "14:00", lastEntry: "13:30" },
      { from: "01-01", to: "12-31", days: ["Sunday"], open: "10:00", close: "19:00", lastEntry: "18:30" },
      { from: "01-01", to: "12-31", open: "10:00", close: "20:00", lastEntry: "19:30" },
    ],
    // The museum's own 2026 visitor plan: its website turns away automated reads.
    source: "https://content3.cdnprado.net/doclinks/pdf/visita/plano/m/2026/plano_esp.pdf",
  },
  {
    // 15 May and 9 November follow Madrid's holiday calendar, which the museum says can move them.
    names: /\breina sof[ií]a\b|\bqueen sof[ií]a\b/i,
    city: MADRID,
    rules: [
      { weekly: ["Tuesday"] },
      yearly("01-01"),
      yearly("01-06"),
      yearly("05-01"),
      yearly("05-15"),
      yearly("11-09"),
      yearly("12-24", "12-25"),
      yearly("12-31"),
    ],
    hours: [
      { from: "01-01", to: "12-31", days: ["Sunday"], open: "10:00", close: "14:30", lastEntry: "14:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "21:00", lastEntry: "20:30" },
    ],
    source: "https://www.museoreinasofia.es/visita/horarios-tarifas/",
  },
  { names: /\bmercado de san miguel\b|\bsan miguel market\b/i, city: MADRID, rules: OPEN_EVERY_DAY, source: "https://mercadodesanmiguel.es/en/" },
  // New York
  {
    names: /\bchelsea market\b/i,
    city: NEW_YORK,
    rules: [yearly("12-25")],
    hours: [{ from: "01-01", to: "12-31", open: "07:00", close: "22:00" }],
    source: "https://www.chelseamarket.com/visit",
  },
  // The most planned sights that had no hours here, from their official pages. Where a page leaves room, a row
  // takes the earlier opening and the later closing, so a visit in time is never moved.
  // Kyoto
  {
    // The Tsutenkyo bridge and the abbot's garden; from mid-November to early December they open half an hour early.
    names: /\btofuku-?ji\b|東福寺/i,
    city: KYOTO,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "04-01", to: "11-13", open: "09:00", close: "16:30", lastEntry: "16:00" },
      { from: "11-14", to: "12-06", open: "08:30", close: "16:30", lastEntry: "16:00" },
      { from: "01-01", to: "12-31", open: "09:00", close: "16:00", lastEntry: "15:30" },
    ],
    source: "https://tofukuji.jp/guide/",
  },
  // Osaka
  {
    names: /\bosaka museum of history\b|大阪歴史博物館|\bmuseo de historia de osaka\b|\bmuseo di storia di osaka\b|\bmuseu de hist[oó]ria de osaka\b/i,
    city: OSAKA,
    rules: [{ weekly: ["Tuesday"], holidayShift: "jp" }, yearly("12-28", "01-04")],
    hours: [{ from: "01-01", to: "12-31", open: "09:30", close: "17:00", lastEntry: "16:30" }],
    source: "https://www.osakamushis.jp/eng/index.html",
  },
  {
    // Its hours are set day by day: each month holds the earliest opening and the latest closing of its calendar.
    names: /\bkaiyukan\b|海遊館|\bosaka aquarium\b|\bacuario de osaka\b|\bacquario di osaka\b|\baqu[aá]rio de osaka\b/i,
    city: OSAKA,
    rules: [{ from: "2027-01-13", to: "2027-01-14" }],
    hours: [
      { from: "04-01", to: "04-30", open: "09:00", close: "20:00", lastEntry: "19:00" },
      { from: "05-01", to: "05-31", open: "08:00", close: "21:00", lastEntry: "20:00" },
      { from: "06-01", to: "06-30", open: "09:30", close: "20:00", lastEntry: "19:00" },
      { from: "07-01", to: "07-31", open: "08:30", close: "20:30", lastEntry: "19:30" },
      { from: "08-01", to: "09-30", open: "08:00", close: "21:00", lastEntry: "20:00" },
      { from: "10-01", to: "10-31", open: "08:30", close: "20:30", lastEntry: "19:30" },
      { from: "12-01", to: "12-31", open: "08:30", close: "20:30", lastEntry: "19:30" },
      { from: "01-01", to: "12-31", open: "08:30", close: "20:00", lastEntry: "19:00" },
    ],
    source: "https://www.kaiyukan.com/info/hours/",
  },
  {
    names: /\bumeda sky\b|梅田スカイビル|\bfloating garden observatory\b/i,
    city: OSAKA,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "09:30", close: "22:30", lastEntry: "22:00" }],
    source: "https://www.skybldg.co.jp/en/",
  },
  // Seoul: a palace shut on a public holiday's weekday opens and shuts the next day instead, which the rules don't hold.
  {
    names: /\bgyeongbok(?:gung)?\b|경복궁/i,
    city: SEOUL,
    rules: [{ weekly: ["Tuesday"] }],
    hours: [
      { from: "03-01", to: "05-31", open: "09:00", close: "18:00", lastEntry: "17:00" },
      { from: "06-01", to: "08-31", open: "09:00", close: "18:30", lastEntry: "17:30" },
      { from: "09-01", to: "10-31", open: "09:00", close: "18:00", lastEntry: "17:00" },
      { from: "01-01", to: "12-31", open: "09:00", close: "17:00", lastEntry: "16:00" },
    ],
    source: "https://royal.khs.go.kr/ROYAL/contents/R702000000.do?schGroupCode=gbg",
  },
  {
    // The palace; its Secret Garden is a separate, timed tour.
    names: /\bchangdeok(?:gung)?\b|창덕궁/i,
    city: SEOUL,
    rules: [{ weekly: ["Monday"] }],
    hours: [
      { from: "02-01", to: "05-31", open: "09:00", close: "18:00", lastEntry: "17:00" },
      { from: "06-01", to: "08-31", open: "09:00", close: "18:30", lastEntry: "17:30" },
      { from: "09-01", to: "10-31", open: "09:00", close: "18:00", lastEntry: "17:00" },
      { from: "01-01", to: "12-31", open: "09:00", close: "17:30", lastEntry: "16:30" },
    ],
    source: "https://royal.khs.go.kr/ROYAL/contents/R702000000.do?schGroupCode=cdg",
  },
  {
    // The royal shrine, not the park in front of it. On Mondays, Thursdays and Fridays it is seen on timed tours only.
    names: /\bjongmyo\b(?!\s*(?:plaza|citizens?|park))|종묘(?!광장|시민)/i,
    city: SEOUL,
    rules: [{ weekly: ["Tuesday"] }],
    hours: [
      { from: "02-01", to: "05-31", open: "09:00", close: "18:00", lastEntry: "17:00" },
      { from: "06-01", to: "08-31", open: "09:00", close: "18:30", lastEntry: "17:30" },
      { from: "09-01", to: "10-31", open: "09:00", close: "18:00", lastEntry: "17:00" },
      { from: "01-01", to: "12-31", open: "09:00", close: "17:30", lastEntry: "16:30" },
    ],
    source: "https://royal.khs.go.kr/ROYAL/contents/R702000000.do",
  },
  {
    // The palace, not the stone-wall road beside it (open at all hours).
    names: /\bdeoksu(?:gung)?\b(?!\s*(?:palace\s*)?(?:stone\s*-?\s*wall|doldam))|덕수궁(?!\s*돌담)/i,
    city: SEOUL,
    rules: [{ weekly: ["Monday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "21:00", lastEntry: "20:00" }],
    source: "https://royal.khs.go.kr/ROYAL/contents/R702000000.do",
  },
  {
    names: /\bchanggyeong(?:gung)?\b|창경궁/i,
    city: SEOUL,
    rules: [{ weekly: ["Monday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "21:00", lastEntry: "20:00" }],
    source: "https://royal.khs.go.kr/ROYAL/contents/R702000000.do",
  },
  {
    names: /\bleeum\b|리움/i,
    city: SEOUL,
    rules: [{ weekly: ["Monday"] }, yearly("01-01")],
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:30" }],
    source: "https://www.leeumhoam.org/leeum/info/visit",
  },
  {
    // Its busiest lanes are a special management area: visitors only from 10:00 to 17:00.
    names: /\bbukchon\b|북촌/i,
    city: SEOUL,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "17:00" }],
    source: "https://english.seoul.go.kr/notice-on-restrictions-for-tourist-visits-to-bukchon-special-management-area-effective-from-november-2024/",
  },
  {
    // The observatory: open every day of the year, to 22:30 on weekdays and 23:00 at weekends (and on holidays, which
    // the list doesn't date here), closed to new visitors half an hour before. Weather may change the hours.
    names: /\bn ?seoul tower\b|\bnamsan (?:seoul )?tower\b|\btorre (?:n )?(?:de |di |da )?(?:seoul|se[uú]l)\b|\btorre namsan\b|남산서울타워|엔서울타워/i,
    city: SEOUL,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "01-01", to: "12-31", days: ["Saturday", "Sunday"], open: "10:00", close: "23:00", lastEntry: "22:30" },
      { from: "01-01", to: "12-31", open: "10:00", close: "22:30", lastEntry: "22:00" },
    ],
    source: "https://www.nseoultower.co.kr/eng/visit/use.asp",
  },
  // Bangkok
  {
    names: /\bbangkok art (?:and|&) culture cent(?:re|er)\b|\bbacc\b/i,
    city: BANGKOK,
    rules: [{ weekly: ["Monday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "20:00" }],
    source: "https://www.bacc.or.th/en/plan-your-visit",
  },
  {
    // Wednesday to Sunday. Its December 2026 calendar also shuts it on 16 December (Queen Sirikit's royal cremation)
    // and opens only the Buddhaisawan Chapel on 28, 29 and 31 December; the chapel isn't held to the museum's days.
    // Its later months' calendars weren't out on 2 December.
    names: /\bbangkok national museum\b|\bnational museum,? bangkok\b|\bnational museum of bangkok\b|\bmuseo nacional de bangkok\b|\bmuseo nazionale di bangkok\b|\bmuseu nacional de bang(?:kok|uecoque)\b|พิพิธภัณฑสถานแห่งชาติ\s*พระนคร/i,
    notNames: /\bbuddhaisawan\b/i,
    city: BANGKOK,
    rules: [{ weekly: ["Monday", "Tuesday"] }, day("2026-12-16"), day("2026-12-31")],
    hours: [{ from: "01-01", to: "12-31", open: "08:30", close: "16:00" }],
    source: "https://www.finearts.go.th/museumbangkok/view/67198",
  },
  // Rome
  {
    // The basilica, not the square in front of it.
    names: /\bst\.? peter'?s basilica\b|\bsaint peter'?s basilica\b|\bbas[ií]lica de san pedro\b|\bbasilica di san pietro\b|\bbas[ií]lica de s[aã]o pedro\b/i,
    city: ROME,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "03-29", to: "10-25", open: "07:00", close: "20:00" },
      { from: "01-01", to: "12-31", open: "07:00", close: "19:00" },
    ],
    source: "https://www.basilicasanpietro.va/en/opening-hours",
  },
  // Paris
  {
    // Its gates open and shut with the daylight, changing every fortnight.
    names: /\bjardin du luxembourg\b|\bluxembourg gardens?\b|\bjard[ií]n de luxemburgo\b|\bgiardin[oi] del lussemburgo\b|\bjardim do luxemburgo\b/i,
    city: PARIS,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "01-01", to: "01-15", open: "08:15", close: "16:45" },
      { from: "01-16", to: "01-31", open: "08:15", close: "17:00" },
      { from: "02-01", to: "02-15", open: "08:00", close: "17:30" },
      { from: "02-16", to: "02-29", open: "07:45", close: "17:45" },
      { from: "03-01", to: "03-15", open: "07:30", close: "18:15" },
      { from: "03-16", to: "03-24", open: "07:30", close: "18:30" },
      { from: "03-25", to: "03-31", open: "07:30", close: "19:30" },
      { from: "04-01", to: "04-15", open: "07:30", close: "20:00" },
      { from: "04-16", to: "04-30", open: "07:30", close: "20:15" },
      { from: "05-01", to: "05-15", open: "07:30", close: "20:45" },
      { from: "05-16", to: "05-31", open: "07:30", close: "21:00" },
      { from: "06-01", to: "06-15", open: "07:30", close: "21:15" },
      { from: "06-16", to: "06-30", open: "07:30", close: "21:30" },
      { from: "07-01", to: "07-15", open: "07:30", close: "21:15" },
      { from: "07-16", to: "07-31", open: "07:30", close: "21:00" },
      { from: "08-01", to: "08-15", open: "07:30", close: "20:45" },
      { from: "08-16", to: "08-31", open: "07:30", close: "20:15" },
      { from: "09-01", to: "09-15", open: "07:30", close: "19:45" },
      { from: "09-16", to: "09-30", open: "07:30", close: "19:15" },
      { from: "10-01", to: "10-15", open: "07:45", close: "18:45" },
      { from: "10-16", to: "10-30", open: "08:00", close: "18:15" },
      { from: "10-31", to: "10-31", open: "08:00", close: "17:15" },
      { from: "11-01", to: "11-15", open: "08:00", close: "17:00" },
      { from: "11-16", to: "11-30", open: "08:00", close: "16:45" },
      { from: "12-01", to: "12-31", open: "08:15", close: "16:30" },
    ],
    source: "https://jardin.senat.fr/infos-pratiques/horaires-douverture.html",
  },
  // A second batch of the most planned sights without hours, from their official pages, the same way.
  // Madrid
  {
    // The palace in Madrid, not the royal sites around it.
    names: /\bpalacio real\b|\broyal palace of madrid\b|\bmadrid royal palace\b|\bpalazzo reale di madrid\b|\bpal[aá]cio real de madri/i,
    notNames: /\baranjuez\b|\bla granja\b|\bel pardo\b|\briofr[ií]o\b/i,
    city: MADRID,
    rules: [yearly("01-01"), yearly("01-06"), yearly("05-01"), yearly("12-25")],
    hours: [
      { from: "12-24", to: "12-24", open: "10:00", close: "15:00", lastEntry: "14:00" },
      { from: "12-31", to: "12-31", open: "10:00", close: "15:00", lastEntry: "14:00" },
      { from: "01-01", to: "12-31", days: ["Sunday"], open: "10:00", close: "16:00", lastEntry: "15:00" },
      { from: "04-01", to: "09-30", open: "10:00", close: "19:00", lastEntry: "18:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:00" },
    ],
    source: "https://tickets.patrimonionacional.es/en/tickets/palacio-real-de-madrid",
  },
  {
    names: /\btemplo de debod\b|\btemple of debod\b|\btempio di debod\b/i,
    city: MADRID,
    rules: [{ weekly: ["Monday"] }, yearly("01-01"), yearly("01-06"), yearly("05-01"), yearly("12-24", "12-25"), yearly("12-31")],
    hours: [
      { from: "06-15", to: "09-15", open: "10:00", close: "19:00", lastEntry: "18:30" },
      { from: "01-01", to: "12-31", open: "10:00", close: "20:00", lastEntry: "19:30" },
    ],
    source: "https://www.madrid.es/portales/munimadrid/es/Inicio/El-Ayuntamiento/Moncloa-Aravaca/Direcciones-y-telefonos/Templo-de-Debod/?vgnextfmt=default&vgnextoid=13b432df1d51c010VgnVCM2000000c205a0aRCRD&vgnextchannel=a6d4d47ffee28010VgnVCM100000dc0ca8c0RCRD",
  },
  {
    // The park's gates; the palaces inside it keep their own hours.
    names: /\bparque del retiro\b|\bparque de el retiro\b|\bretiro park\b|\bbuen retiro\b|\bparco del retiro\b/i,
    notNames: /\bpalacio de cristal\b|\bcrystal palace\b|\bpalacio de vel[aá]zquez\b/i,
    city: MADRID,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "04-01", to: "09-30", open: "06:00", close: "23:59" },
      { from: "01-01", to: "12-31", open: "06:00", close: "22:00" },
    ],
    source: "https://www.madrid.es/portales/munimadrid/es/Inicio/El-Ayuntamiento/Parques-y-jardines/Patrimonio-Verde/Parques-en-Madrid/Jardines-de-El-Buen-Retiro/?vgnextfmt=default&vgnextoid=499561945d9ec210VgnVCM2000000c205a0aRCRD&vgnextchannel=38bb1914e7d4e210VgnVCM1000000b205a0aRCRD",
  },
  {
    names: /\balmudena\b/i,
    notNames: /\bcrypt\b|\bcripta\b/i,
    city: MADRID,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "07-01", to: "08-31", open: "10:00", close: "21:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "20:30" },
    ],
    source: "https://catedraldelaalmudena.es/catedral",
  },
  // Dubai
  {
    // Open for its season only: the season to 31 May 2027, then shut until the next (October, not yet dated).
    names: /\bmiracle garden\b/i,
    city: DUBAI,
    rules: [{ from: "2027-06-01", to: "2027-09-30" }],
    hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "21:00", lastEntry: "20:30" }],
    source: "https://www.dubaimiraclegarden.com/",
  },
  {
    names: /\bat the top\b|\bburj khalifa\b/i,
    city: DUBAI,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "07:00", close: "23:00" }],
    source: "https://www.emaar.com/en/at-the-top-burj-khalifa",
  },
  {
    names: /\bthe view at the palm\b|\bview at the palm\b/i,
    city: DUBAI,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "19:00" }],
    source: "https://www.theviewpalm.ae/en/standard-admission",
  },
  // New York
  {
    // Midtown's museum, not MoMA PS1 in Queens.
    names: /\bmuseum of modern art\b|\bmoma\b/i,
    notNames: /\bps ?1\b|\bsf ?moma\b|\bsan francisco\b/i,
    city: NEW_YORK,
    rules: [{ thanksgiving: true }, yearly("12-25")],
    hours: [
      { from: "01-01", to: "12-31", days: ["Friday"], open: "10:30", close: "20:30" },
      { from: "01-01", to: "12-31", open: "10:30", close: "17:30" },
    ],
    source: "https://www.moma.org/visit/",
  },
  {
    names: /\btop of the rock\b/i,
    city: NEW_YORK,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "08:00", close: "23:59", lastEntry: "23:10" }],
    source: "https://www.rockefellercenter.com/attractions/top-of-the-rock-observation-deck/",
  },
  {
    names: /\bhigh line\b/i,
    city: NEW_YORK,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "04-01", to: "11-30", open: "07:00", close: "22:00" },
      { from: "01-01", to: "12-31", open: "07:00", close: "20:00" },
    ],
    source: "https://www.thehighline.org/visit/",
  },
  // Sydney
  {
    // The gates shut with the light, from 17:00 in midwinter to 20:00 in summer.
    names: /\broyal botanic gardens?\b|\bbotanic gardens? sydney\b/i,
    city: SYDNEY,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "03-01", to: "03-31", open: "07:00", close: "18:30" },
      { from: "04-01", to: "04-30", open: "07:00", close: "18:00" },
      { from: "05-01", to: "05-31", open: "07:00", close: "17:30" },
      { from: "06-01", to: "07-31", open: "07:00", close: "17:00" },
      { from: "08-01", to: "08-31", open: "07:00", close: "17:30" },
      { from: "09-01", to: "09-30", open: "07:00", close: "18:00" },
      { from: "10-01", to: "10-31", open: "07:00", close: "19:30" },
      { from: "01-01", to: "12-31", open: "07:00", close: "20:00" },
    ],
    source: "https://www.botanicgardens.org.au/royal-botanic-garden-sydney/plan-your-visit",
  },
  {
    names: /\baustralian museum\b/i,
    city: SYDNEY,
    rules: [yearly("12-25")],
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "17:00" }],
    source: "https://australian.museum/visit/",
  },
  {
    names: /\bart gallery of new south wales\b|\bart gallery of nsw\b|\bagnsw\b/i,
    city: SYDNEY,
    rules: [yearly("12-25")],
    hours: [
      { from: "01-01", to: "12-31", days: ["Wednesday"], open: "10:00", close: "22:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "17:00" },
    ],
    source: "https://www.artgallery.nsw.gov.au/visit/plan-your-visit/",
  },
  // Santorini
  {
    // The excavation, not the lighthouse or the beaches of the same cape. Shut on Tuesdays in winter, which the rules
    // can't say for part of a year: left open then.
    names: /\bakrotiri\b/i,
    notNames: /\blighthouse\b|\bfaro\b|\bbeach\b|\bplaya\b|\bspiaggia\b|\bpraia\b/i,
    city: SANTORINI,
    rules: [yearly("01-01"), yearly("03-25"), yearly("05-01"), { easter: "orthodox" }, yearly("12-25", "12-26")],
    hours: [
      { from: "04-01", to: "10-31", days: ["Monday", "Thursday"], open: "08:30", close: "15:30", lastEntry: "15:10" },
      { from: "04-01", to: "08-31", open: "08:00", close: "20:00", lastEntry: "19:40" },
      { from: "09-01", to: "09-15", open: "08:00", close: "19:30", lastEntry: "19:10" },
      { from: "09-16", to: "09-30", open: "08:00", close: "19:00", lastEntry: "18:40" },
      { from: "10-01", to: "10-15", open: "08:00", close: "18:30", lastEntry: "18:10" },
      { from: "10-16", to: "10-31", open: "08:00", close: "18:00", lastEntry: "17:40" },
      { from: "01-01", to: "12-31", open: "08:30", close: "15:30", lastEntry: "15:10" },
    ],
    source: "https://www.hh.gr/en/destinations/akrotiri-thera/",
  },
  {
    names: /\bmuseum of prehistoric thera\b|\bprehistoric thera\b/i,
    city: SANTORINI,
    rules: [{ weekly: ["Tuesday"] }, yearly("01-01"), yearly("03-25"), yearly("05-01"), { easter: "orthodox" }, yearly("12-25", "12-26")],
    hours: [{ from: "01-01", to: "12-31", open: "08:30", close: "15:30", lastEntry: "15:10" }],
    source: "https://cyclades.culture.gov.gr/en/location/the-museum-of-prehistoric-thera/",
  },
  // Hanoi
  {
    // Mornings only, half an hour longer at weekends. The complex around it (the stilt house, the One Pillar Pagoda)
    // keeps longer hours: a stop named for them isn't held to these. Its yearly maintenance closure is dated each year.
    names: /\bho chi minh(?:'s)? mausoleum\b|\bmausoleo (?:de |di )?ho chi minh\b|\bmausol[eé]u (?:de )?ho chi minh\b/i,
    notNames: /\bcomplex\b|\bcomplejo\b|\bcomplesso\b|\bcomplexo\b|\bpresidential palace\b|\bstilt house\b|\bone pillar\b/i,
    city: HANOI,
    rules: [{ weekly: ["Monday", "Friday"] }],
    hours: [
      { from: "04-01", to: "10-31", days: ["Saturday", "Sunday"], open: "07:30", close: "11:00" },
      { from: "04-01", to: "10-31", open: "07:30", close: "10:30" },
      { from: "01-01", to: "12-31", days: ["Saturday", "Sunday"], open: "08:00", close: "11:30" },
      { from: "01-01", to: "12-31", open: "08:00", close: "11:00" },
    ],
    source: "https://en.bqllang.gov.vn/visiting-schedule.html",
  },
  {
    names: /\bimperial citadel of thang long\b|\bthang long (?:imperial )?citadel\b|\bho[aà]ng th[aà]nh th[aă]ng long\b/i,
    city: HANOI,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "08:00", close: "17:00" }],
    source: "https://hoangthanhthanglong.vn/",
  },
  {
    // Plans mostly call it the Vietnam Fine Arts Museum.
    names:
      /\bvietnam(?: national)? (?:museum of )?fine arts?(?: museum)?\b|\bnational (?:museum of )?fine arts? museum\b|\bmuseo (?:nacional )?de bellas artes de vietnam\b|\bmuseo (?:nazionale )?(?:di|delle) belle arti (?:del )?vietnam\b|\bmuseu (?:nacional )?de belas[- ]artes do vietn[aã]\b/i,
    city: HANOI,
    rules: [{ weekly: ["Monday"] }],
    hours: [{ from: "01-01", to: "12-31", open: "08:30", close: "17:00" }],
    source: "https://vnfam.vn/",
  },
  {
    // Shut on the first Monday of every month (dated through the checked window), open 8:00 to 12:00 and 13:30 to
    // 17:00: the list's hours hold one span a day, so they are left out rather than letting a visit run through the
    // midday closure. Tết 2027 isn't posted yet; in 2026 it shut the year's last day and the first (16-17 February).
    // Its 1 Trang Tien building has been shut since 15 December 2025; the one at 216 Tran Quang Khai is open.
    names:
      /\bvietnam(?:ese)? (?:national )?(?:museum of (?:vietnamese )?history|history museum)\b|\bnational museum of vietnamese history\b|\bmuseum of vietnamese history\b|\bmuseo (?:nacional )?de historia (?:de |del )?vietnam\b|\bmuseo (?:nazionale )?di storia (?:del )?vietnam\b|\bmuseu (?:nacional )?de hist[oó]ria do vietn[aã]\b/i,
    city: HANOI,
    rules: [day("2026-12-07"), day("2027-01-04"), day("2027-02-01"), day("2027-03-01")],
    unposted: [{ from: "2027-02-05", to: "2027-02-06" }],
    source: "https://baotanglichsu.vn/en/Articles/3196/opening-time",
  },
  // London
  {
    names: /\bbritish museum\b|\bmuseo brit[aá]nico\b|\bmuseu brit[aâ]nico\b/i,
    city: LONDON,
    rules: [yearly("12-24", "12-26")],
    hours: [
      { from: "01-01", to: "12-31", days: ["Friday"], open: "10:00", close: "20:30", lastEntry: "20:15" },
      { from: "01-01", to: "12-31", open: "10:00", close: "17:00", lastEntry: "16:45" },
    ],
    source: "https://www.britishmuseum.org/visit",
  },
  {
    names: /\bsky garden\b/i,
    city: LONDON,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "01-01", to: "12-31", days: ["Saturday", "Sunday"], open: "11:00", close: "21:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "18:00" },
    ],
    source: "https://skygarden.london/visit/getting-here-hours/",
  },
  // Paris
  {
    // The cathedral inside, not its square, its towers or a look at it from outside.
    names: /\bnotre[- ]dame\b/i,
    notNames: /\bexterior\b|\boutside\b|\bview\b|\bsquare\b|\bparvis\b|\bcrypt[e]?\b|\btowers?\b|\btours\b|\bsacr[eé]\b|\bmontmartre\b|\bbasilique\b/i,
    city: PARIS,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "01-01", to: "12-31", days: ["Thursday"], open: "07:50", close: "22:00", lastEntry: "21:30" },
      { from: "01-01", to: "12-31", days: ["Saturday", "Sunday"], open: "08:15", close: "19:30", lastEntry: "19:00" },
      { from: "01-01", to: "12-31", open: "07:50", close: "19:00", lastEntry: "18:30" },
    ],
    source: "https://www.notredamedeparis.fr/en/faq/opening-hours/",
  },
  {
    names: /\btuileries\b|\bjard[ií]n de las tuller[ií]as\b|\bjardim das tulherias\b/i,
    city: PARIS,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "06-01", to: "08-31", open: "07:00", close: "23:00" },
      { from: "04-01", to: "05-31", open: "07:00", close: "21:00" },
      { from: "09-01", to: "10-31", open: "07:00", close: "21:00" },
      { from: "01-01", to: "12-31", open: "07:30", close: "19:30" },
    ],
    source: "https://www.louvre.fr/en/visit/hours-admission",
  },
  {
    // The tower's floors and summit; a look at it from the Trocadéro, a cruise or its evening lights isn't a visit.
    names: /\beiffel\b/i,
    notNames: /\bview\b|\bsparkl|\blights?\b|\btrocad[eé]ro\b|\bchamp de mars\b|\bpicnic\b|\bphoto\b|\bseine\b|\bcruise\b|\bcrucero\b|\bcrociera\b|\bcruzeiro\b/i,
    city: PARIS,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "12-31", to: "12-31", open: "09:15", close: "21:00", lastEntry: "19:00" },
      { from: "12-18", to: "12-30", open: "09:15", close: "23:59", lastEntry: "23:45" },
      { from: "06-15", to: "09-15", open: "08:45", close: "23:59", lastEntry: "23:45" },
      { from: "01-01", to: "12-31", open: "09:15", close: "23:45", lastEntry: "22:45" },
    ],
    source: "https://www.toureiffel.paris/en/rates-opening-times",
  },
  // Florence
  {
    // The Uffizi Galleries' name also covers Pitti and Boboli, which keep other hours: a stop naming them is theirs.
    names: /\buffizi\b/i,
    notNames: /\bpitti\b|\bboboli\b/i,
    city: FLORENCE,
    rules: [{ weekly: ["Monday"] }, yearly("01-01"), yearly("12-25")],
    // Open on Monday 7 December 2026 (https://www.uffizi.it/en/notices/7-december-2026-special-opening-of-the-uffizi).
    openOn: ["2026-12-07"],
    hours: [{ from: "01-01", to: "12-31", open: "08:15", close: "18:30", lastEntry: "17:30" }],
    source: "https://www.uffizi.it/en/the-uffizi",
  },
  {
    names: /\bgalleria dell['’]? ?accademia\b|\baccademia gallery\b|\bgaler[ií]a de la academia\b|\bgaleria da academia\b/i,
    city: FLORENCE,
    rules: [{ weekly: ["Monday"] }, yearly("01-01"), yearly("12-25")],
    hours: [{ from: "01-01", to: "12-31", open: "08:15", close: "18:50", lastEntry: "18:10" }],
    source: "https://www.galleriaaccademiafirenze.it/en/visit/",
  },
  {
    // Shut the first and the last Monday of each month. The nth rule can't say "last", so the window's last Mondays are
    // listed. Its closing follows the clock change in March and October: those weeks take the earlier time.
    names: /\bboboli\b/i,
    // Pitti and Boboli in one stop: the palace keeps other days, so the list doesn't decide it.
    notNames: /\bpitti\b/i,
    city: FLORENCE,
    rules: [
      { nth: "Monday", of: [1] },
      day("2026-11-30"),
      day("2026-12-28"),
      day("2027-01-25"),
      day("2027-02-22"),
      day("2027-03-29"),
      yearly("12-25"),
    ],
    hours: [
      { from: "11-01", to: "02-29", open: "08:15", close: "16:30", lastEntry: "15:30" },
      { from: "03-01", to: "03-31", open: "08:15", close: "17:30", lastEntry: "16:30" },
      { from: "04-01", to: "05-31", open: "08:15", close: "18:30", lastEntry: "17:30" },
      { from: "06-01", to: "08-31", open: "08:15", close: "19:10", lastEntry: "18:10" },
      { from: "09-01", to: "10-24", open: "08:15", close: "18:30", lastEntry: "17:30" },
      { from: "10-25", to: "10-31", open: "08:15", close: "17:30", lastEntry: "16:30" },
    ],
    source: "https://www.uffizi.it/en/boboli-garden",
  },
  {
    names: /\bpitti palace\b|\bpalazzo pitti\b|\bpal[aá]cio pitti\b|\bpalatine gallery\b|\bgalleria palatina\b|\bgaler[ií]a palatina\b/i,
    notNames: /\bboboli\b/i,
    city: FLORENCE,
    rules: [{ weekly: ["Monday"] }, yearly("01-01"), yearly("12-25")],
    hours: [{ from: "01-01", to: "12-31", open: "08:15", close: "18:30", lastEntry: "17:30" }],
    hoursSource: "https://www.uffizi.it/palazzo-pitti",
    source: "https://www.uffizi.it/en/pitti-palace",
  },
  // Amsterdam
  {
    names: /\brijks ?museum\b/i,
    city: AMSTERDAM,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "09:00", close: "17:00" }],
    source: "https://www.rijksmuseum.nl/en/visit/practical-info/opening-hours-and-prices",
  },
  {
    // Its hours are published date by date; where two years differ the earlier closing is kept. Its Fridays run to nine
    // except on named Fridays a row can't hold, so Fridays keep the day's usual closing.
    names: /\bvan gogh museum\b|\bmuse[ou] (?:de |di )?van gogh\b/i,
    city: AMSTERDAM,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "01-01", to: "01-01", open: "11:00", close: "18:00" },
      { from: "01-02", to: "01-10", open: "09:00", close: "18:00" },
      { from: "01-11", to: "02-12", open: "09:00", close: "17:00" },
      { from: "02-13", to: "10-03", open: "09:00", close: "18:00" },
      { from: "10-04", to: "10-10", days: ["Saturday", "Sunday"], open: "09:00", close: "18:00" },
      { from: "10-04", to: "10-10", open: "09:00", close: "17:00" },
      { from: "10-11", to: "11-01", open: "09:00", close: "18:00" },
      { from: "11-02", to: "12-26", open: "09:00", close: "17:00" },
      { from: "12-27", to: "12-30", open: "09:00", close: "18:00" },
      { from: "12-31", to: "12-31", open: "09:00", close: "17:00" },
    ],
    source: "https://www.vangoghmuseum.nl/en/visit/address-and-opening-hours",
  },
  {
    // Shut on Yom Kippur, whose date moves.
    names: /\ban(?:ne|na|a) frank(?:['’]s)? (?:house|huis)\b|\banne ?frank ?huis\b|\bcasa (?:de |di |da )?an(?:ne|na|a) frank\b/i,
    city: AMSTERDAM,
    rules: [day("2027-10-11")],
    hours: [
      { from: "01-01", to: "01-01", open: "12:00", close: "22:00" },
      { from: "04-27", to: "04-27", open: "09:00", close: "17:00" },
      { from: "05-04", to: "05-04", open: "09:00", close: "17:00" },
      { from: "12-25", to: "12-25", open: "09:00", close: "17:00" },
      { from: "12-31", to: "12-31", open: "09:00", close: "17:00" },
      { from: "01-01", to: "12-31", open: "09:00", close: "22:00" },
    ],
    source: "https://www.annefrank.org/en/museum/tickets/",
  },
  // Istanbul
  {
    // Only its ticket offices' hours are published (9 to 5), not when it shuts, so the list keeps its closing days
    // only. Its Turkish page shuts it on New Year's Day, its English page doesn't; the Turkish is kept. Shut the first
    // day of Ramazan Bayramı too (9 March 2027, a Tuesday anyway).
    names: /\btopkap[iı] (?:palace|saray[iı]|museum|m[uü]zesi)|\bpal[aá]cio (?:de )?topkap[iı]|\bpalazzo (?:di )?topkap[iı]/i,
    city: ISTANBUL,
    rules: [{ weekly: ["Tuesday"] }, yearly("01-01")],
    source: "https://www.millisaraylar.gov.tr/Lokasyon/2/Topkapi-Sarayi",
  },
  {
    // Its own page says 8:30 to 23:00, last entry 22:00; the ministry's museum pass page ends its night session at
    // 22:00 (https://muze.gov.tr/muze-detay?SectionId=GLT04&DistId=MRK). A visit ends by ten either way.
    names: /\bg[aá]lata (?:tower|kulesi)\b|\btorre (?:de |di |da )?g[aá]lata\b/i,
    city: ISTANBUL,
    rules: OPEN_EVERY_DAY,
    hours: [{ from: "01-01", to: "12-31", open: "08:30", close: "22:00" }],
    source: "https://galatakulesi.gov.tr/ziyaret",
  },
  {
    // Only its ticket offices' hours are published (9 to 5), not when it shuts, so the list keeps its closing days
    // only. Shut the first day of both Bayrams, dated by Diyanet (https://vakithesaplama.diyanet.gov.tr/icerik.php?icerik=154).
    names: /\bdolmabah[cç]e (?:palace|saray[iı])|\bpal[aá]cio (?:de )?dolmabah[cç]e\b|\bpalazzo (?:di )?dolmabah[cç]e\b/i,
    city: ISTANBUL,
    rules: [{ weekly: ["Monday"] }, yearly("01-01"), day("2027-03-09"), day("2027-05-16")],
    source: "https://www.millisaraylar.gov.tr/Lokasyon/3/Dolmabahce-Sarayi",
  },
  {
    // Shut the first day of both Bayrams, dated by Diyanet (https://vakithesaplama.diyanet.gov.tr/icerik.php?icerik=154).
    names: /[iİ]stanbul modern\b|[iİ]stanbul museum of modern art\b|\bmuseo de arte moderno de estambul\b|\bmuseo d['’]arte moderna di istanbul\b|\bmuseu de arte moderna de istambul\b/i,
    city: ISTANBUL,
    rules: [{ weekly: ["Monday"] }, yearly("01-01"), day("2027-03-09"), day("2027-05-16")],
    hours: [
      { from: "01-01", to: "12-31", days: ["Friday"], open: "10:00", close: "20:00", lastEntry: "19:30" },
      { from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:30" },
    ],
    source: "https://www.istanbulmodern.org/en/visit/museum",
  },
  // Venice
  {
    // It opens at ten on Christmas Day and New Year's Day (the 2026/27 notice).
    names: /\bdoge['’]?s['’]? palace\b|\bpalazzo ducale\b|\bpal[aá]cio ducal\b|\bpalacio del dux\b|\bpal[aá]cio dos doges\b/i,
    city: VENICE,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "12-25", to: "12-25", open: "10:00", close: "18:00", lastEntry: "17:00" },
      { from: "01-01", to: "01-01", open: "10:00", close: "18:00", lastEntry: "17:00" },
      { from: "04-01", to: "10-31", open: "09:00", close: "19:00", lastEntry: "18:00" },
      { from: "11-01", to: "03-31", open: "09:00", close: "18:00", lastEntry: "17:00" },
    ],
    source: "https://palazzoducale.visitmuve.it/en/visitor-information/",
  },
  {
    names: /\bguggenheim\b/i,
    city: VENICE,
    rules: [{ weekly: ["Tuesday"] }, yearly("12-25")],
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:00" }],
    source: "https://www.guggenheim-venice.it/en/visit/",
  },
  // Milan
  {
    // The refectory with the painting, not the church of Santa Maria delle Grazie beside it. Meal stops never reach the
    // list, so an Italian "ultima cena" dinner isn't taken for it.
    names: /\blast supper\b|\bcenacolo\b|(?<![a-z])[uú]ltima ce[ni]a\b/i,
    city: MILAN,
    rules: [{ weekly: ["Monday"] }, yearly("01-01"), yearly("12-25")],
    hours: [{ from: "01-01", to: "12-31", open: "08:15", close: "19:00", lastEntry: "18:45" }],
    source: "https://cenacolovinciano.org/en/info/",
  },
  // Osaka
  {
    // Shut while its exhibitions change, dated on its calendar (https://www.nmao.go.jp/event/calendar/); April 2027
    // isn't published yet.
    names: /\bnational museum of (?:international )?art\b|\bnmao\b|国立国際美術館|\bmuseo nacional de arte(?: internacional)?\b|\bmuseo nazionale d['’]arte(?: internazionale)?\b|\bmuseu nacional de arte(?: internacional)?\b/i,
    city: OSAKA,
    rules: [
      { weekly: ["Monday"], holidayShift: "jp" },
      { from: "2026-11-04", to: "2026-11-30" },
      { from: "2026-12-28", to: "2027-01-04" },
      { from: "2027-03-23", to: "2027-03-31" },
    ],
    hours: [
      { from: "01-01", to: "12-31", days: ["Friday"], open: "10:00", close: "20:00", lastEntry: "19:30" },
      { from: "01-01", to: "12-31", open: "10:00", close: "17:00", lastEntry: "16:30" },
    ],
    source: "https://www.nmao.go.jp/en/visit/hours_admission/",
  },
  // Gyeongju
  {
    // Shut on Seollal and Chuseok (lunar; Seollal 2027 from KASI's calendar). Its halls shut the second Monday of March,
    // June, September and December, its garden and outdoor exhibits staying open; the window's two are listed.
    names: /\b(?:gyeongju|kyongju|kyeongju) national museum\b|국립경주박물관|\bmuse[ou] nacional de (?:gyeongju|kyongju)\b|\bmuseo nazionale di (?:gyeongju|kyongju)\b/i,
    city: GYEONGJU_BUSAN,
    rules: [yearly("01-01"), day("2027-02-07"), day("2026-12-14"), day("2027-03-08")],
    hours: [
      { from: "03-01", to: "10-31", days: ["Saturday"], open: "10:00", close: "20:00", lastEntry: "19:30" },
      { from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:30" },
    ],
    source: "https://gyeongju.museum.go.kr/kor/html/sub01/0101.html",
  },
  // Lisbon and Sintra. The national monuments and museums share one calendar (Museus e Monumentos de Portugal):
  // Mondays, 1 January, Easter Sunday, 1 May, 13 June (Lisbon's own holiday) and 25 December. Their pages give
  // nothing for 24 and 31 December, the two days their keeper shuts them without a page saying so.
  {
    names: /\bjer[oó]nimos\b|\bhieronymites\b|\bgeronimi\b/i,
    city: LISBON,
    rules: [{ weekly: ["Monday"] }, ...PORTUGAL_MONUMENT_DAYS],
    unposted: PORTUGAL_MONUMENT_EVES,
    hours: [{ from: "01-01", to: "12-31", open: "09:30", close: "17:30", lastEntry: "17:00" }],
    source: "https://www.museusemonumentos.pt/pt/museus-e-monumentos/mosteiro-dos-jeronimos-e-capela-de-sao-jeronimo",
  },
  {
    names: /\btorre de bel[eé]m\b|\bbel[eé]m tower\b|\btower of bel[eé]m\b|\btorre di bel[eé]m\b|\btour de bel[eé]m\b/i,
    city: LISBON,
    rules: [{ weekly: ["Monday"] }, ...PORTUGAL_MONUMENT_DAYS],
    unposted: PORTUGAL_MONUMENT_EVES,
    hours: [{ from: "01-01", to: "12-31", open: "09:30", close: "17:30" }],
    source: "https://www.museusemonumentos.pt/pt/museus-e-monumentos/torre-de-belem",
  },
  {
    names: /\bpante[aã]o nacional\b|\bnational pantheon\b|\bpante[oó]n nacional\b|\bpantheon nazionale\b|\bsanta engr[aá]cia\b/i,
    city: LISBON,
    rules: [{ weekly: ["Monday"] }, ...PORTUGAL_MONUMENT_DAYS],
    unposted: PORTUGAL_MONUMENT_EVES,
    hours: [
      { from: "04-01", to: "09-30", open: "10:00", close: "18:00", lastEntry: "17:40" },
      { from: "10-01", to: "03-31", open: "10:00", close: "17:00", lastEntry: "16:40" },
    ],
    source: "https://www.panteaonacional.gov.pt/visitar",
  },
  {
    // A museum of azulejos, not a workshop or a shop that paints them. Shut for works too (long-closures.ts).
    names: /^(?=.*\bazulejos?\b)(?=.*\bmuse[uo]m?\b)|\btile museum\b/i,
    city: LISBON,
    rules: [{ weekly: ["Monday"] }, ...PORTUGAL_MONUMENT_DAYS],
    unposted: PORTUGAL_MONUMENT_EVES,
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:15" }],
    source: "https://www.museusemonumentos.pt/pt/museus-e-monumentos/museu-nacional-do-azulejo",
  },
  {
    names: /\bmuseu nacional de arte antiga\b|\bnational museum of ancient art\b|\bmnaa\b|\bmuseo nacional de arte antiguo\b|\bmuseo nazionale d.arte antica\b/i,
    city: LISBON,
    rules: [{ weekly: ["Monday"] }, ...PORTUGAL_MONUMENT_DAYS],
    unposted: PORTUGAL_MONUMENT_EVES,
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "18:00" }],
    source: "https://www.museusemonumentos.pt/pt/museus-e-monumentos/museu-nacional-de-arte-antiga",
  },
  {
    names: /\bmuseu (?:nacional )?dos coches\b|\b(?:national )?coach museum\b|\bmuseo (?:nacional )?de (?:los )?(?:carruajes|coches)\b|\bmuseo (?:nazionale )?delle carrozze\b/i,
    city: LISBON,
    rules: [{ weekly: ["Monday"] }, ...PORTUGAL_MONUMENT_DAYS],
    unposted: PORTUGAL_MONUMENT_EVES,
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:30" }],
    source: "https://www.mncoches.gov.pt/visita",
  },
  {
    // The museum, with its late Saturdays: the foundation's garden around it keeps its own, longer days.
    names: /\bgulbenkian\b/i,
    notNames: /\bgardens?\b|\bjardim\b|\bjardins\b|\bjard[ií]n\b|\bjardines\b|\bgiardin[oi]\b|\bpark\b|\bparque\b/i,
    city: LISBON,
    rules: [{ weekly: ["Tuesday"] }, yearly("01-01"), { easter: "western" }, yearly("05-01"), yearly("12-24", "12-25")],
    hours: [
      { from: "01-01", to: "12-31", days: ["Saturday"], open: "10:00", close: "21:00", lastEntry: "20:30" },
      { from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:30" },
    ],
    source: "https://gulbenkian.pt/en/useful-information/opening-hours/",
  },
  {
    names: /\bmaat\b/i,
    city: LISBON,
    rules: [{ weekly: ["Tuesday"] }, yearly("01-01"), yearly("05-01"), yearly("12-25")],
    hours: [
      { from: "12-24", to: "12-24", open: "10:00", close: "15:00" },
      { from: "12-31", to: "12-31", open: "10:00", close: "15:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "19:00" },
    ],
    source: "https://www.maat.pt/en/plan-a-visit",
  },
  {
    // Open seven days a week, shut on five days of the year.
    names: /\bcastelo de s[aã]o jorge\b|\bs[aã]o jorge castle\b|\bcastle of s[aã]o jorge\b|\bcastillo de san jorge\b|\bcastello di san giorgio\b|\bcastello di s[aã]o jorge\b|\b(?:st\.?|saint) george.?s castle\b/i,
    city: LISBON,
    rules: [yearly("01-01"), yearly("05-01"), yearly("12-24", "12-25"), yearly("12-31")],
    hours: [
      { from: "03-01", to: "10-31", open: "09:00", close: "21:00", lastEntry: "20:30" },
      { from: "11-01", to: "02-29", open: "09:00", close: "18:00", lastEntry: "17:30" },
    ],
    source: "https://castelodesaojorge.pt/como-visitar/horarios/",
  },
  {
    // Open every day of the year, with its own hours on four of them.
    names: /\bocean[aá]rio\b|\boceanarium\b|\blisbon aquarium\b|\bacuario de lisboa\b|\bacquario di lisbona\b|\baqu[aá]rio de lisboa\b/i,
    city: LISBON,
    rules: OPEN_EVERY_DAY,
    hours: [
      { from: "12-24", to: "12-24", open: "10:00", close: "19:00", lastEntry: "18:00" },
      { from: "12-31", to: "12-31", open: "10:00", close: "19:00", lastEntry: "18:00" },
      { from: "12-25", to: "12-25", open: "11:00", close: "20:00", lastEntry: "19:00" },
      { from: "01-01", to: "01-01", open: "11:00", close: "20:00", lastEntry: "19:00" },
      { from: "01-01", to: "12-31", open: "10:00", close: "20:00", lastEntry: "19:00" },
    ],
    source: "https://oceanario.pt/planear-visita/",
  },
  {
    names: /\bmuse[uo] d[oe]l? fado\b|\bfado museum\b|\bmuseum of fado\b/i,
    city: LISBON,
    rules: [{ weekly: ["Monday"] }, yearly("01-01"), yearly("05-01"), yearly("12-24", "12-25"), yearly("12-31")],
    hours: [{ from: "01-01", to: "12-31", open: "10:00", close: "18:00", lastEntry: "17:30" }],
    source: "https://www.museudofado.pt/en/visit",
  },
  {
    // Its longer day in Easter week moves with Easter and is not held: the shorter one is the safe one.
    names: /\bconvento d[oe]l? carmo\b|\bcarmo convent\b|\bconvent of carmo\b|\bconvento del carmen\b|\bmuseu arqueol[oó]gico do carmo\b|\bcarmo arch(?:a)?eological museum\b/i,
    city: LISBON,
    rules: [{ weekly: ["Sunday"] }, yearly("01-01"), yearly("05-01"), yearly("12-25")],
    hours: [
      { from: "12-26", to: "01-06", open: "10:00", close: "19:00", lastEntry: "18:40" },
      { from: "05-01", to: "10-31", open: "10:00", close: "19:00", lastEntry: "18:40" },
      { from: "11-01", to: "04-30", open: "10:00", close: "18:00", lastEntry: "17:40" },
    ],
    source: "https://www.museuarqueologicodocarmo.pt/info.html",
  },
  // Sintra's parks and palaces (Parques de Sintra): every day of the year but Christmas (24 and 25 December) and
  // New Year (31 December and 1 January). A day trip from Lisbon is planned under Lisbon's name.
  {
    // The palace's hours, the park around it opening earlier and closing later. Its page gives a last ticket and,
    // half an hour on, a last way in: the earlier is held.
    names: /\bpal[aá]cio (?:nacional )?da pena\b|\bparque (?:e pal[aá]cio (?:nacional )?)?da pena\b|\bpena (?:national )?palace\b|\b(?:national )?palace of pena\b|\bpena park\b|\bpalacio (?:nacional )?de (?:la )?pena\b|\bpalazzo (?:nazionale )?(?:della |da |di )?pena\b/i,
    city: LISBON,
    rules: [yearly("12-24", "12-25"), yearly("12-31", "01-01")],
    hours: [{ from: "01-01", to: "12-31", open: "09:30", close: "18:30", lastEntry: "17:30" }],
    hoursSource: "https://www.parquesdesintra.pt/pt/planear-a-visita/horarios-e-precos/",
    source: "https://www.parquesdesintra.pt/en/plan-your-visit/faqs/",
  },
  {
    names: /\bpal[aá]cio nacional de sintra\b|\bsintra national palace\b|\bnational palace of sintra\b|\bpalacio nacional de sintra\b|\bpalazzo nazionale di sintra\b/i,
    city: LISBON,
    rules: [yearly("12-24", "12-25"), yearly("12-31", "01-01")],
    hours: [{ from: "01-01", to: "12-31", open: "09:30", close: "18:30", lastEntry: "17:30" }],
    hoursSource: "https://www.parquesdesintra.pt/pt/planear-a-visita/horarios-e-precos/",
    source: "https://www.parquesdesintra.pt/en/plan-your-visit/faqs/",
  },
  {
    names: /\bcastelo dos mouros\b|\bmoorish castle\b|\bcastle of the moors\b|\bcastillo de los moros\b|\bcastello dei mori\b/i,
    city: LISBON,
    rules: [yearly("12-24", "12-25"), yearly("12-31", "01-01")],
    hours: [{ from: "01-01", to: "12-31", open: "09:30", close: "18:00", lastEntry: "17:30" }],
    hoursSource: "https://www.parquesdesintra.pt/pt/planear-a-visita/horarios-e-precos/",
    source: "https://www.parquesdesintra.pt/en/plan-your-visit/faqs/",
  },
  {
    names: /\bregaleira\b/i,
    city: LISBON,
    rules: [yearly("12-24", "12-25"), yearly("12-31", "01-01")],
    hours: [
      { from: "04-01", to: "09-30", open: "09:00", close: "19:30", lastEntry: "17:30" },
      { from: "10-01", to: "03-31", open: "10:00", close: "18:30", lastEntry: "17:30" },
    ],
    source: "https://www.regaleira.pt/en/visitas",
  },
];

const isDate = (s: string | undefined): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const at = (date: string) => new Date(`${date}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const weekdayOf = (date: string): Weekday => WEEKDAYS[at(date).getUTCDay()];
const plusDays = (date: string, n: number) => iso(new Date(at(date).getTime() + n * 86400e3));

/** Whether a weekly rule shuts the place on a date, with Japan's holiday shift. */
function weeklyShut(rule: { weekly: Weekday[]; holidayShift?: "jp" }, date: string): boolean {
  const shutDay = (d: string) => rule.weekly.includes(weekdayOf(d));
  if (!rule.holidayShift) return shutDay(date);
  if (JAPAN_HOLIDAYS.has(date)) return false;
  if (shutDay(date)) return true;
  // The day after a run of holidays that fell on shut days: the closure moves to the first ordinary day.
  let back = plusDays(date, -1);
  let moved = false;
  while (JAPAN_HOLIDAYS.has(back)) {
    if (shutDay(back)) moved = true;
    back = plusDays(back, -1);
  }
  return moved;
}

/** Whether a date falls in a span of every year; a span whose end comes before its start runs into the new year. */
function inYearly(date: string, { from, to }: YearlySpan): boolean {
  const monthDay = date.slice(5);
  return from <= to ? monthDay >= from && monthDay <= to : monthDay >= from || monthDay <= to;
}

/** Whether a place is shut on a date (YYYY-MM-DD): by its page's rules, or on a day it is shut without the page saying so. */
export function shutBy(entry: KnownClosing, date: string): boolean {
  return shutByRules(entry, entry.unposted ? [...entry.rules, ...entry.unposted] : entry.rules, date);
}

/** Whether a place's own page says it is shut on a date: all a note may tell a traveller, under that page's link. */
export function saidShut(entry: KnownClosing, date: string): boolean {
  return shutByRules(entry, entry.rules, date);
}

function shutByRules(entry: KnownClosing, rules: Rule[], date: string): boolean {
  if (!isDate(date) || entry.openOn?.includes(date)) return false;
  if (entry.openEveryYear?.some((season) => inYearly(date, season))) return false;
  const d = at(date);
  return rules.some((rule) => {
    if ("weekly" in rule) return weeklyShut(rule, date);
    if ("nth" in rule) return weekdayOf(date) === rule.nth && rule.of.includes(Math.ceil(d.getUTCDate() / 7));
    if ("yearly" in rule) return inYearly(date, rule.yearly);
    if ("from" in rule) return date >= rule.from && date <= rule.to;
    if ("thanksgiving" in rule) return d.getUTCMonth() === 10 && weekdayOf(date) === "Thursday" && Math.ceil(d.getUTCDate() / 7) === 4;
    if ("easter" in rule) return date === easterSunday(d.getUTCFullYear(), rule.easter);
    if ("sundaysButLast" in rule) return weekdayOf(date) === "Sunday" && d.getUTCMonth() === at(plusDays(date, 7)).getUTCMonth();
    return false;
  });
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The hours a listed place keeps on a date (YYYY-MM-DD). None when its hours aren't listed or it is shut that day. */
export function hoursOn(entry: KnownClosing, date: string): OpenHours | null {
  if (!isDate(date) || !entry.hours || shutBy(entry, date)) return null;
  const weekday = weekdayOf(date);
  const row = entry.hours.find((r) => inYearly(date, r) && (!r.days || r.days.includes(weekday)));
  if (!row) return null;
  return {
    open: minutesOf(row.open),
    close: minutesOf(row.close),
    ...(row.lastEntry ? { lastEntry: minutesOf(row.lastEntry) } : {}),
  };
}

/** The listed place a stop is, for a trip to this destination. */
export function knownClosingFor(name: string | undefined, destination: string): KnownClosing | undefined {
  if (!name) return undefined;
  return KNOWN_CLOSINGS.find((c) => c.city.test(destination) && c.names.test(name) && !c.notNames?.test(name));
}

type Stop = { name?: string; type?: string };
type Day = { date?: string; activities?: Stop[] };

/**
 * The model's answer with the listed places decided by the list. Keys are the stops' names as the question keys
 * them (trimmed, lower-cased). On a trip whose dates all fall in the checked window, a listed stop's weekly days are
 * dropped and its shut dates become the trip's dates the list shuts it on. On a trip reaching past the window, the
 * list's shut dates are added to the model's answer, which is kept for the dates the list hasn't checked. `known`
 * counts the stops the list covered. A meal is never a listed place, whatever it is called: "Armando al Pantheon"
 * is a restaurant, not the Pantheon.
 */
export function withKnownClosings(
  answer: { closings: Map<string, Weekday[]>; shutDates: Map<string, string[]> },
  days: Day[],
  destination: string
): { closings: Map<string, Weekday[]>; shutDates: Map<string, string[]>; known: number } {
  const closings = new Map(answer.closings);
  const shutDates = new Map(answer.shutDates);
  const dates = days.map((d) => d.date).filter(isDate);
  const checked = dates.length > 0 && dates.every((date) => date >= CHECKED_FROM && date <= CHECKED_UNTIL);
  const covered = new Set<string>();
  for (const stop of days.flatMap((d) => d.activities ?? [])) {
    if (isMealStop(stop)) continue;
    const entry = knownClosingFor(stop.name, destination);
    if (!entry || !stop.name) continue;
    const key = stop.name.trim().toLowerCase();
    if (covered.has(key)) continue;
    covered.add(key);
    const listed = dates.filter((date) => shutBy(entry, date));
    const shut = checked ? listed : [...new Set([...(answer.shutDates.get(key) ?? []), ...listed])].sort();
    if (checked) closings.delete(key);
    if (shut.length > 0) shutDates.set(key, shut);
    else shutDates.delete(key);
  }
  return { closings, shutDates, known: covered.size };
}

/** What a stop shows of its listed closures: the trip's dates the list shuts it on, and the official page. */
export type ClosingNote = { dates: string[]; source: string };

/**
 * The days with each listed stop's closures noted on it: the dates of its city's days (all the trip's on a trip to
 * one place) its own page shuts it on (`saidShut`), with that page. From the list alone, since the model's word on a
 * closing day changes from one call to the next, and only on a trip whose dates all fall in the window the list was
 * checked for. A stop the list shuts on none of those dates, and a meal, get no note. Pure: the days come back as
 * they were when nothing is noted.
 */
export function withClosingNotes<D extends Day & { city?: string }>(days: D[], destination: string): D[] {
  const all = days.map((d) => d.date).filter(isDate);
  if (all.length === 0 || !all.every((date) => date >= CHECKED_FROM && date <= CHECKED_UNTIL)) return days;
  const datesOf = (city: string | undefined) => days.filter((d) => (d.city ?? "") === (city ?? "")).map((d) => d.date).filter(isDate);
  let changed = false;
  const out = days.map((day) => {
    const dates = datesOf(day.city);
    let noted = false;
    const activities = (day.activities ?? []).map((stop) => {
      if (isMealStop(stop)) return stop;
      const entry = knownClosingFor(stop.name, day.city || destination);
      if (!entry) return stop;
      const shut = dates.filter((date) => saidShut(entry, date));
      if (shut.length === 0) return stop;
      noted = true;
      const closing: ClosingNote = { dates: shut, source: entry.source };
      return { ...stop, closing };
    });
    if (!noted) return day;
    changed = true;
    return { ...day, activities };
  });
  return changed ? out : days;
}

/**
 * A saved trip's closures as the list says them now, for the trip shown again: the notes it was saved with are only
 * those the list held then, for the dates and stops it had then. Each is set aside and `withClosingNotes` says them
 * afresh. Pure: the days come back as they were when there is nothing to say or set aside.
 */
export function withCurrentClosingNotes<D extends Day & { city?: string }>(days: D[], destination: string): D[] {
  const hasNote = (day: D) => (day.activities ?? []).some((stop) => "closing" in stop);
  const bare = days.some(hasNote) ? days.map((day) => (hasNote(day) ? { ...day, activities: (day.activities ?? []).map(withoutNote) } : day)) : days;
  return withClosingNotes(bare, destination);
}

function withoutNote<S extends Stop>(stop: S): S {
  if (!("closing" in stop)) return stop;
  const rest: S & { closing?: unknown } = { ...stop };
  delete rest.closing;
  return rest;
}
