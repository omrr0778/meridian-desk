// Economic calendar (ForexFactory weekly feed) + desk explanations of why each release moves crypto.
import { http, safe, kget, kset } from "./util.mjs";

const WHY = [
  [/fomc.*minutes|meeting minutes/i, "Protokoll der letzten Fed-Sitzung. Zeigt, wie geschlossen der Ausschuss ist. Hawkishe Töne (Inflationssorgen) bremsen Risk-Assets."],
  [/fomc|federal funds rate|fed interest rate/i, "Zinsentscheid der Fed. Bestimmt den Preis des Geldes und damit die globale Liquidität. Entscheidend ist oft weniger der Schritt als der Ausblick (Dot Plot, Pressekonferenz): Ein Signal für weniger Zinssenkungen stärkt den Dollar und belastet BTC und Tech."],
  [/powell|fed chair|speaks/i, "Rede eines Notenbankers. Abweichungen von der erwarteten Linie können Zinserwartungen in Minuten verschieben, was BTC und Nasdaq sofort spüren."],
  [/core cpi|^cpi|consumer price/i, "Inflation (CPI). Wichtigster Datenpunkt für den Fed-Pfad. Über Erwartung heißt: höhere Renditen, stärkerer Dollar, Druck auf Krypto. Darunter heißt: Rückenwind für Liquidität und Risk-On."],
  [/pce/i, "PCE ist das bevorzugte Inflationsmaß der Fed. Eine Überraschung verschiebt die Zinserwartungen direkt."],
  [/ppi|producer price/i, "Erzeugerpreise sind ein Frühindikator für die Verbraucherinflation. Größere Ausreißer bewegen die Renditen und damit BTC."],
  [/non-farm|nonfarm|payroll/i, "US-Arbeitsmarktbericht (NFP). Zu stark heißt: weniger Zinssenkungen, Dollar hoch. Zu schwach heißt: Rezessionsangst. Ideal für Krypto ist ein moderates Abkühlen. Oft die volatilste Stunde des Monats."],
  [/unemployment rate/i, "Arbeitslosenquote. Ein Anstieg erhöht den Druck auf die Fed, die Zinsen zu senken. Kurzfristig ist das ambivalent: mehr Liquidität, aber auch Rezessionssorgen."],
  [/jobless claims|unemployment claims/i, "Wöchentliche Erstanträge auf Arbeitslosenhilfe. Ein schnelles Signal für Risse am Arbeitsmarkt; meist moderat marktbewegend."],
  [/jolts|job openings/i, "Offene Stellen (JOLTS). Messen die Enge am Arbeitsmarkt und damit den Lohndruck. Fließt in die Zinserwartung ein."],
  [/adp/i, "ADP-Beschäftigung. Vorbote des offiziellen Arbeitsmarktberichts; kann die Positionierung vor NFP verschieben."],
  [/gdp/i, "Wirtschaftswachstum (BIP). Große Abweichungen ändern die Zins- und Rezessionsnarrative."],
  [/retail sales/i, "Einzelhandelsumsätze zeigen die Stärke des US-Konsums. Stark heißt: Renditen hoch; schwach heißt: Zinssenkungsfantasie."],
  [/ism|pmi/i, "Einkaufsmanagerindex, ein Frühindikator für die Konjunktur. Die Preis-Komponente zeigt zusätzlich den Inflationsdruck."],
  [/consumer sentiment|consumer confidence|michigan/i, "Verbraucherstimmung. Die Inflationserwartungen in der Umfrage beobachtet die Fed genau."],
  [/treasury|bond auction|10-y|30-y/i, "Anleiheauktion. Schwache Nachfrage treibt die Renditen, das zieht Liquidität aus Risk-Assets."],
  [/ecb|main refinancing|lagarde/i, "EZB-Entscheid. Bewegt EUR/USD und damit den Dollar-Index, was indirekt auf BTC wirkt."],
  [/boj|bank of japan/i, "Bank of Japan. Zinsanhebungen können Yen-Carry-Trades auflösen. Im August 2024 löste das einen globalen Ausverkauf aus, auch in Krypto."],
  [/china|pboc/i, "China-Daten bzw. PBoC. Signale zur Liquidität in China wirken auf den globalen Risikoappetit."],
  [/crude oil inventories/i, "Ölbestände. Wirken über die Inflationserwartungen; für Krypto meist nur ein Randthema."],
];
export function whyMatters(title) { return (WHY.find(([re]) => re.test(title)) || [null, "Makrodatenpunkt. Relevant, wenn er stark von der Prognose abweicht."])[1]; }

export async function getCalendar(force = false) {
  const cached = await kget("cache:cal");
  if (!force && cached && Date.now() - cached.ts < 3 * 3600e3) return cached.v;
  const [a, b] = await Promise.all([
    safe(http("https://nfs.faireconomy.media/ff_calendar_thisweek.json", { ms: 8000 }), []),
    safe(http("https://nfs.faireconomy.media/ff_calendar_nextweek.json", { ms: 8000 }), []),
  ]);
  const all = [...(a || []), ...(b || [])];
  if (!all.length && cached) return cached.v;
  const keep = all.filter(e => (e.country === "USD" && (e.impact === "High" || e.impact === "Medium")) || (["EUR", "JPY", "CNY", "GBP"].includes(e.country) && e.impact === "High"));
  const v = keep.map(e => ({
    id: `${e.country}-${e.title}-${e.date}`.replace(/\W+/g, "").slice(0, 80),
    t: Date.parse(e.date), title: e.title, cc: e.country, impact: e.impact,
    forecast: e.forecast || null, previous: e.previous || null, why: whyMatters(e.title),
  })).filter((e, i, arr) => isFinite(e.t) && arr.findIndex(x => x.id === e.id) === i).sort((x, y) => x.t - y.t);
  await kset("cache:cal", { ts: Date.now(), v });
  return v;
}
