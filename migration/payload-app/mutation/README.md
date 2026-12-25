# Mutasjonstesting

Stryker ødelegger koden med vilje, én liten endring om gangen (en «mutant»: `>=` blir `>`, en
sjekk fjernes), og kjører testene. Feiler en test, er mutanten drept. Overlever den, kan den
samme feilen snike seg inn uten at noen test merker det.

Hvilke filer som dekkes, står i `mutate` i `stryker.config.json`: tilgang, innlogging, betaling
og billetter. Endrede tekster (`StringLiteral`) er slått av, siden de mest gir støy om
feilmeldinger og e-poster.

**På GitHub** (`payload-mutation`): en pull request prøver bare linjene som er endret, eller alt
hvis noe i `mutation/` er endret. En merge prøver alt, med én jobb per fil
(store filer er delt). Da feiler jobben hvis færre enn 45 % av mutantene blir drept (`break`);
i en pull request er resultatet bare til opplysning. Det står i oppsummeringen av kjøringen, og
hele rapporten ligger som vedlegg der.

**Lokalt**, gjerne én fil om gangen. Databasebrukeren må kunne opprette databaser, for hver
arbeider får sin egen:

    npm ci && npm ci --prefix mutation
    TEST_DATABASE_URI=postgres://…/payload_test npm run test:mutation -- --mutate src/access.ts

Målet er ikke 100 %. Noen mutanter endrer ikke oppførselen, eller bare en loggmelding. Se etter
dem som overlever i en sjekk av hvem som slipper inn, hva det koster eller hva som er brukt opp.

Stryker har sin egen `package.json` her fordi produksjonsbildet tar med hele `node_modules`.
