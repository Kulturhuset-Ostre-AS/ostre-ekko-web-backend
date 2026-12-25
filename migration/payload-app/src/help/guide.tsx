import type { ReactNode } from 'react'

/**
 * Brukerveiledningen for redaksjonen, vist i admin på /admin/hjelp
 * (components/help/HelpView.tsx). Den beskriver admin og ligger derfor her, ved siden
 * av koden: endres et skjermbilde, endres kapittelet samtidig.
 *
 * Et kapittels `id` er adressen (/admin/hjelp#<id>). HELP_FOR nederst sier hvilket
 * kapittel hver samling og global hører til; spørsmålstegnet over listen og øverst i
 * hvert dokument (help/plugin.ts) leder dit.
 *
 * Knappene i admin kommer fra Payload og står på engelsk (Publish changes, Save draft,
 * Preview …). Veiledningen bruker de navnene, så det man leser er det man ser.
 */

export type Chapter = { id: string; title: string; body: ReactNode }

export const GUIDE_TITLE = 'Brukerveiledning for EKKO-admin'

export const CHAPTERS: Chapter[] = [
  {
    id: 'om',
    title: 'Om veiledningen',
    body: (
      <>
        <p>
          Her står det hvordan du jobber i admin for ekko.no: arrangementer, nyheter, artister, faste sider, medlemskap og billetter. Spørsmålstegnet
          over hver liste og øverst i hvert dokument fører rett til kapittelet som hører til.
        </p>
        <p>
          Feltnavnene er stort sett på norsk, men knappene kommer fra publiseringsverktøyet (Payload) og står på engelsk. Veiledningen bruker de engelske
          navnene, slik at det du leser er det du ser på skjermen.
        </p>
        <p>Øverst i veiledningen finner du lenken tilbake til der du var.</p>
      </>
    ),
  },
  {
    id: 'innlogging',
    title: 'Logge inn',
    body: (
      <>
        <p>
          Admin ligger på <strong>admin.ekko.no</strong>. Et passord alene slipper deg ikke inn: du trenger enten en passkey eller passord sammen med en
          kode fra en autentiseringsapp.
        </p>
        <h3 id="passkey">Med passkey (anbefalt)</h3>
        <p>
          En passkey lar deg logge inn med Face ID, Touch ID, Windows Hello eller en sikkerhetsnøkkel, uten passord. Trykk «Logg inn med passkey» på
          innloggingssiden. Passkeyen hører til admin.ekko.no og til maskinen eller passordhåndtereren der du la den til.
        </p>
        <h3 id="app">Med passord og kode fra app</h3>
        <p>
          Skriv e-post og passord, og deretter den sekssifrede koden fra appen (for eksempel Google Authenticator, Microsoft Authenticator eller
          1Password). Koden byttes hvert 30. sekund.
        </p>
        <h3 id="forste-gang">Første gang</h3>
        <ol>
          <li>Logg inn med e-post og passordet du har fått.</li>
          <li>Du får en sekssifret kode på e-post. Den gjelder i ti minutter.</li>
          <li>Velg hva du vil bruke neste gang: passkey eller autentiseringsapp. Etter det er du inne.</li>
        </ol>
        <h3 id="reservekoder">Reservekoder</h3>
        <p>
          Når du setter opp passkey eller app, får du ti reservekoder. De vises bare én gang, så ta vare på dem et trygt sted. Har du ikke telefonen,
          skriver du en reservekode der appen ber om koden. Hver kode virker én gang.
        </p>
        <h3 id="konto">Kontosiden</h3>
        <p>
          Trykk på kontoikonet øverst til høyre. Under «Sikkerhet» kan du legge til flere passkeys (for eksempel én på jobbmaskinen og én på telefonen),
          flytte autentiseringsappen til ny telefon og lage nye reservekoder. Bare du selv kan endre dette på din konto.
        </p>
        <h3 id="laast">Låst ute?</h3>
        <ul>
          <li>Fem feil passord låser kontoen en kort stund. Vent ti minutter og prøv igjen.</li>
          <li>Fem feil koder sperrer kodeinnloggingen i et kvarter.</li>
          <li>Har du glemt passordet, trykk «Glemt passord?». Du må fortsatt bruke passkey eller kode etterpå.</li>
          <li>Har du mistet både telefonen og reservekodene, må en annen i redaksjonen hjelpe deg.</li>
        </ul>
        <p>Alle innlogginger, også mislykkede, havner i innloggingsloggen (se kapittelet om loggene).</p>
      </>
    ),
  },
  {
    id: 'publisering',
    title: 'Utkast, publisering og forhåndsvisning',
    body: (
      <>
        <p>Arrangementer, nyheter, Arena, artister og opptredener har utkast. Det betyr at ingenting du skriver vises på nettsiden før du publiserer.</p>
        <ul>
          <li>
            <strong>Autolagring:</strong> Mens du skriver, lagres utkastet av seg selv. Du mister ikke arbeid om du lukker fanen.
          </li>
          <li>
            <strong>Save draft:</strong> Lagrer utkastet uten å publisere.
          </li>
          <li>
            <strong>Publish changes:</strong> Gjør endringene synlige på ekko.no. Er «Publiseringsdato» satt fram i tid, vises de først da. Etter
            «Utløpsdato» skjules siden igjen.
          </li>
          <li>
            <strong>Unpublish:</strong> (i menyen ved siden av knappene) tar saken ned fra nettsiden, men beholder den i admin.
          </li>
        </ul>
        <h3 id="forhandsvisning">Forhåndsvisning</h3>
        <p>
          «Preview» åpner siden slik den blir på nettsiden, med utkastet ditt. For arrangementer og festivaler finnes også «Live Preview», som viser siden
          ved siden av skjemaet og oppdateres mens du skriver. Forhåndsvisningen følger språket du har valgt øverst.
        </p>
        <h3 id="versjoner">Versjoner</h3>
        <p>
          Under fanen «Versions» ser du tidligere versjoner av saken og kan hente tilbake en eldre. De 20 siste versjonene tas vare på. Hvem som gjorde
          hva, står i endringsloggen.
        </p>
        <h3 id="lenkenavn">Lenkenavn (slug)</h3>
        <p>
          Feltet «Slug» i sidefeltet er siste del av adressen, for eksempel ekko.no/ostre/<em>navnet-her</em>. Bruk små bokstaver og bindestrek. Endrer
          du den på en sak som allerede er ute, slutter gamle lenker til saken å virke.
        </p>
      </>
    ),
  },
  {
    id: 'sprak',
    title: 'Norsk og engelsk',
    body: (
      <>
        <p>
          Nettsiden finnes på norsk og engelsk. Velg språk med språkvelgeren øverst i dokumentet. Felt som kan oversettes, har egen tekst per språk;
          felt som datoer, bilder og koblinger er felles.
        </p>
        <p>Mangler en engelsk tekst, viser den engelske nettsiden den norske i stedet.</p>
        <h3 id="oversett">Oversett fra norsk</h3>
        <p>
          I den engelske visningen av et arrangement, en nyhet, en artist eller en Arena-sak finnes knappen «Oversett fra norsk (utkast)». Den
          maskinoversetter de norske tekstene og lagrer resultatet som et engelsk <strong>utkast</strong>. Ingenting publiseres av seg selv: les
          gjennom, rett opp og publiser selv. Spilleplanen oversettes ikke.
        </p>
      </>
    ),
  },
  {
    id: 'arrangementer',
    title: 'Arrangementer og festivaler',
    body: (
      <>
        <p>
          Konserter, klubbkvelder og festivaler ligger alle under «Events». Feltet «Entry Type» i sidefeltet sier om det er et vanlig arrangement
          (event) eller en festival. Festivaler får flere felt: farger, program per dag, billettkategorier, seksjoner og fanzine.
        </p>
        <h3 id="arr-info">Tid og praktisk info</h3>
        <ul>
          <li>Dato og eventuelt sluttdato. Kryss av for flerdagers om arrangementet går over flere dager.</li>
          <li>«Dørene åpner», «Starttid» og «Ferdig» skrives som TT:MM, for eksempel 21:00.</li>
          <li>Aldersgrense, praktisk info og spilleplan vises på arrangementssiden. Spilleplanen skrives én linje per sett.</li>
          <li>«Location» er scenen eller rommet, og «Organizer» gir linjen «… presenterer:».</li>
        </ul>
        <h3 id="arr-billetter">Billetter</h3>
        <p>Det finnes to måter å selge billetter på:</p>
        <ul>
          <li>
            <strong>Lenke til billettselger:</strong> Lim inn adressen i «Ticket Link», og beskriv prisene i «Ticket Description».
          </li>
          <li>
            <strong>Egen billettbutikk:</strong> Legg til rader under «Billettyper (egen butikk)» med navn og pris i kroner. Lar du antallet stå tomt,
            brukes kapasiteten til stedet. Fjern krysset «Til salgs» for å stoppe salget av en billettype.
          </li>
        </ul>
        <h3 id="arr-koblinger">Koblinger</h3>
        <p>
          Opptredener («Performances») kobler artister til arrangementet med tid og scene. Et arrangement kan også kobles til en festival og til nyheter.
        </p>
      </>
    ),
  },
  {
    id: 'nyheter',
    title: 'Nyheter',
    body: (
      <>
        <p>
          Nyheter vises på Østre-sidene. Fyll inn tittel, publiseringsdato, ingress og tekst. «News Photo» er bildet i listen over nyheter, og «Page Photo»
          er bildet øverst i selve saken.
        </p>
        <p>Under «Complex Content» kan du bygge saken med blokker: tekst, bilder, video og mer.</p>
      </>
    ),
  },
  {
    id: 'artister',
    title: 'Artister og opptredener',
    body: (
      <>
        <p>
          En artist har en egen side med bilde, biografi og flere bilder. «Artist Meta» er for eksempel plateselskap eller land. Fjern krysset «Is
          Visible» for å skjule artisten uten å slette.
        </p>
        <p>
          En opptreden («Performance») er én artist på én scene til én tid. Den kobles til både artisten og arrangementet, og det er den som gir
          tidsplanen på festivalsidene.
        </p>
      </>
    ),
  },
  {
    id: 'arena',
    title: 'Arena',
    body: (
      <>
        <p>Arena-sakene vises på Østre-siden. En sak har tittel, artistnavn, prosjekttittel, eventuelt en videoadresse, tekst og koblede artister.</p>
      </>
    ),
  },
  {
    id: 'steder',
    title: 'Steder, arrangører og stikkord',
    body: (
      <>
        <ul>
          <li>
            <strong>Steder</strong> er scener og rom. «Kapasitet» brukes som største antall billetter i egen billettbutikk når en billettype ikke har eget
            antall.
          </li>
          <li>
            <strong>Arrangører</strong> er bare et navn, som vises som «… presenterer:» på arrangementssiden.
          </li>
          <li>
            <strong>Stikkord</strong> («Tags») brukes til å gruppere innhold.
          </li>
        </ul>
        <p>Endrer du navnet på et sted eller en arrangør, endres det overalt der det er brukt.</p>
      </>
    ),
  },
  {
    id: 'media',
    title: 'Bilder og filer',
    body: (
      <>
        <p>
          Alle bilder, lydfiler, videoer og PDF-er ligger i «Media». Du kan laste opp her, eller rett fra et bildefelt i en sak. Nettsiden lager selv
          mindre versjoner av bildene.
        </p>
        <ul>
          <li>Skriv en kort beskrivelse i «Alt». Den leses opp for blinde og svaksynte, og vises om bildet ikke lastes.</li>
          <li>Last opp bildet i god størrelse. Rundt 2000 piksler bredt er nok.</li>
          <li>Sletter du et bilde, forsvinner det fra alle saker som bruker det.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'faste-sider',
    title: 'Faste sider',
    body: (
      <>
        <p>
          Under «Globals» ligger sidene det bare finnes én av: forsiden, Østre, EKKO festivalinfo, Om, Juridisk og Arkiv. «Global Info» er kontaktinfo,
          bunntekst og lenker til sosiale medier som vises på alle sider.
        </p>
        <p>Disse sidene har ikke utkast. Det du lagrer med «Save», vises på nettsiden med en gang.</p>
      </>
    ),
  },
  {
    id: 'medlemskap',
    title: 'Medlemskap',
    body: (
      <>
        <h3 id="medlemskap-oppsett">Oppsett</h3>
        <p>
          «Medlemskap – oppsett» styrer nettsalget: hovedbryteren «Salg åpent», prisene for ordinær og student (per halvår), og teksten på
          medlemskapssiden.
        </p>
        <h3 id="medlemmer">Medlemmer</h3>
        <p>
          Medlemsregisteret inneholder personopplysninger. Bruk det bare til det det er ment for. Et medlem er aktivt så lenge «gyldig til»-datoen ikke er
          passert. Kjøper noen igjen med samme e-post, forlenges medlemskapet.
        </p>
        <ul>
          <li>
            <strong>Dørsalg:</strong> Opprett medlemmet her med navn, e-post, type og gyldig til. Medlemsnummeret lages av seg selv.
          </li>
          <li>
            <strong>Medlemskort:</strong> Skriv ut kortet fra medlemmet, eller alle som ikke er hentet fra lenken «Skriv ut uhentede medlemskort» i menyen.
            Kryss av «Medlemsbevis hentet» når kortet er levert.
          </li>
          <li>
            <strong>Eksport:</strong> En regnearkfil med alle medlemmer ligger på /api/commerce/members/export.csv mens du er logget inn.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'billetter',
    title: 'Billetter, ordre og kundekontoer',
    body: (
      <>
        <ul>
          <li>
            <strong>Ordre</strong> er kjøp av billetter og medlemskap. De lages av nettsiden. Kvitteringsnummeret tildeles av seg selv og skal aldri endres.
          </li>
          <li>
            <strong>Billetter</strong> lages når en billettordre er betalt, én per billett. Status er gyldig, brukt eller refundert.
          </li>
          <li>
            <strong>Kundekontoer</strong> er publikums egne kontoer på nettsiden. De har ingen tilgang til admin.
          </li>
        </ul>
        <h3 id="refusjon">Refusjon</h3>
        <p>
          Refunder først i betalingsløsningen. Sett deretter ordren og billettene til «refunded», slik at billettene ikke slipper inn i døra og rapportene
          blir riktige.
        </p>
        <h3 id="skanning">Skanne billetter i døra</h3>
        <p>
          «Skann billetter» i menyen åpner skanneren på nettsiden. Du må være logget inn i admin på samme telefon. Skanneren sier fra om en billett er
          brukt før, og viser medlemsstatus når du skanner et medlemskort.
        </p>
      </>
    ),
  },
  {
    id: 'rapporter',
    title: 'Salgsrapporter',
    body: (
      <>
        <p>
          «Salgsrapporter» i menyen viser billett- og medlemssalg for denne måneden, hittil i år, et helt år eller et tidsrom du velger, og kan
          filtreres på arrangement. Hvert utvalg kan lastes ned som regneark.
        </p>
      </>
    ),
  },
  {
    id: 'brukere',
    title: 'Brukere i admin',
    body: (
      <>
        <p>
          Alle under «Users» har full tilgang til admin. Gi derfor bare tilgang til dem som trenger det, og fjern brukere som har sluttet.
          Kolonnen «Sist innlogget» viser når hver bruker sist logget inn.
        </p>
        <ol>
          <li>Opprett brukeren med e-post, navn og et midlertidig passord.</li>
          <li>Gi passordet til personen på en trygg måte (ikke i samme e-post som brukernavnet).</li>
          <li>Første innlogging gir en kode på e-post, og deretter setter personen opp passkey eller app selv.</li>
        </ol>
        <p>Tjenestebrukeren som henter innhold fra den gamle nettsiden (import@ekko.no), skal ikke slettes.</p>
      </>
    ),
  },
  {
    id: 'logger',
    title: 'Endringslogg og innloggingslogg',
    body: (
      <>
        <p>Under «Admin» i menyen ligger to logger. Ingen kan endre eller slette oppføringene.</p>
        <h3 id="endringslogg">Endringslogg</h3>
        <p>
          Viser hvem som opprettet, endret, lagret utkast av, publiserte, avpubliserte eller slettet hva, og når, og på hvilket språk. Trykk på tittelen
          for å åpne det som ble endret. Vil du se nøyaktig hva som ble endret, åpner du saken og ser under «Versions».
        </p>
        <p>
          Autolagring mens noen skriver, er ikke med. Heller ikke det nettsiden selv lager (kjøp, ordre, billetter, kundekontoer) eller den automatiske
          hentingen fra den gamle nettsiden.
        </p>
        <h3 id="innloggingslogg">Innloggingslogg</h3>
        <p>
          Viser hvem som har logget inn, når og hvordan (passkey, kode fra app, reservekode eller kode på e-post), og mislykkede forsøk som feil passord
          eller feil kode. Den viser også når noen har lagt til eller fjernet en passkey eller autentiseringsapp, eller laget nye reservekoder.
        </p>
        <p>
          Ser du innlogginger du ikke kjenner igjen, eller mange feil passord på en konto, bør brukeren bytte passord og se over passkeys og app på
          kontosiden.
        </p>
      </>
    ),
  },
]

/** Kapittelet (og teksten på lenken) som hører til hver samling og global. */
export type Help = { anchor: string; label: string }

const ch = (anchor: string, label: string): Help => ({ anchor, label })

export const HELP_FOR: Record<string, Help> = {
  events: ch('arrangementer', 'Hjelp: arrangementer og festivaler'),
  news: ch('nyheter', 'Hjelp: nyheter'),
  arena: ch('arena', 'Hjelp: Arena'),
  artists: ch('artister', 'Hjelp: artister og opptredener'),
  performance: ch('artister', 'Hjelp: artister og opptredener'),
  locations: ch('steder', 'Hjelp: steder'),
  organizers: ch('steder', 'Hjelp: arrangører'),
  tags: ch('steder', 'Hjelp: stikkord'),
  media: ch('media', 'Hjelp: bilder og filer'),
  users: ch('brukere', 'Hjelp: brukere i admin'),
  orders: ch('billetter', 'Hjelp: ordre'),
  tickets: ch('billetter', 'Hjelp: billetter'),
  customers: ch('billetter', 'Hjelp: kundekontoer'),
  members: ch('medlemmer', 'Hjelp: medlemmer'),
  'change-log': ch('endringslogg', 'Hjelp: endringsloggen'),
  'sign-in-log': ch('innloggingslogg', 'Hjelp: innloggingsloggen'),
  homepage: ch('faste-sider', 'Hjelp: faste sider'),
  oestre: ch('faste-sider', 'Hjelp: faste sider'),
  ekko_festival_info: ch('faste-sider', 'Hjelp: faste sider'),
  about: ch('faste-sider', 'Hjelp: faste sider'),
  legal: ch('faste-sider', 'Hjelp: faste sider'),
  archive: ch('faste-sider', 'Hjelp: faste sider'),
  globalInfo: ch('faste-sider', 'Hjelp: faste sider'),
  'membership-config': ch('medlemskap-oppsett', 'Hjelp: medlemskap'),
}
