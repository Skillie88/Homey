# Homesty analyse en ontwikkelplan

Beoordeling van 2 december 2026. Uitgangspunt: repository `Skillie88/Homey`, commit `9ad5331cb2aec00c652f5fff4e89a33291309f09`, standaardbranch `ccr-0351421c-5y3h8c`.

Homesty heeft al een bruikbare productrichting en een stevige boekhoudkundige basis. De volgende investering hoort vooral naar aantoonbare betrouwbaarheid, een kleine praktijkpilot en een goed herstelproces te gaan. Meer functies hebben pas waarde als eigenaren hun administratie zonder hulp kunnen bijhouden en herstellen.

## Wat al sterk is

- Een afzonderlijke TypeScript-boekhoudkern voor telefoon, browser en tests. Geld staat in gehele kleine munteenheden; transacties leggen hun wisselkoers vast.
- Dubbel boekhouden, tegenboekingen en een auditlog onder eenvoudige schermen. Het onderscheid tussen verdiend en ontvangen past goed bij vooruitbetalingen en platformuitbetalingen.
- Offline gebruik, een lokale versleutelde Android-database en een eigen synchronisatieprotocol. Dit past bij de beoogde dagelijkse werkwijze.
- Boekingen, extra verkopen, kas, kosten, voorraad, platformcommissie, rapportages en een gastverblijfwebsite zijn al aanwezig. Veel uitbreidingsideeën zouden dus bestaande functies dupliceren.
- Engels, Sinhala en Tamil zijn structureel meegenomen. De automatische controle dekt gelijke sleutels en placeholders; inhoudelijke taalcontrole blijft een afzonderlijke taak.
- Betalingstests behandelen herhaalde webhooks, verkeerde volgorde, mislukte betalingen en dubbele abonnementen. Dat is een waardevolle basis voor betaalde Cloud.

Bronnen in de repository: `packages/core/src/ledger.ts`, `money.ts`, `sync.ts`, `apps/mobile/src/platform/database.ts`, `apps/web/test/` en `docs/00-architecture.md`.

## Eerst verbeteren

### Cloudback-ups daadwerkelijk kunnen herstellen

De dagelijkse taak produceert `.json.gz`-herstelpunten, maar de app importeert versleutelde `.hbk`-back-ups. Er is nog geen scherm of getest hulpmiddel waarmee een eigenaar een cloudherstelpunt terugzet. Dit staat expliciet in `supabase/functions/daily-backup/index.ts` en `docs/07-cloud.md` bij het onderdeel Restoring.

Maak een overzicht van herstelpunten met datum, status en inhoud. Herstel eerst naar een aparte administratie, controleer aantallen, saldi en auditlog, en laat de eigenaar het resultaat beoordelen voordat bestaande gegevens worden vervangen. Neem ook foto's en andere bestanden mee in het herstelplan. Supabase-databaseback-ups bevatten de Storage-objecten zelf niet. [Supabase-back-ups](https://supabase.com/docs/guides/platform/backups).

Gereed wanneer een testverblijf na verlies van een apparaat op een nieuw apparaat is hersteld, inclusief de afgesproken bestanden, en de financiële controletotalen gelijk zijn.

### Synchronisatie per wijziging bevestigen

`pushPending` in `packages/core/src/sync.ts` verwijdert een volledige verzendbatch na een succesvolle HTTP/RPC-respons. De server geeft alleen aantallen `accepted` en `skipped`; die uitkomst bepaalt niet welke lokale items bewaard blijven. `skipped` betekent op de server zowel een onschuldige dubbele rij als bijvoorbeeld een niet-toegestane tabel of verkeerde property.

Dit is een concreet verschil tussen ontvangen en inhoudelijk geaccepteerd. Laat de server per wijziging een status teruggeven: geaccepteerd, identiek aanwezig, conflict of geweigerd. Bewaar geweigerde wijzigingen met een begrijpelijke reden. Toon laatste succesvolle synchronisatie en openstaande wijzigingen. Er is al conflictdetectie voor afwijkende journaalbedragen; bouw daarop voort.

Gereed wanneer twee apparaten dezelfde boeking offline kunnen wijzigen, een verbinding midden in een batch kan wegvallen en een medewerkersrol tijdens de synchronisatie kan wijzigen zonder dat een geweigerde wijziging stilzwijgend als verzonden verdwijnt.

### Browseropslag tegen fouten en meerdere tabbladen beschermen

`apps/mobile/src/platform/database.web.ts` bewaart een volledige SQLite-snapshot in IndexedDB. Schrijffouten worden opgevangen zonder melding. Het hulpproces wacht op het resultaat van een IndexedDB-request, maar niet expliciet op de voltooiing van de hele transactie. Er is in dit bestand ook geen coördinatie van gelijktijdige tabbladen.

Maak mislukte opslag zichtbaar, wacht op `transaction.oncomplete` en voeg een afspraak toe voor meerdere tabbladen, bijvoorbeeld één schrijvend tabblad. Test volle opslag, direct sluiten na een betaling en twee tabbladen met dezelfde administratie. Dit zijn bevindingen uit de code; in deze beoordeling is geen gegevensverlies bij een echte gebruiker gereproduceerd.

### Cloudrechten en financiële validatie aantoonbaar maken

Het gekoppelde Supabase-project `homey` is actief in `ap-south-1` en gaf op 2 december geen healthmeldingen. De security-advisor meldt 15 door ingelogde gebruikers uitvoerbare `SECURITY DEFINER`-functies, vier tabellen met RLS zonder policies en uitgeschakelde bescherming tegen gelekte wachtwoorden.

Deze meldingen zijn geen bewijs van een datalek. De vier tabellen passen bij afgeschermde toegang via server/RPC. Bij de bekeken live functies `add_member`, `claim_property`, `delete_my_data` en `sync_push` is anonieme uitvoering uitgesloten en staat de zoekroute vast. De bekeken functies controleren authenticatie, lidmaatschap en waar nodig eigenaarschap. Wachtwoordbescherming is vooral relevant als aanmelden met een wachtwoord wordt aangeboden; de huidige website gebruikt e-maillinks en optioneel Google.

Maak geautomatiseerde tests voor eigenaar, manager, medewerker, buitenstaander en verlopen abonnement. De huidige synchronisatie schrijft toegestane tabelrijen; onderzoek aanvullend hoe de server een vervalste maar toegestane financiële rij of een ongebalanceerde boeking afwijst. Een beperking in het scherm is geen servercontrole. [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [uitleg van de functiemelding](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable).

Verwijder de 56 als ongebruikt gemelde indexen niet alleen op basis van deze momentopname: een jong of weinig gebruikt project levert nog geen representatieve gebruiksstatistiek.

### Productstatus en verwachtingen gelijk trekken

De README zegt nog dat live Supabase niet is gebruikt en projecten moeten worden aangemaakt, terwijl het gekoppelde project bestaat en migraties bevat. De repository bevat ook reeds gepubliceerde releases tot versie 0.1.2. Vervang de algemene statuslijst door een releasecheck met datum, omgeving, bewijs en resterende beperking.

Maak bij kalenderkoppelingen duidelijk dat iCal periodiek wordt bijgewerkt. Airbnb noemt een verversing elke drie uur; dat kan dus geen onmiddellijke garantie tegen dubbelboeken zijn. Toon bron, laatste verversing en mogelijke overlap. [Airbnb-kalendersynchronisatie](https://www.airbnb.co.uk/help/article/99).

De juridische teksten en Sinhala/Tamil-vertalingen moeten voor een publieke uitrol inhoudelijk worden beoordeeld door geschikte lokale reviewers. Maak concrete beloften over herstel, bewaartermijnen en ondersteuning pas als de bijbehorende processen werken.

## Gratis app en betaalde Cloud

Behoud één complete gratis app voor één administratie op het eigen apparaat, inclusief export en lokale back-ups. Laat Cloud betalen voor aantoonbare dienstverlening: synchronisatie, meerdere apparaten, dagelijkse herstelpunten, hosting en eventueel medewerkersbeheer. Houd bestaande gegevens en export bereikbaar na opzegging.

De huidige prijs is LKR 600 per maand of LKR 6.000 per jaar. Dat is een uitgangspunt voor een pilot, nog geen bewezen houdbare prijs. Honderd maandbetalers leveren LKR 60.000 bruto per maand; honderd jaarbetalers gemiddeld LKR 50.000. Daar moeten onder meer betaalverwerking, infrastructuur, ondersteuning en onderhoud uit worden betaald. Ook de gratis app brengt onderhoudskosten mee; de webtekst dat die niets kost is daarom te absoluut.

Meet infrastructuurkosten en ondersteuningsminuten per actief betalend verblijf. Test betaalbereidheid met echte eigenaren en controleer of zij met hun gebruikelijke betaalmiddel kunnen betalen. Geef desgewenst meer nadruk aan jaarbetaling om vaste transactiekosten te spreiden. Voeg geen onbeperkte AI-import toe aan dit lage tarief zonder aantallen en kosten te begrenzen.

Maak expliciet of gratis alleen lokaal betekent of ook zelf hosten. Een openbare GitHub-repository is op zichzelf geen uitgewerkt licentie- en self-hostingbeleid. Kies een licentie en documenteer installatie, upgrades en grenzen van ondersteuning voordat je zelfhosting als product aanbiedt.

## Welke functies daarna waarde toevoegen

| Prioriteit | Toevoeging | Waarde voor de eigenaar |
| --- | --- | --- |
| Hoog | Schoonmaakstatus per kamer, verantwoordelijke en checklist | Vandaag zien welke kamer klaar is voor de volgende gast |
| Hoog | Taken en onderhoud, gekoppeld aan kamer of boeking | De regelkant van de app ondersteunen, met een eenvoudige vervaldatum en status |
| Hoog | Dagafsluiting met kasverschil, openstaande bedragen en platformuitbetalingen | Dagelijks weten wat klopt en wat nog aandacht nodig heeft |
| Middel | Snelle WhatsApp-teksten voor aankomst, route en betaling | Minder herhaald werk; eerst door de eigenaar laten versturen |
| Middel | Desktopwerkplek met zijmenu, kamerplanning en boekingsdetails naast de lijst | Meer overzicht voor administratie op een computer |
| Later | Foto of doorgestuurde boeking omzetten naar een voorstel | Minder overtikken, met verplichte controle voordat iets geboekt wordt |
| Later | Volwaardige channel manager | Alleen kiezen na voldoende praktijkvraag en onderzoek naar partners en toegang |

## Internationale uitbreiding

De website heeft al landenconfiguratie in `apps/web/src/markets`. De boekhoudkern gebruikt echter `BASE_CURRENCY = 'LKR'` en ondersteunt momenteel LKR, USD en EUR. Een extra landenpagina maakt de boekhouding dus niet automatisch geschikt voor dat land.

Maak de basisvaluta een eigenschap van de administratie en behandel aantallen decimalen per valuta. Behoud de bestaande tijdzonefunctie voor bedrijfsdatums. Voeg per land geschikte rekeningindeling, belastinginstellingen, adresvelden, talen en documentteksten toe. Laat een gewijzigde configuratie nooit historische transacties herberekenen. Kies pas na de Sri Lanka-pilot één tweede land om dit ontwerp te toetsen.

## Ontwikkelen in behapbare stappen

1. **Betrouwbaarheid:** herstel, bevestigingen bij sync, browseropslag, roltests en actuele releasecheck. Werk in een aparte testomgeving met synthetische gasten.
2. **Praktijkpilot:** laat vijf tot tien kleine verblijven een volledige boekingscyclus en maandafsluiting doorlopen. Neem goedkope Android-apparaten, slechte verbindingen en moedertaalsprekers op in de pilot. Meet tijd tot eerste boeking, fouten, openstaande syncwijzigingen en benodigde hulp.
3. **Dagelijkse bedrijfsvoering:** bouw de meest terugkerende pilotvraag, waarschijnlijk kamerstatus, taken of dagafsluiting. Test Cloud-betaling, mislukte verlenging, opzegging en export in een testomgeving.
4. **Groei:** maak de desktopapp volwaardig, valideer de kosten per betalend verblijf en bereid daarna één extra markt voor.

Gebruik kleine pull requests met één concreet gebruikersprobleem en bijpassende controles. Houd financiële logica in `packages/core`, schermgedrag in de apps en serverrechten in versiebeheer. Laat databasewijzigingen eerst door een verse installatie en een upgrade van een bestaande database lopen. De live migratiehistorie heeft tijdstempels en een extra migratie `service_only_functions`; de repository gebruikt genummerde bestanden. Leg de relatie vast zodat een nieuwe omgeving dezelfde rechten krijgt.

## Vercel-controle na verleende toegang

De productieomgeving draait in project `homey`. De laatste productie-deployment is `READY`, komt van branch `main` en gebruikt dezelfde commit als deze beoordeling: `9ad5331cb2aec00c652f5fff4e89a33291309f09`. De functies draaien in `bom1` (Mumbai), dezelfde regio als het gekoppelde Supabase-project. `www.homesty.app`, `homesty.app` en het wildcarddomein zijn geverifieerd; het hoofddomein verwijst met een 308 door naar `www`. Rechtstreekse controles van `/en`, `/app` en `/api/version` gaven HTTP 200; de versie-API bevestigde de commit. De opgevraagde foutlogtellingen voor het afgelopen uur bevatten geen regels; dat bewijst niet dat alle gebruikersstromen foutloos werken.

De namen van alle vereiste productievariabelen uit `.env.example` zijn aanwezig, waaronder Supabase, Stripe en de licentieondertekening. Geheime waarden zijn niet ontsleuteld of gecontroleerd; aanwezigheid bewijst dus niet dat betalingen en licenties daadwerkelijk werken. De geheime servervariabelen staan als `sensitive` ingesteld en hebben geen publieke prefix.

Drie concrete verbeterpunten:

1. **Richt een volledige previewomgeving in.** De uitgelezen variabelen van `homey` gelden uitsluitend voor productie. Het tweede Vercel-project `web` heeft een geslaagde preview-deployment maar geen projectvariabelen. Daarmee is nog geen afzonderlijke cloud- en betalingstestomgeving aangetoond. Gebruik een aparte testdatabase, Stripe-testgegevens en een eigen testsleutel voor licenties. Leg vast of `web` daarvoor dient of een overgebleven project is, voordat het wordt aangepast of verwijderd.
2. **Beveilig de wisselkoers-crontaak.** `apps/web/src/app/api/cron/rates/route.ts` controleert geen authenticatie en `CRON_SECRET` ontbreekt in de productievariabelen. De code beperkt herhaald ophalen via een tijdcontrole, maar de route zelf kan zonder inlog worden aangeroepen. Voeg een secret en een controle van de Authorization-header toe en test dat ongeautoriseerde verzoeken geen werk starten. Stem configuratie en release op elkaar af zodat de geplande taak blijft werken. De taak is tijdens deze review niet aangeroepen. [Vercel: cronbeveiliging](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs#securing-cron-jobs).
3. **Trek release-instellingen gelijk.** Vercel staat op Node `26.x`, terwijl de live-check-workflow Node 22 gebruikt en de lokale verificatie op Node 24 draaide. Kies en documenteer één ondersteunde versie voor ontwikkeling, CI en productie. De productiebranch is `main`, terwijl de opgehaalde standaardbranch anders heet; leg vast hoe wijzigingen naar productie gaan.

Deze controle was alleen-lezen. Er zijn geen domeinen, variabelen, deployments of productiegegevens gewijzigd.

## Uitgevoerde desktopwijzigingen

De publieke website heeft op brede schermen een ruimere, begrensde inhoudsbreedte, een volledig zichtbare telefoonpreview en een directe knop naar de browserdemo. Platformlogo's staan op één horizontale strook, de drie gebruiksstappen naast elkaar, en prijzen en vragen benutten twee kolommen. De screenshotstrook is vanaf het begin bereikbaar en met het toetsenbord te bedienen; de oorspronkelijke gecentreerde overflow kon de eerste afbeeldingen buiten bereik zetten.

Ook footer, login, juridische pagina's en gastverblijfpagina's zijn aangepast. Juridische pagina's zetten de samenvatting naast de tekst. Alle drie gastverblijfontwerpen krijgen bredere foto's, kamerkaarten en contactblokken. De mobiele indeling blijft één kolom. Het menu klapt op middelgrote schermen eerder in om de langere vertalingen ruimte te geven.

De afzonderlijke Expo-browserapp is niet herontworpen: de begrenzing van 520 pixels in `apps/mobile/src/app/_layout.tsx` blijft daar aanwezig. Een wijziging daarvan vraagt om een eigen desktopnavigatie en controles van de boekingsschermen, niet alleen een grotere breedte.

## Verificatie en grenzen

- 349 tests van de boekhoudkern geslaagd; zeven Postgres-integratietests overgeslagen wegens ontbrekende lokale `PG_TEST_URL`.
- Elf website-routetests en twintig Stripe-webhooktests met testdoubles geslaagd.
- Elf tests voor cloudfouten en exports van de mobiele app geslaagd.
- TypeScript-controle voor alle workspaces en Next.js-productiebuild geslaagd.
- Vertaalstructuur gecontroleerd: 242 websitestrings en 1.351 app-sleutels in drie talen.
- De gecommitteerde browserapp komt volgens de bronvingerafdruk overeen met de appcode.
- Homepage op 320, 390, 1.024 en 1.440 pixels in alle drie talen gecontroleerd op horizontale overflow en kolomindeling. Privacy, landenpagina, login en alle drie gastverblijfontwerpen ook op desktop gecontroleerd. De browserdemo opent vanuit de nieuwe knop.
- `.gitattributes` toegevoegd: vaste LF-regelafbrekingen voorkomen dat bytevergelijkingen van gegenereerde SQL en TypeScript op Windows onterecht falen.
- Geen live betaling, herstel van productiegegevens of test op een fysieke Android-telefoon uitgevoerd. De Android/OTA-tests vereisen hun eigen Node-testopdracht en Java-gereedschap; de brede Vitest-opdracht voor de mobiele map neemt die Node-test ten onrechte mee. De gerichte mobiele Vitest-tests slagen.
- Supabase en Vercel zijn alleen uitgelezen. Na verleende teamtoegang zijn deploymentstatus, domeinen en namen en omgevingen van configuratievariabelen gecontroleerd; geheime waarden niet. De layoutwijzigingen zijn lokaal voorbereid en niet naar productie gepubliceerd.
