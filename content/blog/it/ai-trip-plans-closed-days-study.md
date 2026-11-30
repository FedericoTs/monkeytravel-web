---
title: 'Itinerari AI e giorni di chiusura: 1 bozza su 4 sbaglia giorno'
slug: ai-trip-plans-closed-days-study
description: >-
  Abbiamo confrontato una settimana di itinerari scritti dall'AI con il
  calendario ufficiale di ogni luogo. In un piano su quattro la prima bozza
  metteva un luogo famoso in un giorno in cui è chiuso. I numeri, il metodo e
  che cosa cambia un controllo.
author: Riccardo P.
publishedAt: '2026-12-01'
updatedAt: '2026-12-01'
category: AI Travel
tags: ["itinerario", "pianificatore di viaggio ai", "dati di viaggio", "tecnologia di viaggio"]
image: /images/blog/can-you-trust-ai-travel-itinerary.jpg
imageAlt: Viaggiatore che rivede un itinerario generato dall'AI su un laptop
readingTime: 5
seo:
  title: 'Itinerari AI: 1 su 4 mette un luogo nel giorno di chiusura'
  description: >-
    Dati da piani reali: il 26% delle prime bozze AI metteva un luogo in un
    giorno di chiusura e il 28% aveva una visita fuori orario.
  keywords:
    - accuratezza pianificatore di viaggio ai
    - errori itinerari ai
    - itinerario ai luoghi chiusi
    - gli itinerari ai sono affidabili
    - orari di apertura pianificatore ai
schema: Article
---

# Itinerari AI e giorni di chiusura: 1 bozza su 4 sbaglia giorno

I pianificatori di viaggio con AI ormai sono ovunque. Google ne ha aggiunto uno a Maps a novembre 2026, e ChatGPT e Gemini scrivono un piano giorno per giorno appena lo chiedi. I piani si leggono bene. Volevamo sapere quante volte la prima bozza azzecca il dato più semplice di un viaggio: quel posto è aperto quel giorno?

Possiamo contarlo perché MonkeyTravel scrive ogni piano con un modello di AI e poi lo controlla prima di mostrartelo. Dal 22 novembre 2026 registriamo che cosa diceva la prima bozza, prima di ogni controllo, per ogni piano che conteneva un luogo di cui conosciamo i giorni di chiusura dalla pagina ufficiale.

## I numeri

| Che cosa abbiamo guardato | Piani | Con un problema | Quota |
|---|---|---|---|
| Un luogo della lista in un giorno di chiusura, nella prima bozza | 172 | 44 | 26% |
| Una visita fuori dall'orario del luogo, nella prima bozza | 218 | 61 | 28% |
| Un luogo che può essere ancora in un giorno di chiusura, dopo il controllo | 858 | 22 | 2,6% |

**Giorni di chiusura, dal 22 al 30 novembre 2026.** 172 piani contenevano almeno un luogo della nostra lista. In 44, circa uno su quattro, la prima bozza metteva un luogo in un giorno in cui il suo stesso sito dice che è chiuso. Contando i luoghi, erano 81 dei 795 luoghi della lista inseriti dalle bozze, il 10%.

**Orari, dal 18 al 30 novembre 2026.** 218 piani contenevano un luogo di cui abbiamo gli orari. In 61 almeno una visita cadeva fuori da quegli orari: 71 visite su 848, l'8%.

**Dopo il controllo.** Il pianificatore sposta il luogo in un giorno in cui è aperto, oppure lo sostituisce con uno che lo è. Dal 18 novembre, 22 piani su 858 avevano ancora un luogo in un giorno in cui può essere chiuso.

## Come abbiamo contato

- **Richieste reali.** Sono viaggi chiesti dalle persone, contati in totale. Non mostriamo nessun piano e nessuna persona.
- **Solo pagine ufficiali.** La lista contiene circa 160 luoghi e mercati in una quarantina di città e regioni, dal Louvre al Museo Nazionale di Tokyo, ognuno con i giorni di chiusura (e per molti gli orari) pubblicati sul proprio sito o, dove non è leggibile, sulla pagina ufficiale del turismo della città. Un luogo che non è nella lista non viene contato: questi numeri non dicono nulla dei posti piccoli o poco noti.
- **Prima bozza vuol dire prima di ogni controllo.** È quello che ha scritto il modello di AI. Quello che vede il viaggiatore è il piano dopo il controllo.
- **Un pianificatore e un modello.** Altri strumenti possono fare meglio o peggio. Un chatbot con la ricerca web può verificare una data se glielo chiedi, e il pianificatore di Google in Maps mostra se ogni tappa è aperta. Noi abbiamo misurato la prima bozza, il tipo di piano che quasi tutti leggono una volta e prendono per buono.

## Perché un buon piano sbaglia giorno

Un modello di solito sa che il Louvre esiste, dove si trova e più o meno quando apre. È meno affidabile nell'applicare "chiuso il martedì" al martedì del tuo viaggio mentre organizza cinque giorni, tre pasti al giorno e il percorso tra una tappa e l'altra.

E i giorni di chiusura sono meno regolari di quanto sembri. Il Louvre chiude il martedì e il Museo d'Orsay il lunedì. A Seul il palazzo Gyeongbokgung chiude il martedì e Changdeokgung, a due passi, il lunedì. Molti luoghi d'inverno hanno orari ridotti e smettono di far entrare fino a un'ora prima della chiusura.

Un museo chiuso in un viaggio di cinque giorni può costare mezza giornata. Il rimedio non è indovinare meglio: è un controllo dopo che il piano è stato scritto.

## Che cosa avevano trovato i test precedenti

A maggio 2024 l'agenzia SEO Travel ha chiesto a ChatGPT 100 itinerari di due giorni in dieci delle città più visitate al mondo. Nove su dieci avevano almeno un errore, il 52% mandava il viaggiatore in un posto fuori orario e circa un quarto conteneva un luogo che era chiuso. Era un campione scritto per lo studio, con un modello precedente.

Il nostro conteggio è diverso in tre cose: sono richieste di viaggiatori veri, di fine 2026, e contano solo i luoghi con un calendario ufficiale. Non misurano la stessa cosa, ma vanno nella stessa direzione.

## Se pianifichi con l'AI

- Controlla sul loro sito, per le tue date, i due o tre luoghi a cui tieni di più.
- Il lunedì e il martedì sono i giorni in cui i musei chiudono più spesso. Dedicali a parchi, mercati e quartieri.
- D'inverno guarda l'ora dell'ultimo ingresso, oltre a quella di chiusura.
- Oppure lascia il controllo al pianificatore: [inizia un piano](/trips/new) e una riga in alto ti dice quanti luoghi sono stati controllati per le tue date e quanti sono stati corretti.

Per vedere come si confrontano i pianificatori AI su questo e sul prezzo, leggi [il confronto 2027](/blog/best-ai-trip-planners-2027-compared). Per sapere quante volte i viaggiatori cambiano un piano AI una volta ricevuto, leggi [i nostri dati sulle modifiche](/blog/ai-trip-planner-accuracy-2026).

## Domande frequenti

### Quante volte i pianificatori AI sbagliano i giorni di chiusura?

Nei nostri dati la prima bozza metteva un luogo della lista in un giorno di chiusura nel 26% dei piani che ne contenevano uno (44 su 172, dal 22 al 30 novembre 2026). Contando i luoghi era il 10% (81 su 795).

### Vuol dire che degli itinerari AI non ci si può fidare?

No. La maggior parte dei luoghi finisce in un giorno in cui è aperta, e gli errori sono di un tipo che un controllo riesce a trovare. Vuol dire che una prima bozza va controllata, da te o dal pianificatore, prima di prenotare in base a quella.

### Quali luoghi ci sono nella lista?

Circa 160 tra i luoghi e i mercati che compaiono più spesso nei piani, in una quarantina di città e regioni, ognuno con i giorni di chiusura della sua pagina ufficiale. Chiedi la lista completa, con le fonti, dalla nostra [pagina dei contatti](/contact).

---

## Fonti

- Registri dei piani di MonkeyTravel, solo totali: giorni di chiusura dal 22 al 30 novembre 2026, orari e conteggio dopo il controllo dal 18 al 30 novembre 2026, letti il 30 novembre 2026
- SEO Travel, studio su 100 itinerari di ChatGPT, maggio 2024, come riportato da Travolution ("Survey finds ChatGPT itineraries to be 'riddled with inaccuracies'") e Travel News — travolution.com, travelnews.co.za
- Google, itinerari di Ask Maps, 16 novembre 2026 — blog.google
- Pagine ufficiali di visita dei luoghi citati: louvre.fr, musee-orsay.fr, royal.khs.go.kr
