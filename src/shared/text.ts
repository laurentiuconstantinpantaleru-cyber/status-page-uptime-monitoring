/**
 * Every text people read, in Romanian, from this one file (D-055): the public status page, /docs, /api,
 * login, the acknowledgment page, the admin pages, their buttons, statuses, validation messages and error
 * pages, the Telegram and email alerts, the TLS warnings, the monthly report PDF and its email, and the
 * status badge. Templates read it as `it.t`; code imports `text`. Nothing replaces words at runtime.
 * The JSON API (C-004), code, logs, CLI output and database values stay English.
 */

const PLURAL = new Intl.PluralRules('ro-RO');

/**
 * `1 componentă`, `2 componente`, `20 de componente`: Romanian counts take "de" from 20 on
 * (Intl's `other`), except when the number ends in 01–19.
 */
export function count(n: number, one: string, many: string): string {
  const kind = PLURAL.select(n);
  if (kind === 'one') return `${n} ${one}`;
  return kind === 'few' ? `${n} ${many}` : `${n} de ${many}`;
}

/** `A`, `A și B`, `A, B și C`. */
export const listOf = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} și ${words.at(-1)}`);

/** `99,99%`: the decimal comma. */
export const decimal = (value: string) => value.replace('.', ',');

const minutes = (n: number) => count(n, 'minut', 'minute');
const days = (n: number) => count(n, 'zi', 'zile');
const components = (n: number) => count(n, 'componentă', 'componente');

/** Status keys as the code knows them (`Status` in src/web/status/model.ts). */
type StatusKey = 'ok' | 'degraded' | 'outage' | 'maint' | 'nodata';
type Stage = 'investigating' | 'identified' | 'monitoring' | 'resolved';

const STATUS: Record<StatusKey, string> = { ok: 'Funcțional', degraded: 'Lent', outage: 'Căzut', maint: 'Mentenanță', nodata: 'Fără date încă' };

const CAUSE: Record<string, string> = {
  timeout: 'Timp de răspuns depășit',
  http_5xx: 'Erori de server (5xx)',
  unexpected_status: 'Cod de răspuns neașteptat',
  keyword_missing: 'Lipsește textul așteptat',
  dns: 'Eroare DNS',
  tls: 'Problemă cu certificatul TLS',
  connection: 'Conexiune eșuată',
  unknown: 'Necunoscut',
};

const SERVER_DOWN = 'Serverul nu a răspuns.';
const IN_A_MOMENT = 'Încearcă din nou peste câteva momente.';

export const text = {
  lang: 'ro',

  /* ---------- Dates and times (src/shared/time.ts) ---------- */
  time: {
    months: ['ian.', 'feb.', 'mar.', 'apr.', 'mai', 'iun.', 'iul.', 'aug.', 'sept.', 'oct.', 'nov.', 'dec.'],
    monthsLong: ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie'],
    /** 0 = Sunday, as `getUTCDay`. */
    weekdays: ['dum.', 'lun.', 'mar.', 'mie.', 'joi', 'vin.', 'sâm.'],
    zoneNote: 'Orele sunt în ora României (EET, EEST vara).',
  },

  /* ---------- What every page shares ---------- */
  common: {
    backToStatus: 'Înapoi la pagina de status',
    tryAgain: 'Încearcă din nou',
    minutes,
    days,
    and: 'și',
  },
  header: {
    status: 'Status',
    api: 'API',
    docs: 'Documentație',
    dashboard: 'Panou',
    incidents: 'Incidente',
    maintenance: 'Mentenanță',
    reports: 'Rapoarte',
    login: 'Autentificare',
    logout: 'Ieșire',
    menu: 'Meniu',
    mainNav: 'Navigare principală',
    toDark: 'Treci la tema întunecată',
    toLight: 'Treci la tema luminoasă',
  },

  /* ---------- Statuses, stages and causes ---------- */
  status: STATUS,
  /** A day of the band: "Fără date" rather than "încă". */
  dayStatus: { ...STATUS, nodata: 'Fără date' } as Record<StatusKey, string>,
  stage: {
    investigating: 'Investigăm',
    identified: 'Cauză identificată',
    monitoring: 'Monitorizăm',
    resolved: 'Rezolvat',
  } as Record<Stage, string>,
  cause: CAUSE,
  /** An incident has no written title: `<monitor> <phrase>`. */
  causePhrase: {
    timeout: 'nu a răspuns la timp',
    http_5xx: 'răspunde cu erori de server',
    unexpected_status: 'răspunde cu un cod neașteptat',
    keyword_missing: 'nu conține textul așteptat',
    dns: 'nu se găsește în DNS',
    tls: 'are o problemă cu certificatul TLS',
    connection: 'nu acceptă conexiunea',
  } as Record<string, string>,
  causeFallback: 'nu funcționează',

  /* ---------- Public status page (DS-p26-public-status) ---------- */
  statusPage: {
    title: (headline: string, product: string) => `${headline} · Status ${product}`,
    everyOrganization: 'Toate organizațiile',
    updated: 'Actualizat la',
    tallyLabel: 'Componente după stare',
    tally: { outage: 'Căzute', degraded: 'Lente', maint: 'În mentenanță', ok: 'Funcționale' } as Record<string, string>,
    noComponents: { headline: 'Nicio componentă încă', summary: 'Fiecare componentă apare aici după prima verificare.' },
    noData: { headline: 'Fără date încă', summary: 'Fiecare componentă își arată starea după prima verificare.' },
    allOk: { headline: 'Toate componentele funcționează', summary: 'Toate componentele au trecut de ultima verificare.' },
    worstHeadline: {
      outage: (n: number) => `${components(n)} ${n === 1 ? 'căzută' : 'căzute'}`,
      degraded: (n: number) => `${components(n)} ${n === 1 ? 'lentă' : 'lente'}`,
      maint: () => 'Mentenanță în desfășurare',
    } as Record<string, (n: number) => string>,
    worstSummary: {
      outage: (names: string[]) => `${names.length === 1 ? 'Componentă căzută' : 'Componente căzute'}: ${listOf(names)}. Restul funcționează.`,
      degraded: (names: string[]) => `${names.length === 1 ? 'Componentă lentă' : 'Componente lente'}: ${listOf(names)}. Restul funcționează.`,
      maint: (names: string[]) => `În mentenanță: ${listOf(names)}. Restul funcționează.`,
    } as Record<string, (names: string[]) => string>,
    slowTitle: (name: string) => `${name} răspunde lent`,
    maintTitle: (name: string) => `Mentenanță planificată pentru ${name}`,
    announcements: 'Anunțuri',
    happeningNow: 'Acum',
    affects: 'Afectează',
    since: 'din',
    downFor: 'căzut de',
    updates: (n: number) => `Actualizări (${n})`,
    noUpdates: 'Nicio actualizare încă.',
    lastCheck: 'ultima verificare',
    slowText: 'Răspunsurile sunt mai lente decât limita acestei componente. Verificările continuă; nu se socotește indisponibilitate.',
    from: 'de la',
    to: 'până la',
    maintText: 'Lucrări planificate. Verificările continuă; nu se socotește indisponibilitate.',
    components: 'Componente',
    last90: 'Ultimele 90 de zile',
    last30Shown: 'Se văd ultimele 30 de zile',
    empty: 'Componentele apar aici după prima verificare, cu starea și disponibilitatea pe 90 de zile.',
    manageMonitors: 'Administrează monitoarele',
    cols: { component: 'Componentă', status: 'Stare', d90: '90 de zile', d30: '30 de zile' },
    groupCount: components,
    uptime90: 'disponibilitate, 90 de zile',
    uptime30: 'disponibilitate, 30 de zile',
    barsLabel: (name: string) => `${name}, starea pe zile, de la cea mai veche`,
    ago90: 'acum 90 de zile',
    ago30: 'acum 30 de zile',
    today: 'Azi',
    todaySuffix: ' (azi)',
    legend: 'Legendă',
    hint: 'Indică, atinge sau mută-te cu săgețile de-a lungul unei benzi ca să vezi fiecare zi. O zi începe la 02:00 (03:00 vara) ora României.',
    day: {
      noChecksYet: 'Nicio verificare încă',
      noChecksThisDay: 'Nicio verificare în această zi',
      downSince: (time: string) => `Căzut de la ${time}`,
      downFor: (span: string) => `Căzut timp de ${span}`,
      maintFor: (span: string) => `Mentenanță timp de ${span}`,
      noIncidents: 'Niciun incident',
    },
    chart: {
      title: 'Timpi de răspuns',
      component: 'Componentă',
      period: 'Perioadă',
      hours: '24 de ore',
      days: '30 de zile',
      lastHours: 'ultimele 24 de ore',
      lastDays: 'ultimele 30 de zile',
      mean: 'Medie',
      slowest: 'Cel mai lent',
      note: 'Media pe oră sau pe zi, în milisecunde, a verificărilor programate care au primit răspuns.',
      asTable: 'Arată ca tabel',
      hourCol: 'Ora (ora României)',
      dayCol: 'Ziua (UTC)',
      noAnswers: 'fără răspuns',
      noChecks: 'fără verificări',
      gap: 'Fără răspuns',
      perHour: 'timpul mediu de răspuns pe oră, ultimele 24 de ore',
      perDay: 'timpul mediu de răspuns pe zi, ultimele 30 de zile',
      noAnswersAria: 'fără răspuns',
      meanAria: 'medie',
      slowestAria: 'cel mai lent',
      hoursAgo: 'acum 24 h',
      now: 'acum',
      daysAgo: 'acum 30 de zile',
      todayAxis: 'azi',
    },
    past: 'Anunțuri anterioare',
    pastMeta: 'Ultimele 90 de zile, cele mai noi primele',
    noPast: 'Niciun incident în ultimele 90 de zile.',
    resolved: 'Rezolvat',
    lasted: 'a durat',
    affectsLower: 'afectează',
    showAll: (n: number) => `Arată toate cele ${n} actualizări`,
    uptimeNote: 'Disponibilitatea nu include ferestrele de mentenanță.',
    apiLink: 'Badge de status și documentația API',
    error: {
      headline: 'Statusul nu s-a putut încărca',
      summary: `Pagina nu a putut ajunge la serviciul de status, așa că nu poate arăta starea, disponibilitatea sau incidentele. ${IN_A_MOMENT}`,
    },
    gone: 'Această pagină de status nu există.',
  },

  /* ---------- Docs (DS-p26-docs) ---------- */
  docs: {
    title: 'Cum funcționează monitorizarea',
    intro: (product: string) => `Ce verifică ${product}, când deschide și închide un incident și cum se calculează cifrele de pe pagina de status.`,
    nav: 'Navigare în documentație',
    searchLabel: 'Caută în documentație',
    placeholder: 'De exemplu: TLS, escaladare',
    search: 'Caută',
    clear: 'Șterge căutarea',
    onThisPage: 'Pe această pagină',
    resultsFor: (term: string) => `Rezultatele căutării pentru ${term}`,
    quoted: (term: string) => `„${term}”`,
    noneBefore: 'Nicio secțiune nu conține',
    noneAfter: 'Încearcă alt cuvânt sau',
    clearLink: 'șterge căutarea',
    count: (n: number) => (n === 0 ? 'Nicio secțiune nu se potrivește' : n === 1 ? '1 secțiune se potrivește' : `${count(n, 'secțiune', 'secțiuni')} se potrivesc`),
    /** The sections, in order; each `html` is trusted, and its `<h2>` gets the section's icon. */
    sections: [
      {
        id: 'checks',
        title: 'Verificări',
        html: `<h2 id="checks-title">Verificări</h2>
<p>Fiecare monitor țintește un URL. Un worker îl verifică implicit la fiecare <span class="num">5</span> minute; un admin poate alege orice interval de la <span class="num">1</span> la <span class="num">60</span> de minute. O verificare așteaptă un răspuns până la <span class="num">30</span> de secunde, destul cât să se trezească o găzduire gratuită adormită.</p>
<div class="checks">
  <div class="card"><strong>Cod HTTP</strong><p>Răspunsul trebuie să aibă codul așteptat, <code>200</code> dacă monitorul nu spune altfel. Un <code>5xx</code> sau orice alt cod pică verificarea.</p></div>
  <div class="card"><strong>Cuvânt-cheie</strong><p>Dacă monitorul are un cuvânt-cheie, pagina trebuie să îl conțină exact, cu aceleași majuscule. Un cuvânt-cheie lipsă pică verificarea.</p></div>
  <div class="card"><strong>Timp de răspuns</strong><p>Dacă monitorul are un prag, un răspuns mai lent îl face Lent. Tot se socotește funcțional.</p></div>
  <div class="card"><strong>Expirarea certificatului TLS</strong><p>Pentru monitoarele HTTPS, workerul citește când expiră certificatul și avertizează cu 30 de zile și din nou cu 7 zile înainte.</p></div>
</div>
<p>O verificare picată își notează cauza: timp depășit, <code>5xx</code>, cod neașteptat, cuvânt-cheie lipsă, DNS, TLS sau conexiune. Verificările brute se păstrează 7 zile, apoi se însumează pe oră și pe zi.</p>`,
      },
      {
        id: 'incidents',
        title: 'Incidente',
        html: `<h2 id="incidents-title">Incidente</h2>
<p>O verificare picată nu e un incident: rețelele mai au sughițuri. Un incident se deschide doar când eroarea e reală.</p>
<ol class="steps">
  <li>Verificarea unui worker pică.</li>
  <li>Un al doilea worker, independent, verifică imediat același URL și trebuie să pice și el.</li>
  <li>După <span class="num">2</span> eșecuri confirmate la rând, monitorul e Căzut și se deschide un incident, cu cauza lui.</li>
  <li>După <span class="num">2</span> verificări reușite la rând, incidentul se închide singur.</li>
</ol>
<h3>Când problema e workerul</h3>
<p>Dacă majoritatea monitoarelor unui worker pică deodată, iar celălalt worker ajunge la ele fără probleme, vina e a rețelei acelui worker (de exemplu DNS-ul lui), nu a site-urilor. Nu se deschide niciun incident, iar adminii văd în panou o defecțiune a workerului.</p>
<h3>Actualizări</h3>
<p>Oamenii din echipă publică actualizări pe măsură ce incidentul trece prin etapele Investigăm, Cauză identificată, Monitorizăm și Rezolvat. Ele apar pe pagina de status.</p>`,
      },
      {
        id: 'maintenance',
        title: 'Ferestre de mentenanță',
        html: `<h2 id="maintenance-title">Ferestre de mentenanță</h2>
<p>Lucrările planificate nu trebuie să arate ca o pană. În timpul unei ferestre de mentenanță verificările continuă, dar nu se trimit alerte, iar indisponibilitatea nu scade din disponibilitate.</p>
<ul>
  <li><strong>Programată:</strong> un admin al organizației alege un început și un sfârșit pe pagina Mentenanță, de la 1 oră până la mai puțin de 24 de ore.</li>
  <li><strong>Recurentă:</strong> zilnic sau săptămânal, în zilele pe care le alegi, la o oră de început în ora României, de la 1 oră până la mai puțin de 24 de ore. Ora se stabilește după prima zi a regulii, așa că o regulă pusă iarna începe vara cu o oră mai târziu. O fereastră poate trece de miezul nopții.</li>
  <li><strong>Rapidă:</strong> un clic pornește mentenanța pentru 15, 30 sau 60 de minute, de exemplu chiar înainte de un deploy. În timpul unei mentenanțe, prelungește fereastra cu atât.</li>
</ul>
<p>Cât timp o fereastră e deschisă, pagina de status arată monitorul ca Mentenanță.</p>`,
      },
      {
        id: 'uptime',
        title: 'Cum se calculează disponibilitatea',
        html: `<h2 id="uptime-title">Cum se calculează disponibilitatea</h2>
<p>Disponibilitatea vine din incidente, nu din numărarea verificărilor, așa că un monitor verificat în fiecare minut și unul verificat o dată pe oră se măsoară la fel.</p>
<p class="formula">disponibilitate = timp disponibil / (timp total − timp de mentenanță)</p>
<p>Indisponibilitatea care cade într-o fereastră de mentenanță nu se socotește. Un incident care trece de miezul nopții sau de sfârșitul lunii se socotește în fiecare perioadă doar pentru partea din ea.</p>
<div class="card">
  <h3>Exemplu: noiembrie</h3>
  <p>Un incident durează de pe 31 octombrie, 23:00, până pe 1 noiembrie, 02:00 UTC, iar mentenanța e pe 1 noiembrie, de la 00:00 la 01:00. Noiembrie are 720 de ore. Mentenanța ia 1 oră, rămân 719. Din incident, doar 1 noiembrie, 00:00–02:00, e în noiembrie, iar prima lui oră e mentenanță, așa că 1 oră se socotește căzută.</p>
  <p class="formula">(719 − 1) / 719 = 99,86%</p>
</div>`,
      },
      {
        id: 'alerts',
        title: 'Alerte și escaladare',
        html: `<h2 id="alerts-title">Alerte și escaladare</h2>
<p>Când se deschide un incident, contactele principale primesc o alertă pe email sau pe Telegram și încă una când se rezolvă: nu câte o alertă pentru fiecare verificare picată.</p>
<p>Fiecare alertă spune ce monitor și ce URL au picat, codul HTTP sau eroarea, cauza, cât a trecut de la ultima verificare reușită și are un link pentru preluare.</p>
<h3>Escaladare</h3>
<p>Dacă nimeni nu preia alerta în 15 minute, e alertat și contactul secundar. Adminii organizației pot pune acest timp până la 1 oră. Preluarea se face din linkul din alertă sau din panou.</p>`,
      },
    ],
  },

  /* ---------- API docs (DS-p26-api-docs) ---------- */
  apiDocs: {
    title: 'API și badge de status',
    copy: 'Copiază',
    copied: 'Copiat',
    copiedNote: 'Copiat în clipboard.',
    copyFailed: 'Nu s-a putut copia. Selectează textul și copiază-l de mână.',
    /** The article: trusted HTML. The code samples and JSON stay as the API speaks (C-004). */
    body: `  <div class="doc-head">
    <h1 id="doc-title">API și badge de status</h1>
    <p>Listează și creează monitoarele organizației tale din scripturi și din CI, și arată starea în timp real într-un README.</p>
  </div>

  <nav class="toc" aria-label="Pe această pagină">
    <a href="#auth">Autentificare</a><a href="#monitors">Lista monitoarelor</a><a href="#create">Creează un monitor</a><a href="#errors">Erori</a><a href="#limits">Limita de cereri</a><a href="#badge">Badge de status</a>
  </nav>

  <section class="doc-section" id="auth" aria-labelledby="auth-title">
    <h2 id="auth-title">Autentificare</h2>
    <p>Fiecare cerere către <code>/api/v1</code> are nevoie de o cheie în antetul <code>Authorization</code>. O cheie aparține unei singure organizații și vede doar monitoarele acelei organizații.</p>
    <p class="code-label">Antetul cererii</p>
    <pre class="code" tabindex="0"><code>Authorization: Bearer &lt;public_id&gt;.&lt;secret&gt;</code></pre>
    <div class="card">
      <table class="levels">
        <caption class="visually-hidden">Ce poate face fiecare nivel de cheie</caption>
        <thead><tr><th scope="col">Nivel</th><th scope="col">Poate</th></tr></thead>
        <tbody>
          <tr><td><code>read</code></td><td>Să listeze monitoarele și să citească starea lor curentă.</td></tr>
          <tr><td><code>write</code></td><td>Tot ce poate <code>read</code>, plus să creeze monitoare.</td></tr>
        </tbody>
      </table>
    </div>
    <p>O cheie o creează cineva cu acces la server. Comanda o afișează o singură dată; păstreaz-o într-un loc sigur, de exemplu în secretele CI-ului. O cheie pierdută nu mai poate fi afișată: creează una nouă.</p>
    <p class="code-label">Creează o cheie (pe server)</p>
    <pre class="code" tabindex="0"><code>DATABASE_URL=… npm run apikey:create -- --org &lt;organization-slug&gt; --name "&lt;what it is for&gt;" --level &lt;read|write&gt;</code></pre>
    <ul class="plain">
      <li>Cheile merg în antet, niciodată în URL, ca să nu ajungă în logurile serverului.</li>
      <li>API-ul nu citește cookie-uri: autentificarea în paginile de admin nu îi dă acces unui script.</li>
    </ul>
  </section>

  <section class="doc-section" id="monitors" aria-labelledby="monitors-title">
    <h2 id="monitors-title">Lista monitoarelor</h2>
    <p class="endpoint"><span class="method">GET</span><code>/api/v1/monitors</code></p>
    <p>Toate monitoarele organizației cheii, după id, cu starea lor curentă.</p>
    <p class="code-label">Cerere</p>
    <pre class="code" tabindex="0"><code>curl https://&lt;your-status-host&gt;/api/v1/monitors \\
  -H "Authorization: Bearer &lt;public_id&gt;.&lt;secret&gt;"</code></pre>
    <p class="code-label">Răspuns · 200 OK</p>
    <pre class="code" tabindex="0"><code>{
  "monitors": [
    {
      "id": 12,
      "name": "Hug The Mug",
      "url": "https://hugthemug.ro/",
      "interval_minutes": 5,
      "status": "operational"
    }
  ]
}</code></pre>
    <div class="card">
      <table class="levels">
        <caption class="visually-hidden">Ce înseamnă fiecare valoare a câmpului status</caption>
        <thead><tr><th scope="col">status</th><th scope="col">Înseamnă</th></tr></thead>
        <tbody>
          <tr><td><code>operational</code></td><td>Ultima verificare a reușit.</td></tr>
          <tr><td><code>degraded</code></td><td>Ultima verificare a fost mai lentă decât pragul de latență al monitorului.</td></tr>
          <tr><td><code>outage</code></td><td>E un incident deschis: doi workeri au confirmat eroarea.</td></tr>
          <tr><td><code>maintenance</code></td><td>Rulează o fereastră de mentenanță; nu se deschide niciun incident.</td></tr>
          <tr><td><code>no_data</code></td><td>Monitorul nu a fost verificat încă.</td></tr>
        </tbody>
      </table>
    </div>
  </section>

  <section class="doc-section" id="create" aria-labelledby="create-title">
    <h2 id="create-title">Creează un monitor</h2>
    <p class="endpoint"><span class="method">POST</span><code>/api/v1/monitors</code></p>
    <p>Cere o cheie <code>write</code> și <code>Content-Type: application/json</code>. <code>name</code> și <code>url</code> sunt obligatorii; <code>interval_minutes</code> (1–60, implicit 5), <code>expected_status</code> (100–599, implicit 200), <code>timeout_ms</code> (1000–60000, implicit 30000), <code>keyword</code> și <code>latency_threshold_ms</code> sunt opționale. <code>null</code> înseamnă același lucru ca un câmp lipsă; celelalte câmpuri sunt ignorate.</p>
    <p class="code-label">Cerere</p>
    <pre class="code" tabindex="0"><code>curl https://&lt;your-status-host&gt;/api/v1/monitors \\
  -H "Authorization: Bearer &lt;public_id&gt;.&lt;secret&gt;" \\
  -H "Content-Type: application/json" \\
  -d '{"name": "Library catalogue", "url": "https://library.example/", "interval_minutes": 10}'</code></pre>
    <p class="code-label">Răspuns · 201 Created</p>
    <pre class="code" tabindex="0"><code>{
  "id": 42,
  "name": "Library catalogue",
  "url": "https://library.example/",
  "interval_minutes": 10,
  "status": "no_data"
}</code></pre>
    <p>Workerii preiau monitorul nou în cel mult un minut, iar pagina publică de status îl arată în cel mult 30 de secunde.</p>
  </section>

  <section class="doc-section" id="errors" aria-labelledby="errors-title">
    <h2 id="errors-title">Erori</h2>
    <p>Fiecare eroare e JSON, cu un cod <code>error</code> și un <code>message</code> pentru oameni, în engleză.</p>
    <div class="card">
      <table class="levels">
        <caption class="visually-hidden">Răspunsurile de eroare</caption>
        <thead><tr><th scope="col">Cod</th><th scope="col">Când</th></tr></thead>
        <tbody>
          <tr><td><code>400 invalid_request</code></td><td>Corpul nu e un obiect JSON sau câmpurile sunt greșite; ele sunt listate în <code>fields</code>.</td></tr>
          <tr><td><code>401 unauthorized</code></td><td>Cheia lipsește, e malformată, necunoscută, greșită sau revocată.</td></tr>
          <tr><td><code>403 forbidden</code></td><td>O cheie <code>read</code> a încercat să creeze un monitor.</td></tr>
          <tr><td><code>429 rate_limited</code></td><td>Cheia a făcut mai mult de 60 de cereri în ultimul minut.</td></tr>
          <tr><td><code>500 internal</code></td><td>Ceva a eșuat pe server. Încearcă din nou mai târziu.</td></tr>
        </tbody>
      </table>
    </div>
  </section>

  <section class="doc-section" id="limits" aria-labelledby="limits-title">
    <h2 id="limits-title">Limita de cereri</h2>
    <p>Fiecare cheie poate face 60 de cereri în orice 60 de secunde. Următoarea primește <code>429 Too Many Requests</code>; așteaptă secundele din <code>Retry-After</code> și încearcă din nou. Cererile refuzate nu se socotesc.</p>
    <p class="code-label">Răspuns · 429 Too Many Requests</p>
    <pre class="code" tabindex="0"><code>HTTP/1.1 429 Too Many Requests
Retry-After: 30
Content-Type: application/json

{
  "error": "rate_limited",
  "message": "This key made more than 60 requests in the last minute. Try again in 30 seconds."
}</code></pre>
  </section>

  <section class="doc-section" id="badge" aria-labelledby="badge-title">
    <h2 id="badge-title">Badge de status</h2>
    <p>O imagine SVG mică, cu starea curentă a unui monitor. E publică și nu cere cheie, așa că merge într-un README.</p>
    <p class="endpoint"><span class="method">GET</span><code>/badge/:monitor_id.svg</code></p>
    <div class="badge-demo card">
      <span class="shield" role="img" aria-label="Stare: funcțional"><span class="k">stare</span><span class="v"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M4.5 8.2l2.3 2.3 4.7-4.8" fill="none" stroke="var(--color-bg-surface)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>funcțional</span></span>
      <p class="meta">Previzualizare pentru monitorul 12. Badge-ul arată funcțional, lent, căzut, mentenanță sau fără date.</p>
    </div>
    <p class="code-label" id="snippet-label">Markdown pentru README</p>
    <div class="snippet">
      <pre class="code" tabindex="0" aria-labelledby="snippet-label"><code id="snippet">[![Status](https://&lt;your-status-host&gt;/badge/12.svg)](https://&lt;your-status-host&gt;/status)</code></pre>
      <button class="pill" type="button" id="copy-btn" aria-describedby="copied">Copiază</button>
    </div>
    <p class="copied" id="copied" role="status" aria-live="polite"></p>
  </section>
`,
  },

  /* ---------- Status badge (/badge/:monitor_id.svg) ---------- */
  badge: {
    key: 'stare',
    label: { ok: 'funcțional', degraded: 'lent', outage: 'căzut', maint: 'mentenanță', nodata: 'fără date' } as Record<StatusKey, string>,
    name: (label: string) => `Stare: ${label}`,
  },

  /* ---------- Login (DS-p26-login) ---------- */
  login: {
    title: 'Autentificare',
    intro: 'Pentru membrii și adminii organizațiilor. Vizitatorii pot citi pagina de status fără cont.',
    wrong: 'Email sau parolă greșite.',
    wrongHint: 'Verifică-le pe amândouă și încearcă din nou.',
    email: 'Email',
    password: 'Parolă',
    placeholder: 'nume@example.test',
    submit: 'Intră în cont',
    enterEmail: 'Scrie adresa de email.',
    badEmail: 'Scrie o adresă de email ca nume@example.test.',
    enterPassword: 'Scrie parola.',
    sendForm: 'Trimite formularul de autentificare.',
  },

  /* ---------- Refused requests (D-036) ---------- */
  errors: {
    notFound: 'Pagina nu există sau aparține altei organizații.',
    otherSite: 'Formularul a fost trimis de pe alt site, așa că a fost refuzat.',
    adminOnly: 'Doar un admin de organizație poate face asta. Cere-i unuia din organizația ta.',
    quickMinutes: 'Alege 15, 30 sau 60 de minute.',
    windowStarted: 'Fereastra a început deja, așa că rămâne în istoricul disponibilității.',
  },

  /* ---------- Admin pages ---------- */
  admin: {
    allOrganizations: 'Toate organizațiile',
    notLoaded: (what: string) => `${what} nu s-au putut încărca pentru că serverul nu a răspuns. ${IN_A_MOMENT}`,
    monitors: {
      title: 'Monitoare',
      roleNote: 'Adminii organizației pot adăuga, modifica și șterge monitoare; membrii pot porni mentenanța (D-018).',
      add: 'Adaugă monitor',
      comingSoon: '(în curând)',
      all: 'Toate monitoarele',
      error: `Monitoarele nu s-au putut încărca pentru că serverul nu a răspuns. ${IN_A_MOMENT}`,
      empty: 'Niciun monitor încă. Adaugă-l pe primul: e verificat implicit la fiecare 5 minute și apare pe pagina de status după prima verificare.',
      every: 'La fiecare',
      lastCheck: 'Ultima verificare:',
      noAnswer: 'fără răspuns',
      noChecks: 'Nicio verificare încă',
      edit: 'Modifică',
      maintenance: 'Mentenanță',
      forName: 'pentru',
      pauseFor: 'Oprește alertele pentru',
      minutes,
      delete: 'Șterge',
      started: (name: string, n: number) => `Mentenanță pornită pentru ${name}: alertele sunt oprite ${minutes(n)}.`,
      deleted: (name: string) => `Monitorul ${name} a fost șters.`,
      retired: 'Retras',
    },
    deleteMonitor: {
      title: 'Șterge monitorul',
      heading: 'Ștergi monitorul?',
      text: (name: string) => `Ștergi ${name}? Se șterg și verificările, incidentele și ferestrele lui de mentenanță. Acțiunea nu poate fi anulată.`,
      cancel: 'Renunță',
      confirm: 'Șterge monitorul',
    },
    incidents: {
      title: 'Incidente',
      roleNote: 'Membrii și adminii scriu actualizările pe care le arată pagina de status (D-014). Incidentele se deschid și se rezolvă singure (D-006).',
      error: `Incidentele nu s-au putut încărca pentru că serverul nu a răspuns. ${IN_A_MOMENT}`,
      open: 'Deschise',
      openOne: 'Deschis',
      noOpen: 'Niciun incident deschis. Când un monitor e confirmat căzut, incidentul lui apare aici, ca să le poți spune vizitatorilor ce se întâmplă.',
      toMonitors: 'Mergi la monitoare',
      started: 'Început la',
      downFor: 'căzut de',
      acknowledge: 'Preiau incidentul',
      ackHint: 'Le spune celorlalți că te ocupi și oprește escaladarea către contactele secundare.',
      acked: (who: string, at: string) => `Preluat ${who} la ${at}.`,
      byLink: 'prin linkul dintr-o alertă',
      byYou: 'de tine',
      by: (name: string | null) => `de ${name ?? 'un utilizator șters'}`,
      past: 'Rezolvate în ultimele 90 de zile',
      noPast: 'Niciun incident rezolvat în ultimele 90 de zile.',
      resolved: 'Rezolvat',
      lasted: 'A durat',
      updatesAndNew: 'Actualizări și o actualizare nouă',
      noUpdates: 'Nicio actualizare încă. Pagina de status spune „Nicio actualizare încă.” până publici una.',
      posted: 'Actualizare publicată. Apare pe pagina de status în cel mult 30 de secunde.',
      notSaved: 'Actualizarea nu a fost salvată.',
      notSavedHint: `${SERVER_DOWN} Textul tău a rămas aici: încearcă din nou peste câteva momente.`,
      stage: 'Etapă',
      update: 'Actualizare',
      hint: (max: number) => `Până la ${count(max, 'caracter', 'caractere')}. Apare pe pagina publică de status.`,
      post: 'Publică actualizarea',
      chooseStage: 'Alege o etapă.',
      writeFirst: 'Scrie actualizarea înainte să o publici.',
      tooLong: (max: number) => `Scurtează actualizarea la cel mult ${count(max, 'caracter', 'caractere')}.`,
    },
    maintenance: {
      title: 'Mentenanță',
      roleNoteAdmin: 'Adminii organizației pot programa, șterge și opri mentenanța; membrii o pot vedea.',
      roleNoteMember: 'Doar un admin de organizație poate programa sau elimina mentenanța. Cere-i unuia din organizația ta.',
      schedule: 'Programează mentenanță',
      scheduleMeta: 'Alertele se opresc, iar timpul nu intră în disponibilitate',
      oneOff: 'Fereastră unică',
      oneOffIntro: 'O singură fereastră, pentru o migrare planificată sau un deploy.',
      notSaved: `Mentenanța nu a fost salvată pentru că serverul nu a răspuns. ${IN_A_MOMENT}`,
      notSavedHint: 'Ce ai scris a rămas aici.',
      monitor: 'Monitor',
      chooseMonitor: 'Alege un monitor',
      startDate: 'Data de început',
      startTime: 'Ora de început',
      endDate: 'Data de sfârșit',
      endTime: 'Ora de sfârșit',
      oneOffHint: 'Ora României. De la 1 oră până la mai puțin de 24 de ore.',
      scheduleWindow: 'Programează fereastra',
      recurring: 'Fereastră recurentă',
      recurringIntro: 'Se repetă zilnic sau în zilele alese, pentru backup-uri sau joburi de noapte.',
      repeats: 'Se repetă',
      daily: 'Zilnic',
      weekly: 'Săptămânal',
      onDays: 'În zilele (doar săptămânal)',
      /** Monday first, as people read a week. */
      weekdays: { day_mon: 'Lun', day_tue: 'Mar', day_wed: 'Mie', day_thu: 'Joi', day_fri: 'Vin', day_sat: 'Sâm', day_sun: 'Dum' } as Record<string, string>,
      duration: 'Durată',
      durationHours: 'Durată, ore',
      durationMinutes: 'Durată, minute',
      hours: 'h',
      min: 'min',
      firstDay: 'Prima zi',
      recurringHint: 'Ora României, după prima zi: o regulă pusă iarna începe vara cu o oră mai târziu. De la 1 oră până la mai puțin de 24 de ore.',
      addRecurring: 'Adaugă fereastra recurentă',
      list: 'Mentenanță programată',
      listMeta: 'Ferestre viitoare și în desfășurare, și reguli recurente',
      error: 'Mentenanța nu s-a putut încărca.',
      errorHint: `${SERVER_DOWN} Reîncarcă pagina peste câteva momente.`,
      empty: 'Nicio mentenanță programată. Ferestrele pe care le adaugi apar aici; în timpul uneia, alertele se opresc, iar timpul nu intră în disponibilitate.',
      badgeRecurring: 'Recurentă',
      badgeProgress: 'În desfășurare',
      badgeOnce: 'Unică',
      noMoreWindows: 'Nicio fereastră în continuare',
      everyDay: (times: string) => `Zilnic, ${times}`,
      everyWeek: (days: string[], times: string) => `Săptămânal, ${listOf(days)}, ${times}`,
      ruleMeta: (daily: boolean, span: string, since: string) => `${daily ? 'Zilnic' : 'Săptămânal'} · ${span} · din ${since}`,
      endRule: 'Oprește regula',
      nowUntil: (until: string) => `Acum, până la ${until}`,
      quick: 'Mentenanță rapidă',
      onceMeta: (span: string) => `Unică · ${span}`,
      delete: 'Șterge',
      scheduled: (monitor: string, when: string) => `Mentenanță programată pentru ${monitor}: ${when}.`,
      added: (monitor: string, rule: string) => `Mentenanță recurentă adăugată pentru ${monitor}: ${rule.charAt(0).toLowerCase()}${rule.slice(1)}.`,
      deleted: 'Fereastra de mentenanță a fost ștearsă.',
      ended: 'Mentenanța recurentă a fost oprită. Ferestrele trecute rămân în istoricul disponibilității.',
      /* Validation (D-051) */
      pickMonitor: 'Alege monitorul pentru care e mentenanța.',
      skipped: 'Ora aceasta nu există în România: în acea noapte ceasul trece de la 03:00 la 04:00. Alege altă oră.',
      enterStart: 'Scrie data și ora de început.',
      enterEnd: 'Scrie data și ora de sfârșit.',
      endAfterStart: 'Sfârșitul trebuie să fie după început. Alege o oră de sfârșit mai târzie.',
      lengthEnd: 'O fereastră durează cel puțin 1 oră și mai puțin de 24 de ore. Schimbă ora de sfârșit.',
      chooseFrequency: 'Alege cât de des se repetă.',
      chooseWeekday: 'Alege cel puțin o zi a săptămânii.',
      length: 'O fereastră durează cel puțin 1 oră și mai puțin de 24 de ore.',
      enterStartTime: 'Scrie ora de început.',
      enterFirstDay: 'Scrie prima zi.',
      skippedFirstDay: 'Ora aceasta nu există în România în prima zi: în acea noapte ceasul trece de la 03:00 la 04:00. Alege altă oră sau altă zi.',
    },
    reports: {
      title: 'Rapoarte lunare',
      intro: 'Pe 1 ale fiecărei luni, fiecare admin al organizației primește pe email raportul de disponibilitate al lunii trecute, ca PDF. Aici poți descărca orice lună încheiată. Lunile sunt în UTC.',
      error: 'Rapoartele nu s-au putut încărca.',
      errorHint: 'Serverul nu a putut ajunge la baza de date. Reîncarcă pagina peste câteva momente.',
      months: 'Luni',
      download: 'Descarcă PDF',
      forName: 'pentru',
      none: (first: string) => `Nicio lună nu s-a încheiat de când a fost adăugată organizația. Primul raport vine pe email pe ${first}.`,
      older: (n: number) => `Luni mai vechi (${n})`,
      emailed: (to: number, day: string, time: string) => `Trimis pe email către ${count(to, 'admin al organizației', 'admini ai organizației')}, pe ${day}, ${time}.`,
      failed: 'Netrimis încă: serverul de email nu l-a acceptat. Se reîncearcă în fiecare oră.',
      waiting: 'Netrimis încă. Se reîncearcă în fiecare oră.',
      onDemand: 'Se generează când îl descarci. Lunile dinainte de rapoarte nu au fost trimise pe email.',
    },
  },

  /* ---------- Acknowledgment page (DS-p26-ack) ---------- */
  ack: {
    title: 'Preia incidentul',
    invalidTitle: 'Linkul nu funcționează',
    invalidText: 'Poate a fost tăiat de aplicația de email sau incidentul a fost șters. Membrii autentificați pot prelua incidentele din panoul de administrare.',
    invalidBefore: 'Copiază tot linkul din alertă sau deschide',
    invalidLink: 'Incidente',
    invalidAfter: 'după ce intri în cont.',
    intro: 'Ai primit linkul într-o alertă. Preluarea le spune celorlalți că cineva se ocupă.',
    downFrom: 'căzut de la',
    downTo: 'până la',
    resolved: 'Incidentul e rezolvat: monitorul funcționează din nou. Nu e nimic de preluat.',
    downSince: 'căzut de la',
    open: 'Preluarea oprește escaladarea către contactele secundare. Incidentul rămâne deschis până când monitorul funcționează din nou.',
    button: 'Preiau incidentul',
    done: (at: string) => `Preluat la ${at}.`,
    doneHint: 'Contactele secundare nu vor fi alertate. Toți cei alertați primesc un mesaj când se rezolvă.',
    already: (at: string, by: string) => `Deja preluat la ${at} ${by}.`,
    alreadyHint: 'Nu mai e nimic de făcut aici. Toți cei alertați primesc un mesaj când se rezolvă.',
    by: (name: string) => `de ${name}`,
    byLink: 'prin linkul dintr-o alertă',
  },

  /* ---------- Alerts, Telegram and email (D-013, D-044) ---------- */
  alerts: {
    resolvedSubject: (monitor: string) => `[REZOLVAT] ${monitor} funcționează din nou`,
    resolvedFirst: (monitor: string, span: string) => `${monitor} funcționează din nou după ${span}.`,
    downFromTo: (from: string, to: string, cause: string) => `Nefuncțional de la ${from} până la ${to} (${cause}).`,
    openedSubject: (monitor: string, cause: string) => `[CĂZUT] ${monitor}: ${cause}`,
    escalatedSubject: (monitor: string, cause: string) => `[ESCALADAT] ${monitor}: ${cause}`,
    openedFirst: (monitor: string, cause: string) => `${monitor} nu funcționează: ${cause}.`,
    escalatedFirst: (monitor: string, span: string, cause: string) => `${monitor} nu funcționează de ${span} și nimeni nu a preluat incidentul: ${cause}.`,
    lastSuccess: (span: string, at: string) => `acum ${span} (${at})`,
    noneYet: 'niciuna încă',
    url: 'URL',
    error: 'Eroare',
    noHttp: 'fără răspuns HTTP',
    downSince: 'Nefuncțional din',
    lastSuccessLabel: 'Ultima verificare reușită',
    acknowledge: 'Preluare',
    inPanel: 'din panoul de administrare, Incidente',
    organization: 'Organizație',
  },

  /* ---------- TLS expiry warnings (D-050) ---------- */
  tls: {
    sentence: (monitor: string, n: number) => `Certificatul pentru ${monitor} expiră în ${days(n)}`,
    expires: 'Expiră',
  },

  /* ---------- Monthly report PDF and its email (D-041) ---------- */
  report: {
    title: 'Raport de disponibilitate',
    docTitle: (org: string, month: string) => `Raport de disponibilitate — ${org}, ${month}`,
    period: (month: string, from: string, to: string, generated: string) => `${month}: ${from} – ${to}. Generat la ${generated}.`,
    perMonitor: 'Disponibilitate pe monitor',
    noMonitors: 'Organizația nu are monitoare.',
    headings: ['Monitor', 'Disponibilitate', 'Incidente', 'Indisponibil', 'Latență medie'],
    topCauses: 'Principalele cauze ale incidentelor',
    noIncidents: 'Niciun incident luna aceasta.',
    cause: (i: number, cause: string, downtime: string, incidents: number) => `${i}. ${cause}: ${downtime} de indisponibilitate, ${count(incidents, 'incident', 'incidente')}`,
    slowest: 'Cel mai lent monitor',
    slowestLine: (name: string, latency: string) => `${name}: latență medie ${latency} pe verificările lunii.`,
    noResponse: 'Nicio verificare nu a primit răspuns luna aceasta.',
    footnote: 'Disponibilitatea socotește incidentele confirmate și lasă deoparte ferestrele de mentenanță. Indisponibilitatea e în afara mentenanței. Latența medie e pe verificările programate care au primit răspuns. Luna e în UTC; orele sunt în ora României (EET/EEST).',
    emailSubject: (org: string, month: string) => `Raport de disponibilitate pentru ${org}, ${month}`,
    emailText: (org: string, month: string) => `Raportul de disponibilitate pentru ${org}, ${month} (UTC), e atașat.\n\n`
      + 'Îl primești pentru că ești admin al organizației. Adminii îl pot descărca și din panou.\n',
  },
};

export type Text = typeof text;
