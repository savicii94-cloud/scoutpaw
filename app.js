/* =========================================================
   ScoutPaw -- community map of water & food stations for
   street animals. Single-file app: Leaflet + OpenStreetMap
   (raster tiles, no API key, no Web Workers) + Nominatim
   (geocoding) + Claude artifact storage (shared, persistent).
   ========================================================= */
(function () {
  'use strict';

  /* ---------------- FATAL ERROR HANDLING ----------------
     Defined first and kept independent of everything else so
     it still works even if the map library itself fails to load. */
  function escapeHtmlSafe(str) {
    return String(str || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var fatalShown = false;
  function fatalError(msg) {
    var loading = document.getElementById('loading');
    if (!loading) return;
    fatalShown = true;
    loading.classList.remove('hidden');
    loading.innerHTML =
      '<div class="paw">\u26A0\uFE0F</div>' +
      '<p style="max-width:280px;text-align:center;padding:0 20px;line-height:1.5;font-family:var(--font-body);font-size:14px;color:var(--ink-soft);">' + escapeHtmlSafe(msg) + '</p>' +
      '<button id="fatalRetry" style="margin-top:4px;background:var(--brand);color:var(--brand-ink);border:none;border-radius:999px;padding:10px 18px;font-family:var(--font-display);font-weight:600;font-size:14px;cursor:pointer;">Reload</button>';
    var btn = document.getElementById('fatalRetry');
    if (btn) btn.addEventListener('click', function () { location.reload(); });
  }
  window.addEventListener('error', function (e) {
    if (fatalShown) return;
    var detail = (e && e.message) ? e.message : 'Unknown error';
    if (e && e.filename) detail += ' (' + String(e.filename).split('/').pop() + ':' + e.lineno + ')';
    fatalError('ScoutPaw hit a problem: ' + detail);
  });
  window.addEventListener('unhandledrejection', function (e) {
    if (fatalShown) return;
    var reason = (e && e.reason) ? (e.reason.message || String(e.reason)) : 'Unknown error';
    fatalError('ScoutPaw hit a problem: ' + reason);
  });

  /* ---------------- PWA SERVICE WORKER ----------------
     Registered outside main() so the offline app shell still installs
     even if Leaflet itself fails to load. */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* offline shell is a nice-to-have */ });
    });
  }

  /* ---------------- APP (only runs once Leaflet is confirmed loaded) ---------------- */
  function main() {

  /* ---------------- CONSTANTS ---------------- */

  /* ============================================================
     SUPABASE SETUP -- fill these in with your own project's values.
     Leave them exactly as-is to keep running on local/preview storage
     (works fine for one person testing, but data won't be shared).
     See the setup guide for exactly where to find these two values.
     ============================================================ */
  var SUPABASE_URL = 'https://cmjfopeuwrzgsffbmenj.supabase.co';
  var SUPABASE_ANON_KEY = 'sb_publishable_JICI2m2P6nc1A1Hs-HDiZA_7JUDsqtW';
  var supabaseReady = SUPABASE_URL.indexOf('YOUR_SUPABASE') === -1 && SUPABASE_ANON_KEY.indexOf('YOUR_SUPABASE') === -1;

  var STATIONS_KEY = 'scoutpaw:stations:v1';
  var PREFS_KEY = 'scoutpaw:prefs:v1';
  var DAY_MS = 86400000;
  var DEFAULT_CENTER_LATLNG = [44.05, 20.9]; // Serbia -- Leaflet uses [lat, lng]
  var DEFAULT_ZOOM = 7.2;

  var ICON = {
    water: '\uD83D\uDCA7', food: '\uD83E\uDD63', both: '\uD83E\uDD63\uD83D\uDCA7',
    cats: '\uD83D\uDC31', dogs: '\uD83D\uDC15', birds: '\uD83D\uDC26', other: '\uD83D\uDC3E'
  };
  var REASON_KEYS = ['empty', 'broken', 'removed', 'unsafe', 'other'];
  var NEED_DEFS = [
    { k: 'bowl', icon: '\uD83C\uDF7D\uFE0F', labelKey: 'needBowl' },
    { k: 'shelter', icon: '\uD83C\uDFE0', labelKey: 'needShelter' },
    { k: 'blanket', icon: '\uD83E\uDDF6', labelKey: 'needBlanket' },
    { k: 'volunteer', icon: '\uD83D\uDE4B', labelKey: 'needVolunteer' }
  ];

  /* ---------------- I18N ---------------- */
  var I18N = {
    en: {
      appTagline: 'Water & food stations for street animals',
      onboardTitle: 'Welcome to ScoutPaw',
      onboardDesc: 'Find and help maintain water and food stations for street animals, together with your community.',
      onboardFeat1: 'Find stations near you',
      onboardFeat2: 'Keep them stocked',
      onboardFeat3: 'Built by neighbors',
      onboardCta: 'Get started',
      searchPlaceholder: 'Search an address or place',
      locateMe: 'My location',
      soundToggle: 'Toggle sound',
      addStation: 'Add station',
      locating: 'Finding address\u2026',
      tapMapHint: 'Tip: tap anywhere on the map to drop a pin',
      formTitleAdd: 'New station',
      formTitleEdit: 'Edit station',
      fieldName: 'Name (optional)',
      fieldNamePh: 'e.g. Under the oak tree',
      fieldDescription: 'Description',
      fieldDescriptionPh: 'e.g. Usually cats, bowl behind the bin',
      fieldType: "What's here",
      typeWater: 'Water', typeFood: 'Food', typeBoth: 'Both',
      fieldAnimals: 'For which animals',
      animalCats: 'Cats', animalDogs: 'Dogs', animalBirds: 'Birds', animalOther: 'Other',
      fieldPhotos: 'Photos (optional, up to 2)',
      fieldNickname: 'Your nickname (optional)',
      nicknamePh: 'e.g. Ana \u2014 or leave blank',
      location: 'Location',
      submit: 'Save station',
      saveChanges: 'Save changes',
      close: 'Close', edit: 'Edit',
      addedFood: 'Added food', addedWater: 'Added water',
      stillHere: 'Still here', reportMissing: 'Report missing',
      foodHealth: 'Food', waterHealth: 'Water',
      lastRefill: 'Last refill', never: 'never', today: 'today, fully stocked',
      daysAgo: '{n}d ago',
      addedBy: 'Added by', aNeighbor: 'a neighbor',
      filtersLabel: 'Filters',
      filterNeedsRefill: 'Needs refill', filterNearMe: 'Near me', filterFlagged: 'Show flagged',
      statsStations: 'stations', statsHealthy: 'healthy',
      statsRefillsWeek: 'refills this week', statsVolunteers: 'volunteers',
      emptyTitle: 'No stations have been added in this area yet',
      emptyBody: 'Be the first to help local animals.',
      flaggedNotice: 'Several neighbors reported this station may no longer exist. Tap "Still here" if you can confirm it.',
      toastStationAdded: 'Station added. Thank you! \uD83D\uDC3E',
      toastRefill: 'Marked as refilled',
      toastStill: 'Thanks for checking!',
      toastReported: 'Reported \u2014 thanks for keeping the map accurate.',
      toastSaved: 'Changes saved',
      errorSaving: "Couldn't save. Check your connection and try again.",
      errorLoading: "Couldn't load stations.",
      retry: 'Retry',
      geoDenied: 'Location access was denied.',
      searchNoResults: 'No results',
      loading: 'Loading ScoutPaw\u2026',
      loadingSlow: 'This is taking longer than usual\u2026',
      selectTypeError: 'Choose water, food, or both',
      communityStats: 'Community stats',
      statsHealthyPct: 'of stations are healthy',
      statsTotalLine: '{n} stations on the map',
      statsRefillLine: '{n} refills logged this week',
      statsVolunteerLine: '{n} people have pitched in',
      simplifiedNote: 'Numbers reflect this shared map\u2019s current data.',
      loadingShort: 'Loading\u2026',
      fieldNeeds: 'What would help (optional)',
      needBowl: 'Bowl', needShelter: 'Shelter', needBlanket: 'Bedding', needVolunteer: 'Regular helper',
      photoAdd: 'Add photo', photoTooBig: 'Photo is too large (max 5MB)',
      photoUploadError: 'Could not upload one of the photos',
      photoHint: 'Photos are resized automatically before upload.',
      filterHasNeeds: 'Could use help', filterMine: 'My stations', filterReports: 'Animal reports',
      adoptStation: 'Adopt this station', unadoptStation: 'Stop adopting',
      adoptedBy: 'Adopted by {name}', adoptedByYou: 'You adopted this station',
      toastAdopted: 'You adopted this station \ud83e\udd1d', toastUnadopted: 'Adoption removed',
      toastAdoptReminder: '{n} of your adopted stations need attention: {names}',
      activityTitle: 'Activity', activityEmpty: 'No activity yet',
      eventCreated: '{actor} added this station',
      eventFoodRefill: '{actor} added food',
      eventWaterRefill: '{actor} added water',
      eventConfirmed: '{actor} confirmed it\u2019s still here',
      eventReportedMissing: '{actor} reported it missing',
      eventAdopted: '{actor} adopted this station',
      eventUnadopted: '{actor} stopped adopting',
      urgentTitle: 'Needs help most', urgentEmpty: 'Nothing urgent right now \ud83c\udf89',
      reportAnimal: 'Report injured/sick animal',
      reportFieldDesc: 'What did you see?',
      reportDescPh: 'e.g. Limping cat near the market, looked hurt',
      reportFieldContact: 'Your contact (optional)',
      reportContactPh: 'Phone or nickname, in case someone needs details',
      reportSubmit: 'Submit report',
      toastReportSubmitted: 'Report submitted \u2014 thank you for looking out \ud83d\udc3e',
      reportRescueNote: 'If this is urgent, please also contact your local shelter or animal control directly.',
      markResolved: 'Mark resolved', toastReportResolved: 'Marked as resolved',
      reportNoDesc: 'No description provided',
      exportData: 'Export data (CSV)', exportedToast: 'CSV downloaded',
      weatherFreezing: 'Freezing tonight \u2014 water may ice over. Check nearby stations if you can. \ud83e\udd76',
      weatherHeat: 'Heatwave today \u2014 stations may run dry faster. \ud83e\udd75',
      settingsTitle: 'Settings',
      settingsNicknameHint: 'Shown next to anything you add or update. Change it anytime.',
      settingsTheme: 'Appearance', settingsThemeLight: 'Light', settingsThemeDark: 'Dark',
      settingsColorblind: 'Color blind mode', settingsColorblindHint: 'Uses a blue/orange palette for station health instead of red/green.',
      settingsOff: 'Off', settingsOn: 'On',
      settingsSound: 'Sound', settingsLanguage: 'Language',
      toastNicknameSaved: 'Nickname saved',
      justNow: 'just now', minsAgo: '{n}m ago', hoursAgo: '{n}h ago',
      tipWater: 'Show only water stations',
      tipFood: 'Show only food stations',
      tipCats: 'Show stations for cats',
      tipDogs: 'Show stations for dogs',
      tipBirds: 'Show stations for birds',
      tipNeedsRefill: 'Stations below 65% health',
      tipHasNeeds: 'Stations with an unmet supply need',
      tipNearMe: 'Stations within 5km of you',
      tipMine: 'Stations you’ve added or helped maintain',
      tipShowFlagged: 'Include stations reported as possibly missing',
      tipShowReports: 'Show injured/sick animal sightings',
      tipSound: 'Turn confirmation sounds on or off',
      tipLang: 'Switch between English and Serbian',
      tipSettings: 'Nickname, appearance, and more',
      tipLocate: 'Center the map on your location',
      tipUrgent: 'See which stations need help most',
      tipAdd: 'Drop a pin to add a new station',
      statusFresh: 'Fresh', statusGood: 'Good', statusAttention: 'Needs attention',
      statusNeedsRefill: 'Needs refill', statusEmpty: 'Empty',
      credibilityConfirmations: 'Confirmed by {n} neighbors',
      credibilityConfirmationsZero: 'Not yet confirmed by anyone',
      reliabilityVerified: 'Verified', reliabilityUnverified: 'Unverified', reliabilityFlagged: 'Flagged',
      reportReasonPrompt: 'What’s wrong?',
      reasonEmpty: 'Empty', reasonBroken: 'Broken', reasonRemoved: 'Removed', reasonUnsafe: 'Unsafe', reasonOther: 'Other',
      reportReasonCancel: 'Cancel',
      photoViewAria: 'View photo larger',
      navGoogleMaps: 'Google Maps', navAppleMaps: 'Apple Maps', navDirections: 'Directions',
      filterTypeBoth: 'Both', tipTypeBoth: 'Only stations with both water and food',
      filterRecentlyAdded: 'Recently added', tipRecentlyAdded: 'Stations added in the last 7 days',
      clearFilters: 'Clear filters', tipClearFilters: 'Reset all filters',
      legendTitle: 'What the colors mean',
      legendHealthy: 'Fresh — recently refilled',
      legendAttention: 'Needs attention soon',
      legendRefill: 'Needs a refill',
      legendFlagged: 'Reported as possibly missing',
      legendVerify: 'Tap "Still here" to confirm a station, or refill it to keep it healthy — anyone can help, no account needed.',
      aboutScoutPaw: 'About ScoutPaw',
      impactTitle: 'Our impact',
      impactStations: 'Stations', impactMembers: 'Community members',
      impactRefills: 'Refills completed', impactCountries: 'Countries supported'
    },
    sr: {
      appTagline: 'Stanice sa vodom i hranom za \u017eivotinje',
      onboardTitle: 'Dobrodo\u0161li u ScoutPaw',
      onboardDesc: 'Prona\u0111i i pomozi u odr\u017eavanju stanica sa vodom i hranom za \u017eivotinje, zajedno sa svojom zajednicom.',
      onboardFeat1: 'Prona\u0111i stanice u blizini',
      onboardFeat2: 'Odr\u017eavaj ih punim',
      onboardFeat3: 'Grade je kom\u0161ije',
      onboardCta: 'Po\u010dni',
      searchPlaceholder: 'Pretra\u017ei adresu ili mesto',
      locateMe: 'Moja lokacija',
      soundToggle: 'Uklju\u010di/isklju\u010di zvuk',
      addStation: 'Dodaj stanicu',
      locating: 'Pronala\u017eenje adrese\u2026',
      tapMapHint: 'Savet: dodirni bilo gde na mapi da postavi\u0161 pin',
      formTitleAdd: 'Nova stanica',
      formTitleEdit: 'Izmeni stanicu',
      fieldName: 'Naziv (opciono)',
      fieldNamePh: 'npr. Ispod hrasta',
      fieldDescription: 'Opis',
      fieldDescriptionPh: 'npr. Obi\u010dno ma\u010dke, posuda iza kontejnera',
      fieldType: '\u0160ta se tu nalazi',
      typeWater: 'Voda', typeFood: 'Hrana', typeBoth: 'Oboje',
      fieldAnimals: 'Za koje \u017eivotinje',
      animalCats: 'Ma\u010dke', animalDogs: 'Psi', animalBirds: 'Ptice', animalOther: 'Ostalo',
      fieldPhotos: 'Fotografije (opciono, do 2)',
      fieldNickname: 'Tvoj nadimak (opciono)',
      nicknamePh: 'npr. Ana \u2014 ili ostavi prazno',
      location: 'Lokacija',
      submit: 'Sa\u010duvaj stanicu',
      saveChanges: 'Sa\u010duvaj izmene',
      close: 'Zatvori', edit: 'Izmeni',
      addedFood: 'Dodata hrana', addedWater: 'Dodata voda',
      stillHere: 'Jo\u0161 uvek postoji', reportMissing: 'Prijavi da ne postoji',
      foodHealth: 'Hrana', waterHealth: 'Voda',
      lastRefill: 'Poslednje punjenje', never: 'nikad', today: 'danas, puno',
      daysAgo: 'pre {n}d',
      addedBy: 'Dodao/la', aNeighbor: 'kom\u0161ija/kom\u0161inica',
      filtersLabel: 'Filteri',
      filterNeedsRefill: 'Treba napuniti', filterNearMe: 'U blizini', filterFlagged: 'Prika\u017ei prijavljene',
      statsStations: 'stanica', statsHealthy: 'zdravih',
      statsRefillsWeek: 'punjenja ove nedelje', statsVolunteers: 'volontera',
      emptyTitle: 'U ovoj oblasti jo\u0161 nema stanica',
      emptyBody: 'Budi prvi/a koji/a pomo\u017ee lokalnim \u017eivotinjama.',
      flaggedNotice: 'Vi\u0161e kom\u0161ija je prijavilo da ova stanica mo\u017eda vi\u0161e ne postoji. Ako je i dalje tu, potvrdi dugmetom "Jo\u0161 uvek postoji".',
      toastStationAdded: 'Stanica je dodata. Hvala! \uD83D\uDC3E',
      toastRefill: 'Ozna\u010deno kao dopunjeno',
      toastStill: 'Hvala na proveri!',
      toastReported: 'Prijavljeno \u2014 hvala \u0161to \u010duva\u0161 ta\u010dnost mape.',
      toastSaved: 'Izmene su sa\u010duvane',
      errorSaving: '\u010cuvanje nije uspelo. Proveri konekciju i poku\u0161aj ponovo.',
      errorLoading: 'U\u010ditavanje stanica nije uspelo.',
      retry: 'Poku\u0161aj ponovo',
      geoDenied: 'Pristup lokaciji je odbijen.',
      searchNoResults: 'Nema rezultata',
      loading: 'U\u010ditavanje ScoutPaw-a\u2026',
      loadingSlow: 'Ovo traje du\u017ee nego obi\u010dno\u2026',
      selectTypeError: 'Izaberi vodu, hranu ili oboje',
      communityStats: 'Statistika zajednice',
      statsHealthyPct: 'stanica je zdravo',
      statsTotalLine: '{n} stanica na mapi',
      statsRefillLine: '{n} punjenja zabele\u017eeno ove nedelje',
      statsVolunteerLine: '{n} ljudi je pomoglo',
      simplifiedNote: 'Brojevi odra\u017eavaju trenutne podatke ove zajedni\u010dke mape.',
      loadingShort: 'U\u010ditavanje\u2026',
      fieldNeeds: '\u0160ta bi pomoglo (opciono)',
      needBowl: 'Posuda', needShelter: 'Zaklon', needBlanket: 'Prostirka', needVolunteer: 'Redovni volonter',
      photoAdd: 'Dodaj fotografiju', photoTooBig: 'Fotografija je prevelika (maks 5MB)',
      photoUploadError: 'Nije uspelo otpremanje jedne fotografije',
      photoHint: 'Fotografije se automatski smanjuju pre otpremanja.',
      filterHasNeeds: 'Treba pomo\u0107', filterMine: 'Moje stanice', filterReports: 'Prijave \u017eivotinja',
      adoptStation: 'Usvoji ovu stanicu', unadoptStation: 'Prestani da usvaja\u0161',
      adoptedBy: 'Usvojio/la {name}', adoptedByYou: 'Ti si usvojio/la ovu stanicu',
      toastAdopted: 'Usvojio/la si ovu stanicu \ud83e\udd1d', toastUnadopted: 'Usvajanje uklonjeno',
      toastAdoptReminder: '{n} tvojih usvojenih stanica treba pa\u017enju: {names}',
      activityTitle: 'Aktivnost', activityEmpty: 'Jo\u0161 nema aktivnosti',
      eventCreated: '{actor} je dodao/la ovu stanicu',
      eventFoodRefill: '{actor} je dodao/la hranu',
      eventWaterRefill: '{actor} je dodao/la vodu',
      eventConfirmed: '{actor} je potvrdio/la da je jo\u0161 tu',
      eventReportedMissing: '{actor} je prijavio/la da ne postoji',
      eventAdopted: '{actor} je usvojio/la ovu stanicu',
      eventUnadopted: '{actor} je prestao/la da usvaja',
      urgentTitle: 'Kojima najvi\u0161e treba pomo\u0107', urgentEmpty: 'Trenutno nema hitnih slu\u010dajeva \ud83c\udf89',
      reportAnimal: 'Prijavi povre\u0111enu/bolesnu \u017eivotinju',
      reportFieldDesc: '\u0160ta si video/la?',
      reportDescPh: 'npr. Ma\u010dka \u0161epa kod pijace, izgleda povre\u0111eno',
      reportFieldContact: 'Tvoj kontakt (opciono)',
      reportContactPh: 'Telefon ili nadimak, za svaki slu\u010daj',
      reportSubmit: 'Po\u0161alji prijavu',
      toastReportSubmitted: 'Prijava poslata \u2014 hvala \u0161to pazi\u0161 \ud83d\udc3e',
      reportRescueNote: 'Ako je hitno, kontaktiraj i lokalno skloni\u0161te ili slu\u017ebu za \u017eivotinje.',
      markResolved: 'Ozna\u010di kao re\u0161eno', toastReportResolved: 'Ozna\u010deno kao re\u0161eno',
      reportNoDesc: 'Nema opisa',
      exportData: 'Izvezi podatke (CSV)', exportedToast: 'CSV preuzet',
      weatherFreezing: 'Ve\u010deras mraz \u2014 voda mo\u017ee da se zaledi. Proveri obli\u017enje stanice ako mo\u017ee\u0161. \ud83e\udd76',
      weatherHeat: 'Danas vru\u0107ina \u2014 stanice se br\u017ee prazne. \ud83e\udd75',
      settingsTitle: 'Pode\u0161avanja',
      settingsNicknameHint: 'Prikazuje se pored svega \u0161to doda\u0161 ili izmeni\u0161. Promeni ga kad god \u017eeli\u0161.',
      settingsTheme: 'Izgled', settingsThemeLight: 'Svetli', settingsThemeDark: 'Tamni',
      settingsColorblind: 'Re\u017eim za daltoniste', settingsColorblindHint: 'Koristi plavo/narand\u017eastu paletu za zdravlje stanice umesto crveno/zelene.',
      settingsOff: 'Isklju\u010deno', settingsOn: 'Uklju\u010deno',
      settingsSound: 'Zvuk', settingsLanguage: 'Jezik',
      toastNicknameSaved: 'Nadimak sa\u010duvan',
      justNow: 'upravo sad', minsAgo: 'pre {n}min', hoursAgo: 'pre {n}\u010d',
      tipWater: 'Prika\u017ei samo stanice sa vodom',
      tipFood: 'Prika\u017ei samo stanice sa hranom',
      tipCats: 'Prika\u017ei stanice za ma\u010dke',
      tipDogs: 'Prika\u017ei stanice za pse',
      tipBirds: 'Prika\u017ei stanice za ptice',
      tipNeedsRefill: 'Stanice ispod 65% zdravlja',
      tipHasNeeds: 'Stanice kojima ne\u0161to nedostaje',
      tipNearMe: 'Stanice u krugu od 5km od tebe',
      tipMine: 'Stanice koje si dodao/la ili odr\u017eava\u0161',
      tipShowFlagged: 'Uklju\u010di stanice prijavljene kao mog\u0107e nepostoje\u0107e',
      tipShowReports: 'Prika\u017ei prijave povre\u0111enih/bolesnih \u017eivotinja',
      tipSound: 'Uklju\u010di ili isklju\u010di zvukove potvrde',
      tipLang: 'Prebaci izme\u0111u engleskog i srpskog',
      tipSettings: 'Nadimak, izgled, i jo\u0161 toga',
      tipLocate: 'Centriraj mapu na tvoju lokaciju',
      tipUrgent: 'Vidi kojima stanicama najvi\u0161e treba pomo\u0107',
      tipAdd: 'Postavi pin da doda\u0161 novu stanicu',
      statusFresh: 'Sve\u017ee', statusGood: 'Dobro', statusAttention: 'Treba pa\u017enju',
      statusNeedsRefill: 'Treba dopuniti', statusEmpty: 'Prazno',
      credibilityConfirmations: 'Potvrdilo {n} kom\u0161ija',
      credibilityConfirmationsZero: 'Jo\u0161 niko nije potvrdio',
      reliabilityVerified: 'Potvr\u0111eno', reliabilityUnverified: 'Nepotvr\u0111eno', reliabilityFlagged: 'Prijavljeno',
      reportReasonPrompt: '\u0160ta nije u redu?',
      reasonEmpty: 'Prazno', reasonBroken: 'Polomljeno', reasonRemoved: 'Uklonjeno', reasonUnsafe: 'Nebezbedno', reasonOther: 'Ostalo',
      reportReasonCancel: 'Otka\u017ei',
      photoViewAria: 'Prika\u017ei fotografiju uve\u0107ano',
      navGoogleMaps: 'Google Maps', navAppleMaps: 'Apple Maps', navDirections: 'Pravac',
      filterTypeBoth: 'Oboje', tipTypeBoth: 'Samo stanice sa vodom i hranom',
      filterRecentlyAdded: 'Nedavno dodato', tipRecentlyAdded: 'Stanice dodate u poslednjih 7 dana',
      clearFilters: 'Ukloni filtere', tipClearFilters: 'Resetuj sve filtere',
      legendTitle: '\u0160ta boje zna\u010de',
      legendHealthy: 'Sve\u017ee \u2014 nedavno dopunjeno',
      legendAttention: 'Uskoro treba pa\u017enju',
      legendRefill: 'Treba dopuniti',
      legendFlagged: 'Prijavljeno kao mogu\u0107e nepostoje\u0107e',
      legendVerify: 'Dodirni "Jo\u0161 uvek postoji" da potvrdi\u0161 stanicu, ili je dopuni da ostane zdrava \u2014 svako mo\u017ee pomo\u0107i, nije potreban nalog.',
      aboutScoutPaw: 'O ScoutPaw-u',
      impactTitle: 'Na\u0161 uticaj',
      impactStations: 'Stanica', impactMembers: '\u010clanova zajednice',
      impactRefills: 'Dopunjavanja', impactCountries: 'Podr\u017eanih zemalja'
    }
  };

  /* ---------------- STATE ---------------- */
  var state = {
    lang: 'en',
    nickname: '',
    deviceId: '',
    soundOn: true,
    stations: [],
    filters: { water:false, food:false, typeBoth:false, cats:false, dogs:false, birds:false, other:false, needsRefill:false, hasNeeds:false, recentlyAdded:false, nearMe:false, mine:false, showFlagged:false, showReports:false },
    userLoc: null,
    pendingLatLng: null,
    editingId: null,
    markers: [],
    reportMarkers: [],
    myStationIds: [],
    meMarker: null,
    tempMarker: null
  };

  function t(key, vars) {
    var s = (I18N[state.lang] && I18N[state.lang][key]) || I18N.en[key] || key;
    if (vars) { for (var k in vars) { s = s.replace('{' + k + '}', vars[k]); } }
    return s;
  }

  /* ---------------- DATA BACKEND ----------------
     Three interchangeable backends behind one small interface:
       DB.load()            -> Promise<Station[]>
       DB.insert(payload)   -> Promise<Station>   (payload has no id)
       DB.update(id, patch) -> Promise<Station>
     Supabase is used whenever it's configured above -- it's the only
     backend that gives everyone the same live data once this file is
     hosted as a real website. Claude's artifact storage (in preview)
     and localStorage (a browser with no backend configured yet) are
     single-device fallbacks so the app still works without Supabase. */
  var FIELD_MAP = {
    lat: 'lat', lng: 'lng', name: 'name', description: 'description', type: 'type',
    animals: 'animals', photos: 'photos', createdBy: 'created_by',
    foodLastRefill: 'food_last_refill', waterLastRefill: 'water_last_refill',
    foodRefillCount: 'food_refill_count', waterRefillCount: 'water_refill_count',
    existsConfirmations: 'exists_confirmations', missingReporters: 'missing_reporters',
    needs: 'needs', adoptedBy: 'adopted_by', adoptedAt: 'adopted_at'
  };
  function rowToStation(row) {
    return {
      id: row.id, lat: row.lat, lng: row.lng,
      name: row.name || '', description: row.description || '',
      type: row.type, animals: row.animals || [], photos: row.photos || [],
      createdBy: row.created_by || '', createdAt: row.created_at ? Date.parse(row.created_at) : Date.now(),
      foodLastRefill: row.food_last_refill ? Date.parse(row.food_last_refill) : null,
      waterLastRefill: row.water_last_refill ? Date.parse(row.water_last_refill) : null,
      foodRefillCount: row.food_refill_count || 0,
      waterRefillCount: row.water_refill_count || 0,
      existsConfirmations: row.exists_confirmations || 0,
      missingReporters: row.missing_reporters || [],
      needs: row.needs || [],
      adoptedBy: row.adopted_by || '',
      adoptedAt: row.adopted_at ? Date.parse(row.adopted_at) : null
    };
  }
  function stationToRow(payload) {
    var row = {};
    Object.keys(payload).forEach(function (k) {
      if (!(k in FIELD_MAP)) return;
      var v = payload[k];
      if ((k === 'foodLastRefill' || k === 'waterLastRefill' || k === 'adoptedAt') && typeof v === 'number') {
        v = new Date(v).toISOString();
      }
      row[FIELD_MAP[k]] = v;
    });
    return row;
  }

  var SupabaseDB = {
    async load() {
      var res = await fetch(SUPABASE_URL + '/rest/v1/stations?select=*&order=created_at.asc', {
        headers: { apikey: SUPABASE_ANON_KEY }
      });
      if (!res.ok) throw new Error('Supabase load failed (' + res.status + '): ' + await res.text());
      var rows = await res.json();
      return rows.map(rowToStation);
    },
    async insert(payload) {
      var res = await fetch(SUPABASE_URL + '/rest/v1/stations', {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          'Content-Type': 'application/json', Prefer: 'return=representation'
        },
        body: JSON.stringify(stationToRow(payload))
      });
      if (!res.ok) throw new Error('Supabase insert failed (' + res.status + '): ' + await res.text());
      var rows = await res.json();
      return rowToStation(rows[0]);
    },
    async update(id, patch) {
      var res = await fetch(SUPABASE_URL + '/rest/v1/stations?id=eq.' + encodeURIComponent(id), {
        method: 'PATCH',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          'Content-Type': 'application/json', Prefer: 'return=representation'
        },
        body: JSON.stringify(stationToRow(patch))
      });
      if (!res.ok) throw new Error('Supabase update failed (' + res.status + '): ' + await res.text());
      var rows = await res.json();
      return rowToStation(rows[0]);
    }
  };

  function makeBlobDB(getFn, setFn) {
    async function loadList() {
      try {
        var raw = await getFn(STATIONS_KEY);
        return raw ? JSON.parse(raw) : [];
      } catch (e) { return []; }
    }
    async function saveList(list) {
      await setFn(STATIONS_KEY, JSON.stringify(list));
    }
    return {
      async load() { return loadList(); },
      async insert(payload) {
        var now = Date.now();
        var station = Object.assign({
          id: 'st_' + now + '_' + Math.random().toString(36).slice(2, 8),
          createdAt: now, foodRefillCount: 0, waterRefillCount: 0, existsConfirmations: 0, missingReporters: []
        }, payload);
        var list = await loadList();
        list.push(station);
        await saveList(list);
        return station;
      },
      async update(id, patch) {
        var list = await loadList();
        var updated = null;
        list = list.map(function (s) {
          if (s.id !== id) return s;
          updated = Object.assign({}, s, patch);
          return updated;
        });
        await saveList(list);
        return updated;
      }
    };
  }
  async function claudeStorageGet(key) {
    if (!window.storage) return null;
    var res = await window.storage.get(key, true);
    return res && res.value ? res.value : null;
  }
  async function claudeStorageSet(key, value) {
    if (!window.storage) return;
    await window.storage.set(key, value, true);
  }
  async function localGet(key) { return localStorage.getItem(key); }
  async function localSet(key, value) { localStorage.setItem(key, value); }

  var DB = supabaseReady
    ? SupabaseDB
    : (window.storage ? makeBlobDB(claudeStorageGet, claudeStorageSet) : makeBlobDB(localGet, localSet));

  /* ---------------- ACTIVITY LOG (station_events) ----------------
     Falls back to a per-device localStorage feed when Supabase isn't
     configured, so the activity section still shows something while
     testing without a backend. */
  var EventsDB = {
    async log(stationId, type, actor, detail) {
      if (supabaseReady) {
        try {
          await fetch(SUPABASE_URL + '/rest/v1/station_events', {
            method: 'POST',
            headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ station_id: stationId, type: type, actor: actor || '', detail: detail || '' })
          });
        } catch (e) { /* best-effort */ }
        return;
      }
      try {
        var key = 'scoutpaw:events:' + stationId;
        var list = JSON.parse(localStorage.getItem(key) || '[]');
        list.unshift({ type: type, actor: actor || '', detail: detail || '', createdAt: Date.now() });
        localStorage.setItem(key, JSON.stringify(list.slice(0, 20)));
      } catch (e) { /* best-effort */ }
    },
    async list(stationId) {
      if (supabaseReady) {
        try {
          var res = await fetch(SUPABASE_URL + '/rest/v1/station_events?station_id=eq.' + encodeURIComponent(stationId) + '&order=created_at.desc&limit=8', {
            headers: { apikey: SUPABASE_ANON_KEY }
          });
          if (!res.ok) return [];
          var rows = await res.json();
          return rows.map(function (r) { return { type: r.type, actor: r.actor, detail: r.detail || '', createdAt: Date.parse(r.created_at) }; });
        } catch (e) { return []; }
      }
      try {
        var key2 = 'scoutpaw:events:' + stationId;
        return JSON.parse(localStorage.getItem(key2) || '[]');
      } catch (e) { return []; }
    }
  };

  /* ---------------- ANIMAL REPORTS (injured/sick sightings) ---------------- */
  var ReportsDB = {
    async insert(payload) {
      if (!supabaseReady) {
        var key = 'scoutpaw:reports:v1';
        var list = JSON.parse(localStorage.getItem(key) || '[]');
        var row = Object.assign({ id: 'rp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8), status: 'open', createdAt: Date.now() }, payload);
        list.push(row);
        localStorage.setItem(key, JSON.stringify(list));
        return row;
      }
      var res = await fetch(SUPABASE_URL + '/rest/v1/animal_reports', {
        method: 'POST',
        headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ lat: payload.lat, lng: payload.lng, description: payload.description, photo: payload.photo || '', contact: payload.contact || '' })
      });
      if (!res.ok) throw new Error('Report insert failed (' + res.status + ')');
      var rows = await res.json();
      var r = rows[0];
      return { id: r.id, lat: r.lat, lng: r.lng, description: r.description, photo: r.photo, contact: r.contact, createdAt: Date.parse(r.created_at) };
    },
    async loadOpen() {
      if (!supabaseReady) {
        var key = 'scoutpaw:reports:v1';
        var list = JSON.parse(localStorage.getItem(key) || '[]');
        return list.filter(function (r) { return r.status !== 'resolved'; });
      }
      try {
        var res = await fetch(SUPABASE_URL + '/rest/v1/animal_reports?select=*&status=eq.open&order=created_at.desc', {
          headers: { apikey: SUPABASE_ANON_KEY }
        });
        if (!res.ok) return [];
        var rows = await res.json();
        return rows.map(function (r) { return { id: r.id, lat: r.lat, lng: r.lng, description: r.description, photo: r.photo, contact: r.contact, createdAt: Date.parse(r.created_at) }; });
      } catch (e) { return []; }
    },
    async resolve(id) {
      if (!supabaseReady) {
        var key = 'scoutpaw:reports:v1';
        var list = JSON.parse(localStorage.getItem(key) || '[]');
        list = list.map(function (r) { if (r.id === id) r.status = 'resolved'; return r; });
        localStorage.setItem(key, JSON.stringify(list));
        return;
      }
      await fetch(SUPABASE_URL + '/rest/v1/animal_reports?id=eq.' + encodeURIComponent(id), {
        method: 'PATCH',
        headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'resolved' })
      });
    }
  };

  /* ---------------- PREFS (personal, per-device -- never shared) ---------------- */
  async function loadPrefs() {
    var raw = null;
    try {
      if (window.storage) { var res = await window.storage.get(PREFS_KEY, false); raw = res && res.value ? res.value : null; }
      else { raw = localStorage.getItem(PREFS_KEY); }
    } catch (e) { raw = null; }
    var prefs = {};
    if (raw) { try { prefs = JSON.parse(raw); } catch (e) { prefs = {}; } }
    if (!prefs.deviceId) {
      prefs.deviceId = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('dev_' + Math.random().toString(36).slice(2) + Date.now());
    }
    if (!prefs.lang) {
      prefs.lang = (navigator.language || '').toLowerCase().indexOf('sr') === 0 ? 'sr' : 'en';
    }
    if (typeof prefs.nickname !== 'string') prefs.nickname = '';
    if (typeof prefs.soundOn !== 'boolean') prefs.soundOn = true;
    if (typeof prefs.hasOnboarded !== 'boolean') prefs.hasOnboarded = false;
    if (!Array.isArray(prefs.myStationIds)) prefs.myStationIds = [];
    if (!Array.isArray(prefs.myAdoptions)) prefs.myAdoptions = [];
    if (typeof prefs.lastWeatherNudge !== 'string') prefs.lastWeatherNudge = '';
    if (typeof prefs.lastAdoptReminder !== 'string') prefs.lastAdoptReminder = '';
    if (prefs.themeMode !== 'light' && prefs.themeMode !== 'dark') {
      prefs.themeMode = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    if (typeof prefs.colorblindMode !== 'boolean') prefs.colorblindMode = false;
    await savePrefs(prefs);
    return prefs;
  }
  async function savePrefs(prefs) {
    try {
      if (window.storage) { await window.storage.set(PREFS_KEY, JSON.stringify(prefs), false); }
      else { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }
    } catch (e) { /* prefs are a nice-to-have; fail silently */ }
  }

  /* ---------------- HEALTH LOGIC ---------------- */
  function computeHealth(lastRefillMs) {
    if (!lastRefillMs) return 0;
    var days = (Date.now() - lastRefillMs) / DAY_MS;
    return Math.max(0, Math.min(100, Math.round(100 - days * 20)));
  }
  function healthColor(pct) {
    if (pct >= 85) return getCss('--h-healthy');
    if (pct >= 65) return getCss('--h-good');
    if (pct >= 45) return getCss('--h-warning');
    if (pct >= 20) return getCss('--h-low');
    return getCss('--h-critical');
  }
  /* Markers use a simpler 3-color + flagged hierarchy than the bars do --
     easier to tell apart at a glance/distance than 5 close shades of
     green/yellow/orange. Bars and sorting still use the full computeHealth()
     percentage; only the marker pin color and the urgent-pulse threshold
     are bucketed. */
  function markerTier(pct) {
    if (pct >= 65) return 'healthy';
    if (pct >= 30) return 'attention';
    return 'refill';
  }
  function markerTierColor(tier) {
    if (tier === 'healthy') return getCss('--h-healthy');
    if (tier === 'attention') return getCss('--h-warning');
    return getCss('--h-critical');
  }
  function healthStatusKey(pct) {
    if (pct >= 85) return 'statusFresh';
    if (pct >= 65) return 'statusGood';
    if (pct >= 45) return 'statusAttention';
    if (pct >= 20) return 'statusNeedsRefill';
    return 'statusEmpty';
  }
  var cssCache = {};
  function getCss(varName) {
    if (!cssCache[varName]) {
      cssCache[varName] = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
    }
    return cssCache[varName];
  }
  function relevantHealths(station) {
    var out = [];
    if (station.type !== 'water') out.push(computeHealth(station.foodLastRefill));
    if (station.type !== 'food') out.push(computeHealth(station.waterLastRefill));
    return out;
  }
  function worstHealth(station) {
    var hs = relevantHealths(station);
    return hs.length ? Math.min.apply(null, hs) : 0;
  }
  function fmtSince(ms) {
    if (!ms) return t('never');
    var days = Math.floor((Date.now() - ms) / DAY_MS);
    if (days <= 0) return t('today');
    return t('daysAgo', { n: days });
  }
  function fmtEventTime(ms) {
    var mins = Math.floor((Date.now() - ms) / 60000);
    if (mins < 1) return t('justNow');
    if (mins < 60) return t('minsAgo', { n: mins });
    var hours = Math.floor(mins / 60);
    if (hours < 24) return t('hoursAgo', { n: hours });
    return t('daysAgo', { n: Math.floor(hours / 24) });
  }

  /* ---------------- GEO HELPERS ---------------- */
  function haversineKm(a, b) {
    var R = 6371;
    var dLat = (b[0]-a[0]) * Math.PI/180;
    var dLon = (b[1]-a[1]) * Math.PI/180;
    var la1 = a[0]*Math.PI/180, la2 = b[0]*Math.PI/180;
    var x = Math.sin(dLat/2)*Math.sin(dLat/2) + Math.sin(dLon/2)*Math.sin(dLon/2)*Math.cos(la1)*Math.cos(la2);
    return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1-x));
  }

  /* ---------------- MAP INIT ----------------
     Leaflet renders raster tiles as plain <img> elements on the main
     thread -- no Web Workers, no blob: URLs -- so it works in sandboxes
     that block worker construction (unlike MapLibre GL / WebGL renderers). */
  var map;
  try {
    map = L.map('map', {
      center: DEFAULT_CENTER_LATLNG,
      zoom: DEFAULT_ZOOM,
      zoomControl: false,
      doubleClickZoom: false
    });
    L.control.zoom({ position: 'topright' }).addTo(map);
    var tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    }).addTo(map);
    tileLayer.on('tileerror', function (e) {
      console.warn('Tile failed to load', e);
    });
  } catch (err) {
    fatalError('The map could not start in this browser: ' + (err && err.message ? err.message : err));
    return;
  }

  /* Leaflet measures #map's pixel size once, synchronously, at construction.
     If that happens to run before the browser's first layout pass has
     settled (no build step here to defer this script, and nothing else on
     the page forces an earlier layout), it caches a 0x0 size -- every
     bounds-dependent calculation after that (viewport-aware empty state,
     marker-cluster visibility) then silently sees an empty map forever,
     with no error. invalidateSize() forces a fresh measurement; calling it
     more than once catches slower layouts (webfont swap, etc.) too. */
  map.invalidateSize();
  requestAnimationFrame(function () { map.invalidateSize(); });
  setTimeout(function () { map.invalidateSize(); }, 300);
  /* Pages opened in a background tab (common when a link is opened "in a
     new tab") can have layout/rAF throttled by the browser, so the calls
     above may still catch a 0x0 size. Catching up once the tab is actually
     shown covers that case too. */
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') map.invalidateSize();
  });

  /* Station markers live in a cluster group so the map stays readable
     with a lot of stations. Falls back to a plain layer group (no
     clustering, same add/remove API) if the CDN plugin didn't load. */
  var stationLayer = (typeof L.markerClusterGroup === 'function')
    ? L.markerClusterGroup({
        maxClusterRadius: 50,
        spiderfyOnMaxZoom: true,
        iconCreateFunction: function (cluster) {
          var count = cluster.getChildCount();
          var size = count < 10 ? 38 : count < 50 ? 44 : 50;
          return L.divIcon({
            html: '<div class="pp-cluster">' + count + '</div>',
            className: 'pp-cluster-icon', iconSize: [size, size]
          });
        }
      })
    : L.layerGroup();
  stationLayer.addTo(map);

  /* A plain tap/click on the map does nothing -- avoids accidental pins
     while panning or tapping near a marker. Dropping a pin (to add a
     station or report an animal) now needs a deliberate long-press or
     double-click. Explicit UI (the Add button, empty-hint CTA, search
     result picks, Locate me) still drops a pin instantly -- this only
     changes bare taps directly on the map surface. */
  var LONG_PRESS_MS = 550;
  var LONG_PRESS_MOVE_TOLERANCE = 12;
  var longPressTimer = null;
  var longPressStart = null;
  var longPressRing = document.getElementById('longPressRing');

  function canDropPin() {
    return !document.getElementById('formSheet').classList.contains('show');
  }
  function showLongPressRing(containerPoint) {
    var mapRect = map.getContainer().getBoundingClientRect();
    longPressRing.style.left = (mapRect.left + containerPoint.x) + 'px';
    longPressRing.style.top = (mapRect.top + containerPoint.y) + 'px';
    // force reflow so the transition reliably restarts on rapid re-press
    void longPressRing.offsetWidth;
    longPressRing.classList.add('active');
  }
  function hideLongPressRing() {
    longPressRing.classList.remove('active');
  }
  function cancelLongPress() {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
    longPressStart = null;
    hideLongPressRing();
  }

  map.on('mousedown', function (e) {
    if (!canDropPin()) return;
    cancelLongPress();
    longPressStart = e.containerPoint;
    showLongPressRing(e.containerPoint);
    longPressTimer = setTimeout(function () {
      longPressTimer = null;
      hideLongPressRing();
      activateAddPin(e.latlng.lat, e.latlng.lng);
    }, LONG_PRESS_MS);
  });
  map.on('mousemove', function (e) {
    if (!longPressTimer || !longPressStart) return;
    if (e.containerPoint.distanceTo(longPressStart) > LONG_PRESS_MOVE_TOLERANCE) cancelLongPress();
  });
  map.on('mouseup', cancelLongPress);
  map.on('dragstart', cancelLongPress);
  map.on('zoomstart', cancelLongPress);

  map.on('dblclick', function (e) {
    if (!canDropPin()) return;
    activateAddPin(e.latlng.lat, e.latlng.lng);
  });

  /* ---------------- TOASTS ---------------- */
  function toast(msg, kind) {
    var host = document.getElementById('toasts');
    var el = document.createElement('div');
    el.className = kind ? 'toast ' + kind : 'toast';
    el.textContent = msg;
    host.appendChild(el);
    requestAnimationFrame(function () { el.classList.add('show'); });
    setTimeout(function () {
      el.classList.remove('show');
      setTimeout(function () { el.remove(); }, 300);
    }, 2600);
  }

  /* ---------------- SOUND ----------------
     Tiny synthesized chimes via the Web Audio API -- no sound files to
     fetch (which would fail under this preview's network restrictions
     anyway), just oscillators with a short gain envelope. */
  var audioCtx = null;
  function getAudioCtx() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }
      catch (e) { audioCtx = null; }
    }
    return audioCtx;
  }
  function playTone(ctx, freq, startTime, duration, peakGain) {
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.03);
  }
  function playSound(kind) {
    if (!state.soundOn) return;
    var ctx = getAudioCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') { ctx.resume(); }
    var now = ctx.currentTime;
    if (kind === 'add') {
      playTone(ctx, 523.25, now, 0.20, 0.11);
      playTone(ctx, 659.25, now + 0.09, 0.20, 0.11);
      playTone(ctx, 783.99, now + 0.18, 0.30, 0.13);
    } else if (kind === 'refill') {
      playTone(ctx, 660, now, 0.12, 0.09);
      playTone(ctx, 880, now + 0.07, 0.18, 0.10);
    } else if (kind === 'confirm') {
      playTone(ctx, 740, now, 0.18, 0.09);
    }
  }
  function updateSoundBtn() {
    document.getElementById('soundBtn').textContent = state.soundOn ? '\uD83D\uDD0A' : '\uD83D\uDD07';
  }
  document.getElementById('soundBtn').addEventListener('click', async function () {
    state.soundOn = !state.soundOn;
    updateSoundBtn();
    var prefs = await loadPrefs();
    prefs.soundOn = state.soundOn;
    await savePrefs(prefs);
    if (state.soundOn) playSound('confirm');
  });

  /* ---------------- APPEARANCE (theme / color blind mode) ---------------- */
  function applyTheme(mode) {
    if (mode === 'dark' || mode === 'light') {
      document.documentElement.setAttribute('data-theme', mode);
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }
  function applyColorblind(on) {
    if (on) document.documentElement.setAttribute('data-colorblind', '1');
    else document.documentElement.removeAttribute('data-colorblind');
  }

  /* ---------------- SHEET HELPERS ---------------- */
  function openSheet(name) {
    document.getElementById(name + 'Overlay').classList.add('show');
    document.getElementById(name + 'Sheet').classList.add('show');
  }
  function closeSheet(name) {
    document.getElementById(name + 'Overlay').classList.remove('show');
    document.getElementById(name + 'Sheet').classList.remove('show');
  }
  ['form', 'detail', 'stats', 'urgent', 'report', 'settings'].forEach(function (name) {
    document.getElementById(name + 'Overlay').addEventListener('click', function () { closeSheet(name); });
    document.getElementById(name + 'Close').addEventListener('click', function () { closeSheet(name); });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { ['form','detail','stats','urgent','report','settings'].forEach(closeSheet); map.closePopup(); closeLightbox(); }
    if (document.getElementById('photoLightbox').classList.contains('show')) {
      if (e.key === 'ArrowLeft') document.getElementById('lightboxPrev').click();
      if (e.key === 'ArrowRight') document.getElementById('lightboxNext').click();
    }
  });

  /* ---------------- TOOLTIPS ----------------
     One shared element, repositioned via getBoundingClientRect on hover/focus.
     position:fixed sidesteps clipping from scrollable ancestors (the filter
     row, sheet bodies) that an absolutely-positioned ::after would suffer. */
  var tipEl = null;
  function ensureTipEl() {
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.className = 'tooltip';
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }
  function showTip(target) {
    var text = target.getAttribute('data-tip');
    if (!text) return;
    var el = ensureTipEl();
    el.textContent = text;
    var r = target.getBoundingClientRect();
    var below = r.top < 90;
    el.classList.toggle('pos-below', below);
    el.classList.toggle('pos-above', !below);
    el.style.left = (r.left + r.width / 2) + 'px';
    el.style.top = (below ? r.bottom : r.top) + 'px';
    el.classList.add('show');
  }
  function hideTip() {
    if (tipEl) tipEl.classList.remove('show');
  }
  function wireTooltips(root) {
    (root || document).querySelectorAll('[data-tip]').forEach(function (el) {
      if (el.__tipWired) return;
      el.__tipWired = true;
      el.addEventListener('mouseenter', function () { showTip(el); });
      el.addEventListener('mouseleave', hideTip);
      el.addEventListener('focus', function () { showTip(el); });
      el.addEventListener('blur', hideTip);
    });
  }

  /* ---------------- ADD-STATION PIN + POPUP ----------------
     One unified flow used by: tapping the map, the Add Station button
     (drops at the current map centre), the Locate Me button (drops at
     your real position), and picking a search result. Every call drops
     a fresh bounce-in pin (so it always re-plays the animation) and
     opens a small popup with the reverse-geocoded address and a "+"
     button that opens the full form. */
  function activateAddPin(lat, lng) {
    if (state.tempMarker) { state.tempMarker.remove(); state.tempMarker = null; }
    state.pendingLatLng = [lat, lng];

    var icon = L.divIcon({
      html: '<div class="bounce-pin"><div class="bounce-pin-body"><span>' + ICON.other + '</span></div></div>',
      className: 'pp-marker-icon', iconSize: [34, 44], iconAnchor: [17, 38]
    });
    state.tempMarker = L.marker([lat, lng], { icon: icon }).addTo(map);

    var popup = L.popup({ closeButton: true, offset: [0, -34], className: 'pp-popup', autoPan: true })
      .setLatLng([lat, lng])
      .setContent(
        '<div class="pp-popup-inner">' +
          '<div class="pp-popup-addr" id="popupAddr">' + t('locating') + '</div>' +
          '<button class="pp-popup-add" id="popupReportBtn" aria-label="' + t('reportAnimal') + '" style="background:var(--h-critical);">🚑</button>' +
          '<button class="pp-popup-add" id="popupAddBtn" aria-label="' + t('addStation') + '">+</button>' +
        '</div>'
      )
      .openOn(map);

    reverseGeocode(lat, lng).then(function (addr) {
      var el = document.getElementById('popupAddr');
      if (el) el.textContent = addr;
    });
  }
  // Event delegation: the popup's "+" button is injected HTML, so wire
  // it up once here rather than re-binding on every popup open.
  document.getElementById('map').addEventListener('click', function (e) {
    var addBtn = e.target.closest && e.target.closest('#popupAddBtn');
    var reportBtn = e.target.closest && e.target.closest('#popupReportBtn');
    if (addBtn) {
      var ll = state.pendingLatLng;
      map.closePopup();
      if (ll) openForm(null, ll);
      return;
    }
    if (reportBtn) {
      var ll2 = state.pendingLatLng;
      map.closePopup();
      if (ll2) openReportSheet(ll2);
    }
  });

  document.getElementById('addBtn').addEventListener('click', function () {
    ['form','detail','stats'].forEach(closeSheet);
    var c = map.getCenter();
    activateAddPin(c.lat, c.lng);
    toast(t('tapMapHint'));
  });

  /* ---------------- FORM (ADD / EDIT) ---------------- */
  var formTypeSel = 'both';
  var formAnimals = {};
  var formNeeds = {};
  var formPhotoFiles = [null, null];
  var formPhotoPreviews = ['', ''];

  function openForm(existing, latlng) {
    state.editingId = existing ? existing.id : null;
    formTypeSel = existing ? existing.type : 'both';
    formAnimals = {};
    (existing ? existing.animals : []).forEach(function (a) { formAnimals[a] = true; });
    formNeeds = {};
    (existing && existing.needs ? existing.needs : []).forEach(function (k) { formNeeds[k] = true; });
    formPhotoFiles = [null, null];
    formPhotoPreviews = existing && existing.photos ? [existing.photos[0] || '', existing.photos[1] || ''] : ['', ''];
    var loc = existing ? [existing.lat, existing.lng] : latlng;

    document.getElementById('formTitle').textContent = existing ? t('formTitleEdit') : t('formTitleAdd');
    renderFormBody(existing, loc);
    openSheet('form');
    reverseGeocodeFill(loc);
  }

  function renderFormBody(existing, loc) {
    var body = document.getElementById('formBody');
    body.innerHTML =
      '<div class="locationcaption" id="locCaption">\uD83D\uDCCD ' + t('location') + ': ' + loc[0].toFixed(5) + ', ' + loc[1].toFixed(5) + '</div>' +
      '<div class="field"><label>' + t('fieldName') + '</label>' +
        '<input type="text" id="fName" placeholder="' + t('fieldNamePh') + '" value="' + (existing ? escapeAttr(existing.name) : '') + '"></div>' +
      '<div class="field"><label>' + t('fieldDescription') + '</label>' +
        '<textarea id="fDesc" placeholder="' + t('fieldDescriptionPh') + '">' + (existing ? escapeHtml(existing.description) : '') + '</textarea></div>' +
      '<div class="field"><label>' + t('fieldType') + '</label>' +
        '<div class="optionrow" id="typeRow">' +
          option('water', ICON.water, t('typeWater')) +
          option('food', ICON.food, t('typeFood')) +
          option('both', ICON.both, t('typeBoth')) +
        '</div></div>' +
      '<div class="field"><label>' + t('fieldAnimals') + '</label>' +
        '<div class="optionrow" id="animalRow">' +
          animalOpt('cats', ICON.cats, t('animalCats')) +
          animalOpt('dogs', ICON.dogs, t('animalDogs')) +
          animalOpt('birds', ICON.birds, t('animalBirds')) +
          animalOpt('other', ICON.other, t('animalOther')) +
        '</div></div>' +
      '<div class="field"><label>' + t('fieldNeeds') + '</label>' +
        '<div class="optionrow" id="needsRow">' +
          NEED_DEFS.map(function (d) { return needOpt(d.k, d.icon, t(d.labelKey)); }).join('') +
        '</div></div>' +
      '<div class="field"><label>' + t('fieldPhotos') + '</label>' +
        '<div class="photoupload" id="formPhotoRow"></div>' +
        '<div class="hint">' + t('photoHint') + '</div></div>' +
      '<div class="field"><label>' + t('fieldNickname') + '</label>' +
        '<input type="text" id="fNick" placeholder="' + t('nicknamePh') + '" value="' + escapeAttr(state.nickname) + '"></div>' +
      '<button class="primarybtn" id="formSubmit">' + (existing ? t('saveChanges') : t('submit')) + '</button>';

    document.getElementById('typeRow').querySelectorAll('.option').forEach(function (el) {
      el.addEventListener('click', function () {
        formTypeSel = el.getAttribute('data-v');
        updateTypeOptions();
      });
    });
    updateTypeOptions();
    document.getElementById('animalRow').querySelectorAll('.option').forEach(function (el) {
      el.addEventListener('click', function () {
        var v = el.getAttribute('data-v');
        formAnimals[v] = !formAnimals[v];
        el.classList.toggle('on', !!formAnimals[v]);
      });
    });
    document.getElementById('needsRow').querySelectorAll('.option').forEach(function (el) {
      el.addEventListener('click', function () {
        var v = el.getAttribute('data-v');
        formNeeds[v] = !formNeeds[v];
        el.classList.toggle('on', !!formNeeds[v]);
      });
    });
    renderPhotoSlots('formPhotoRow', formPhotoFiles, formPhotoPreviews);
    document.getElementById('formSubmit').addEventListener('click', function () { submitForm(existing, loc); });
  }

  function option(v, emo, label) {
    return '<div class="option" data-v="' + v + '"><span class="emo">' + emo + '</span>' + label + '</div>';
  }
  function animalOpt(v, emo, label) {
    var on = formAnimals[v] ? ' on' : '';
    return '<div class="option' + on + '" data-v="' + v + '"><span class="emo">' + emo + '</span>' + label + '</div>';
  }
  function needOpt(v, emo, label) {
    var on = formNeeds[v] ? ' on' : '';
    return '<div class="option' + on + '" data-v="' + v + '"><span class="emo">' + emo + '</span>' + label + '</div>';
  }
  function updateTypeOptions() {
    document.getElementById('typeRow').querySelectorAll('.option').forEach(function (el) {
      el.classList.toggle('on', el.getAttribute('data-v') === formTypeSel);
    });
  }

  /* ---------------- PHOTO UPLOAD ----------------
     Photos are resized client-side (max 1600px, JPEG) before upload to
     keep the Supabase Storage bucket and network usage reasonable. */
  function renderPhotoSlots(hostId, filesArr, previewsArr) {
    var host = document.getElementById(hostId);
    host.innerHTML = filesArr.map(function (_, i) {
      var preview = previewsArr[i];
      return '<div class="photoslot" data-i="' + i + '">' +
        (preview ? '<img src="' + escapeAttr(preview) + '">' : '<span>' + t('photoAdd') + '</span>') +
        '<input type="file" accept="image/*" data-i="' + i + '">' +
        (preview ? '<button type="button" class="rm" data-i="' + i + '">✕</button>' : '') +
      '</div>';
    }).join('');
    host.querySelectorAll('input[type=file]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var i = parseInt(inp.getAttribute('data-i'), 10);
        var file = inp.files && inp.files[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) { toast(t('photoTooBig')); return; }
        filesArr[i] = file;
        previewsArr[i] = URL.createObjectURL(file);
        renderPhotoSlots(hostId, filesArr, previewsArr);
      });
    });
    host.querySelectorAll('button.rm').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        var i = parseInt(btn.getAttribute('data-i'), 10);
        filesArr[i] = null; previewsArr[i] = '';
        renderPhotoSlots(hostId, filesArr, previewsArr);
      });
    });
  }

  function resizeImageFile(file, maxDim) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        var scale = Math.min(1, maxDim / Math.max(w, h));
        var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
        var canvas = document.createElement('canvas');
        canvas.width = cw; canvas.height = ch;
        canvas.getContext('2d').drawImage(img, 0, 0, cw, ch);
        URL.revokeObjectURL(url);
        canvas.toBlob(function (blob) {
          if (!blob) { reject(new Error('toBlob failed')); return; }
          resolve(blob);
        }, 'image/jpeg', 0.82);
      };
      img.onerror = function (e) { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    });
  }
  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
  async function uploadPhoto(file) {
    var blob = await resizeImageFile(file, 1600);
    if (!supabaseReady) return blobToDataURL(blob);
    var path = Date.now() + '_' + Math.random().toString(36).slice(2, 9) + '.jpg';
    var res = await fetch(SUPABASE_URL + '/storage/v1/object/station-photos/' + path, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY, 'Content-Type': 'image/jpeg' },
      body: blob
    });
    if (!res.ok) throw new Error('Photo upload failed (' + res.status + ')');
    return SUPABASE_URL + '/storage/v1/object/public/station-photos/' + path;
  }
  async function resolvePhotos(filesArr, previewsArr) {
    var out = [];
    for (var i = 0; i < filesArr.length; i++) {
      if (filesArr[i]) {
        try { out.push(await uploadPhoto(filesArr[i])); }
        catch (e) { toast(t('photoUploadError')); }
      } else if (previewsArr[i] && previewsArr[i].indexOf('blob:') !== 0) {
        out.push(previewsArr[i]);
      }
    }
    return out;
  }

  async function reverseGeocode(lat, lng) {
    try {
      var res = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=' + lat + '&lon=' + lng + '&zoom=17');
      var data = await res.json();
      return (data && data.display_name) ? shortAddress(data.display_name) : (lat.toFixed(5) + ', ' + lng.toFixed(5));
    } catch (e) {
      return lat.toFixed(5) + ', ' + lng.toFixed(5);
    }
  }
  async function reverseGeocodeFill(loc) {
    var addr = await reverseGeocode(loc[0], loc[1]);
    var cap = document.getElementById('locCaption');
    if (cap) cap.innerHTML = '\uD83D\uDCCD ' + escapeHtml(addr);
  }
  function shortAddress(full) {
    var parts = full.split(',').map(function (p) { return p.trim(); });
    return parts.slice(0, 3).join(', ');
  }

  async function submitForm(existing, loc) {
    var name = document.getElementById('fName').value.trim();
    var desc = document.getElementById('fDesc').value.trim();
    var nick = document.getElementById('fNick').value.trim();
    var animals = Object.keys(formAnimals).filter(function (k) { return formAnimals[k]; });
    var needs = Object.keys(formNeeds).filter(function (k) { return formNeeds[k]; });

    state.nickname = nick;
    var prefs = await loadPrefs();
    prefs.nickname = nick;
    await savePrefs(prefs);

    var submitBtn = document.getElementById('formSubmit');
    submitBtn.disabled = true;
    submitBtn.classList.add('busy');

    var now = Date.now();
    try {
      var photos = await resolvePhotos(formPhotoFiles, formPhotoPreviews);
      if (existing) {
        var updated = await DB.update(existing.id, {
          name: name, description: desc, type: formTypeSel, animals: animals, needs: needs, photos: photos
        });
        state.stations = state.stations.map(function (s) { return s.id === existing.id ? updated : s; });
        toast(t('toastSaved'));
      } else {
        var payload = {
          lat: loc[0], lng: loc[1],
          name: name, description: desc, type: formTypeSel, animals: animals, needs: needs, photos: photos,
          createdBy: nick,
          foodLastRefill: (formTypeSel !== 'water') ? now : null,
          waterLastRefill: (formTypeSel !== 'food') ? now : null,
          foodRefillCount: (formTypeSel !== 'water') ? 1 : 0,
          waterRefillCount: (formTypeSel !== 'food') ? 1 : 0
        };
        var created = await DB.insert(payload);
        state.stations.push(created);
        await EventsDB.log(created.id, 'created', nick);
        if (prefs.myStationIds.indexOf(created.id) === -1) prefs.myStationIds.push(created.id);
        await savePrefs(prefs);
        state.myStationIds = prefs.myStationIds;
        toast(t('toastStationAdded'));
        playSound('add');
      }
    } catch (e) {
      toast(t('errorSaving'));
    }
    submitBtn.disabled = false;
    submitBtn.classList.remove('busy');
    closeSheet('form');
    renderMarkers();
    renderStatsPill();
  }

  document.getElementById('addBtnText').textContent = t('addStation');

  /* ---------------- STATION DETAIL ---------------- */
  function isFlagged(s) { return (s.missingReporters || []).length >= 5; }

  function openDetail(station) {
    document.getElementById('detailTitle').textContent = station.name || (state.lang === 'sr' ? 'Stanica' : 'Station');
    renderDetailBody(station);
    openSheet('detail');
  }

  function renderDetailBody(s) {
    var body = document.getElementById('detailBody');
    body.setAttribute('data-station-id', s.id);
    var flaggedNotice = isFlagged(s) ? '<div class="flagnotice">\u26A0\uFE0F ' + t('flaggedNotice') + '</div>' : '';

    var tags = (s.animals || []).map(function (a) {
      return '<span class="tag">' + ICON[a] + ' ' + t('animal' + capitalize(a)) + '</span>';
    }).join('');

    var needsHtml = '';
    if (s.needs && s.needs.length) {
      needsHtml = '<div class="tagrow">' + s.needs.map(function (k) {
        var def = NEED_DEFS.filter(function (d) { return d.k === k; })[0];
        return def ? '<span class="tag need">' + def.icon + ' ' + t(def.labelKey) + '</span>' : '';
      }).join('') + '</div>';
    }

    var adoptHtml = '';
    if (s.adoptedBy) {
      var mineAdopt = state.nickname && s.adoptedBy === state.nickname;
      adoptHtml = '<div class="adoptbadge">\uD83E\uDD1D ' + (mineAdopt ? t('adoptedByYou') : t('adoptedBy', { name: escapeHtml(s.adoptedBy) })) + '</div>';
    }

    var photosHtml = '';
    if (s.photos && s.photos.length) {
      photosHtml = '<div class="photos">' + s.photos.map(function (p, i) {
        return '<button type="button" class="photothumb" data-i="' + i + '" aria-label="' + t('photoViewAria') + '">' +
          '<img src="' + escapeAttr(p) + '" loading="lazy" onerror="this.closest(\'.photothumb\').style.display=\'none\'">' +
        '</button>';
      }).join('') + '</div>';
    }

    var credHtml = renderCredibility(s);
    var navHtml = renderNavButtons(s);

    var healthHtml = '';
    if (s.type !== 'water') healthHtml += healthBlock(t('foodHealth'), s.foodLastRefill, 'food');
    if (s.type !== 'food') healthHtml += healthBlock(t('waterHealth'), s.waterLastRefill, 'water');

    var actions = '';
    if (s.type !== 'water') actions += '<div class="actionbtn" data-act="food"><span class="emo">' + ICON.food + '</span>' + t('addedFood') + '</div>';
    if (s.type !== 'food') actions += '<div class="actionbtn" data-act="water"><span class="emo">' + ICON.water + '</span>' + t('addedWater') + '</div>';

    body.innerHTML =
      flaggedNotice +
      (tags ? '<div class="tagrow">' + tags + '</div>' : '') +
      needsHtml +
      (s.description ? '<p class="detail-desc">' + escapeHtml(s.description) + '</p>' : '') +
      photosHtml +
      adoptHtml +
      credHtml +
      healthHtml +
      navHtml +
      '<div class="actionrow">' + actions + '</div>' +
      '<div class="actionrow" id="stillMissingRow" style="margin-top:8px;">' +
        '<div class="actionbtn" data-act="still"><span class="emo">\uD83D\uDC4D</span>' + t('stillHere') + '</div>' +
        '<div class="actionbtn warn" id="reportMissingBtn"><span class="emo">\u26A0\uFE0F</span>' + t('reportMissing') + '</div>' +
      '</div>' +
      '<div id="reasonPickerHost"></div>' +
      '<button class="secondarybtn" id="adoptBtn">' + (s.adoptedBy ? t('unadoptStation') : t('adoptStation')) + '</button>' +
      '<div class="metafoot"><span>' + t('addedBy') + ' ' + (s.createdBy ? escapeHtml(s.createdBy) : t('aNeighbor')) + '</span>' +
        '<button id="editStationBtn">' + t('edit') + '</button></div>' +
      '<div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">' +
        '<div style="font-size:13px;font-weight:600;color:var(--ink-soft);margin-bottom:6px;">' + t('activityTitle') + '</div>' +
        '<div class="eventlist" id="stationEventList"><div class="skeleton-row"></div><div class="skeleton-row"></div></div>' +
      '</div>';

    body.querySelectorAll('.actionbtn[data-act]').forEach(function (el) {
      el.addEventListener('click', function () { handleStationAction(s.id, el.getAttribute('data-act')); });
    });
    body.querySelectorAll('.photothumb').forEach(function (el) {
      el.addEventListener('click', function () { openLightbox(s.photos, parseInt(el.getAttribute('data-i'), 10)); });
    });
    document.getElementById('reportMissingBtn').addEventListener('click', function () {
      document.getElementById('stillMissingRow').style.display = 'none';
      var host = document.getElementById('reasonPickerHost');
      host.innerHTML = renderReasonPicker();
      var chosen = null;
      var submitBtn = host.querySelector('#reasonSubmitBtn');
      host.querySelectorAll('.option').forEach(function (opt) {
        opt.addEventListener('click', function () {
          host.querySelectorAll('.option').forEach(function (o) { o.classList.remove('on'); });
          opt.classList.add('on');
          chosen = opt.getAttribute('data-v');
          submitBtn.disabled = false;
        });
      });
      host.querySelector('#reasonCancelBtn').addEventListener('click', function () {
        host.innerHTML = '';
        document.getElementById('stillMissingRow').style.display = '';
      });
      submitBtn.addEventListener('click', function () {
        if (!chosen) return;
        host.innerHTML = '';
        handleStationAction(s.id, 'missing', chosen);
      });
    });
    document.getElementById('editStationBtn').addEventListener('click', function () {
      closeSheet('detail');
      openForm(s, [s.lat, s.lng]);
    });
    document.getElementById('adoptBtn').addEventListener('click', function () {
      if (s.adoptedBy) unadoptStation(s.id); else adoptStation(s.id);
    });

    EventsDB.list(s.id).then(function (events) {
      if (body.getAttribute('data-station-id') !== s.id) return;
      var list = document.getElementById('stationEventList');
      if (!list) return;
      if (!events.length) { list.innerHTML = '<div class="eventempty">' + t('activityEmpty') + '</div>'; return; }
      list.innerHTML = events.map(function (ev) {
        var actor = ev.actor || t('aNeighbor');
        var text = t('event' + capitalize(camel(ev.type)), { actor: actor });
        if (ev.detail && REASON_KEYS.indexOf(ev.detail) !== -1) text += ' (' + t('reason' + capitalize(ev.detail)) + ')';
        return '<div class="eventrow"><span>' + escapeHtml(text) + '</span><span class="evwhen">' + fmtEventTime(ev.createdAt) + '</span></div>';
      }).join('');
    });
  }

  function healthBlock(label, lastRefill, kind) {
    var pct = computeHealth(lastRefill);
    var color = healthColor(pct);
    return '<div class="healthblock">' +
      '<div class="hlabel"><span>' + label + '</span>' +
        '<span class="hstatus" style="color:' + color + '">' + t(healthStatusKey(pct)) + '<span class="pct">' + pct + '%</span></span>' +
      '</div>' +
      '<div class="healthbar"><div class="fill" style="width:' + pct + '%; background:' + color + '"></div></div>' +
      '<div class="healthmeta">' + t('lastRefill') + ': ' + fmtSince(lastRefill) + '</div>' +
    '</div>';
  }

  /* ---------------- CREDIBILITY ---------------- */
  function renderCredibility(s) {
    var flagged = isFlagged(s);
    var n = s.existsConfirmations || 0;
    var badgeKey = flagged ? 'reliabilityFlagged' : (n > 0 ? 'reliabilityVerified' : 'reliabilityUnverified');
    var badgeColor = flagged ? 'var(--h-critical)' : (n > 0 ? 'var(--h-healthy)' : 'var(--ink-faint)');
    var confirmText = n > 0 ? t('credibilityConfirmations', { n: n }) : t('credibilityConfirmationsZero');
    return '<div class="credrow">' +
      '<span class="credbadge" style="color:' + badgeColor + '; border-color:' + badgeColor + '">' + t(badgeKey) + '</span>' +
      '<span class="credconfirm">' + escapeHtml(confirmText) + '</span>' +
    '</div>';
  }

  /* ---------------- NAVIGATION ---------------- */
  function renderNavButtons(s) {
    var gmaps = 'https://www.google.com/maps/dir/?api=1&destination=' + s.lat + ',' + s.lng;
    var amaps = 'https://maps.apple.com/?daddr=' + s.lat + ',' + s.lng;
    return '<div class="navrow">' +
      '<a class="navbtn" href="' + gmaps + '" target="_blank" rel="noopener noreferrer">🧭 ' + t('navGoogleMaps') + '</a>' +
      '<a class="navbtn" href="' + amaps + '" target="_blank" rel="noopener noreferrer">🧭 ' + t('navAppleMaps') + '</a>' +
    '</div>';
  }

  /* ---------------- REASONED MISSING REPORT ---------------- */
  function renderReasonPicker() {
    return '<div class="reasonpicker">' +
      '<div class="reasonprompt">' + t('reportReasonPrompt') + '</div>' +
      '<div class="optionrow">' +
        REASON_KEYS.map(function (k) { return '<div class="option" data-v="' + k + '">' + t('reason' + capitalize(k)) + '</div>'; }).join('') +
      '</div>' +
      '<div class="reasonbtns">' +
        '<button class="secondarybtn" id="reasonCancelBtn" style="margin-top:0;">' + t('reportReasonCancel') + '</button>' +
        '<button class="primarybtn" id="reasonSubmitBtn" style="margin-top:0;" disabled>' + t('reportSubmit') + '</button>' +
      '</div>' +
    '</div>';
  }

  /* ---------------- PHOTO LIGHTBOX ---------------- */
  var lightboxPhotos = [];
  var lightboxIndex = 0;
  function updateLightbox() {
    document.getElementById('lightboxImg').src = lightboxPhotos[lightboxIndex] || '';
    var multi = lightboxPhotos.length > 1;
    document.getElementById('lightboxPrev').style.display = multi ? '' : 'none';
    document.getElementById('lightboxNext').style.display = multi ? '' : 'none';
  }
  function openLightbox(photos, index) {
    lightboxPhotos = photos || [];
    if (!lightboxPhotos.length) return;
    lightboxIndex = index || 0;
    updateLightbox();
    document.getElementById('photoLightbox').classList.add('show');
  }
  function closeLightbox() {
    document.getElementById('photoLightbox').classList.remove('show');
  }
  document.getElementById('lightboxClose').addEventListener('click', closeLightbox);
  document.getElementById('photoLightbox').addEventListener('click', function (e) {
    if (e.target.id === 'photoLightbox') closeLightbox();
  });
  document.getElementById('lightboxPrev').addEventListener('click', function () {
    lightboxIndex = (lightboxIndex - 1 + lightboxPhotos.length) % lightboxPhotos.length;
    updateLightbox();
  });
  document.getElementById('lightboxNext').addEventListener('click', function () {
    lightboxIndex = (lightboxIndex + 1) % lightboxPhotos.length;
    updateLightbox();
  });

  async function handleStationAction(id, act, reason) {
    var prefs = await loadPrefs();
    var now = Date.now();
    var current = state.stations.filter(function (s) { return s.id === id; })[0];
    if (!current) return;

    var patch = {};
    if (act === 'food') { patch.foodLastRefill = now; patch.foodRefillCount = (current.foodRefillCount || 0) + 1; }
    if (act === 'water') { patch.waterLastRefill = now; patch.waterRefillCount = (current.waterRefillCount || 0) + 1; }
    if (act === 'still') { patch.existsConfirmations = (current.existsConfirmations || 0) + 1; patch.missingReporters = []; }
    if (act === 'missing') {
      var reporters = (current.missingReporters || []).slice();
      if (reporters.indexOf(prefs.deviceId) === -1) reporters.push(prefs.deviceId);
      patch.missingReporters = reporters;
    }

    var updated;
    try {
      updated = await DB.update(id, patch);
    } catch (e) {
      toast(t('errorSaving'));
      return;
    }
    state.stations = state.stations.map(function (s) { return s.id === id ? updated : s; });

    var actEventType = { food: 'food_refill', water: 'water_refill', still: 'confirmed', missing: 'reported_missing' };
    await EventsDB.log(id, actEventType[act], state.nickname, reason || '');
    if (prefs.myStationIds.indexOf(id) === -1) {
      prefs.myStationIds.push(id);
      await savePrefs(prefs);
      state.myStationIds = prefs.myStationIds;
    }

    if (act === 'food' || act === 'water') { toast(t('toastRefill')); playSound('refill'); }
    if (act === 'still') { toast(t('toastStill')); playSound('confirm'); }
    if (act === 'missing') toast(t('toastReported'));

    renderDetailBody(updated);
    renderMarkers();
    renderStatsPill();
  }

  /* ---------------- ADOPTION ---------------- */
  async function adoptStation(id) {
    var updated;
    try { updated = await DB.update(id, { adoptedBy: state.nickname, adoptedAt: Date.now() }); }
    catch (e) { toast(t('errorSaving')); return; }
    state.stations = state.stations.map(function (s) { return s.id === id ? updated : s; });
    await EventsDB.log(id, 'adopted', state.nickname);
    var prefs = await loadPrefs();
    if (prefs.myAdoptions.indexOf(id) === -1) prefs.myAdoptions.push(id);
    if (prefs.myStationIds.indexOf(id) === -1) prefs.myStationIds.push(id);
    await savePrefs(prefs);
    state.myStationIds = prefs.myStationIds;
    toast(t('toastAdopted'));
    renderDetailBody(updated);
    renderMarkers();
  }
  async function unadoptStation(id) {
    var updated;
    try { updated = await DB.update(id, { adoptedBy: '', adoptedAt: null }); }
    catch (e) { toast(t('errorSaving')); return; }
    state.stations = state.stations.map(function (s) { return s.id === id ? updated : s; });
    await EventsDB.log(id, 'unadopted', state.nickname);
    var prefs = await loadPrefs();
    prefs.myAdoptions = prefs.myAdoptions.filter(function (x) { return x !== id; });
    await savePrefs(prefs);
    toast(t('toastUnadopted'));
    renderDetailBody(updated);
    renderMarkers();
  }

  /* ---------------- MARKERS ---------------- */
  function clearMarkers() {
    stationLayer.clearLayers();
    state.markers = [];
  }

  function passesFilters(s) {
    var f = state.filters;
    if (isFlagged(s) && !f.showFlagged) return false;
    var typeActive = f.water || f.food || f.typeBoth;
    if (typeActive) {
      var mWater = f.water && (s.type === 'water' || s.type === 'both');
      var mFood = f.food && (s.type === 'food' || s.type === 'both');
      var mBoth = f.typeBoth && s.type === 'both';
      if (!mWater && !mFood && !mBoth) return false;
    }
    var animalKeys = ['cats','dogs','birds','other'];
    var animalActive = animalKeys.some(function (k) { return f[k]; });
    if (animalActive) {
      var sel = animalKeys.filter(function (k) { return f[k]; });
      var has = (s.animals || []).some(function (a) { return sel.indexOf(a) !== -1; });
      if (!has) return false;
    }
    if (f.needsRefill) {
      if (worstHealth(s) >= 65) return false;
    }
    if (f.hasNeeds && !((s.needs || []).length)) return false;
    if (f.recentlyAdded && (Date.now() - s.createdAt) > 7 * DAY_MS) return false;
    if (f.mine && state.myStationIds.indexOf(s.id) === -1) return false;
    if (f.nearMe) {
      if (!state.userLoc) return false;
      if (haversineKm(state.userLoc, [s.lat, s.lng]) > 5) return false;
    }
    return true;
  }

  function renderMarkers() {
    clearMarkers();
    var visible = state.stations.filter(passesFilters);
    visible.forEach(function (s) {
      var flagged = isFlagged(s);
      var pct = worstHealth(s);
      var tier = markerTier(pct);
      var color = flagged ? getCss('--flagged') : markerTierColor(tier);
      var iconHtml = s.type === 'both'
        ? '<span class="pp-icon-both"><span>' + ICON.food + '</span><span>' + ICON.water + '</span></span>'
        : '<span class="pp-icon-single">' + (s.type === 'water' ? ICON.water : ICON.food) + '</span>';
      var urgentClass = (!flagged && tier === 'refill') ? ' urgent' : '';
      var html =
        '<div class="pp-marker' + urgentClass + '">' +
          '<div class="pp-pin" style="border-color:' + color + '">' + iconHtml +
            (flagged ? '<span class="badge">\u26A0\uFE0F</span>' : '') +
          '</div>' +
          '<div class="pp-tail" style="border-top-color:' + color + '"></div>' +
        '</div>';
      var divIcon = L.divIcon({ html: html, className: 'pp-marker-icon', iconSize: [38, 46], iconAnchor: [19, 46] });
      var marker = L.marker([s.lat, s.lng], { icon: divIcon });
      marker.on('click', function () { openDetail(s); });
      stationLayer.addLayer(marker);
      state.markers.push(marker);
    });
    state.lastVisibleStations = visible;
    updateEmptyHint();
  }

  /* Reacts to panning/zooming, not just to filters -- "no stations in this
     area" should show as soon as you pan somewhere empty, even if the
     station list globally isn't empty. Registered once, not per-render. */
  var emptyHintDismissed = false;
  function updateEmptyHint() {
    var visible = state.lastVisibleStations || [];
    var bounds = map.getBounds();
    var inView = visible.some(function (s) { return bounds.contains([s.lat, s.lng]); });
    var shouldShow = state.stations.length > 0 && !inView && !emptyHintDismissed;
    document.getElementById('emptyHint').classList.toggle('show', shouldShow);
  }
  map.on('moveend zoomend', updateEmptyHint);
  // Dismissing only clears it for the current view -- panning/zooming
  // again re-arms it, so it isn't permanently silenced app-wide.
  map.on('movestart zoomstart', function () { emptyHintDismissed = false; });
  document.getElementById('emptyHintCta').addEventListener('click', function () {
    var c = map.getCenter();
    activateAddPin(c.lat, c.lng);
  });
  document.getElementById('emptyHintClose').addEventListener('click', function () {
    emptyHintDismissed = true;
    updateEmptyHint();
  });

  /* ---------------- ANIMAL REPORT MARKERS ---------------- */
  function clearReportMarkers() {
    state.reportMarkers.forEach(function (m) { m.remove(); });
    state.reportMarkers = [];
  }
  async function renderReportMarkers() {
    clearReportMarkers();
    if (!state.filters.showReports) return;
    var reports;
    try { reports = await ReportsDB.loadOpen(); } catch (e) { return; }
    reports.forEach(function (r) {
      var icon = L.divIcon({ html: '<div class="report-pin">🚑</div>', className: 'pp-marker-icon', iconSize: [34, 34], iconAnchor: [17, 17] });
      var marker = L.marker([r.lat, r.lng], { icon: icon }).addTo(map);
      marker.on('click', function () { openReportPopup(r, marker); });
      state.reportMarkers.push(marker);
    });
  }
  function openReportPopup(r, marker) {
    var photoHtml = r.photo ? '<img src="' + escapeAttr(r.photo) + '" style="width:100%;border-radius:10px;margin-top:6px;max-height:120px;object-fit:cover;">' : '';
    L.popup({ closeButton: true, className: 'pp-popup', autoPan: true })
      .setLatLng(marker.getLatLng())
      .setContent(
        '<div style="padding:10px 14px;max-width:220px;">' +
          '<div style="font-size:12.5px;color:var(--ink);line-height:1.4;">' + escapeHtml(r.description || t('reportNoDesc')) + '</div>' +
          photoHtml +
          '<div style="font-size:11px;color:var(--ink-faint);margin-top:6px;">' + fmtEventTime(r.createdAt) + '</div>' +
          '<button id="reportResolveBtn" style="margin-top:8px;width:100%;background:var(--brand);color:#fff;border:none;border-radius:10px;padding:8px;font-size:12.5px;font-weight:600;cursor:pointer;">' + t('markResolved') + '</button>' +
        '</div>'
      ).openOn(map);
    setTimeout(function () {
      var btn = document.getElementById('reportResolveBtn');
      if (!btn) return;
      btn.addEventListener('click', async function () {
        try { await ReportsDB.resolve(r.id); } catch (e) { /* best-effort */ }
        map.closePopup();
        renderReportMarkers();
        toast(t('toastReportResolved'));
      });
    }, 0);
  }

  /* ---------------- STATS ---------------- */
  function computeStats() {
    var list = state.stations.filter(function (s) { return !isFlagged(s); });
    var total = list.length;
    var healthy = 0;
    var refillsWeek = 0;
    var refillsTotal = 0;
    var contributors = {};
    var now = Date.now();
    list.forEach(function (s) {
      if (worstHealth(s) >= 85) healthy++;
      if (s.createdBy) contributors[s.createdBy] = true;
      if (s.foodLastRefill && now - s.foodLastRefill < 7 * DAY_MS) refillsWeek++;
      if (s.waterLastRefill && now - s.waterLastRefill < 7 * DAY_MS) refillsWeek++;
      refillsTotal += (s.foodRefillCount || 0) + (s.waterRefillCount || 0);
    });
    return {
      total: total,
      healthyPct: total ? Math.round(100 * healthy / total) : 0,
      refillsWeek: refillsWeek,
      refillsTotal: refillsTotal,
      volunteers: Object.keys(contributors).length
    };
  }

  function renderStatsPill() {
    var st = computeStats();
    document.getElementById('statsPill').innerHTML =
      '\uD83D\uDC3E <b>' + st.total + '</b> ' + t('statsStations') + ' \u00B7 <b>' + st.healthyPct + '%</b> ' + t('statsHealthy');
  }
  document.getElementById('statsPill').addEventListener('click', function () {
    var st = computeStats();
    document.getElementById('statsTitleText').textContent = t('communityStats');
    document.getElementById('statsBody').innerHTML =
      '<div class="impact-title">' + t('impactTitle') + '</div>' +
      '<div class="impact-grid">' +
        '<div class="impact-tile"><div class="impact-num">' + st.total + '</div><div class="impact-label">' + t('impactStations') + '</div></div>' +
        '<div class="impact-tile"><div class="impact-num">' + st.volunteers + '</div><div class="impact-label">' + t('impactMembers') + '</div></div>' +
        '<div class="impact-tile"><div class="impact-num">' + st.refillsTotal + '</div><div class="impact-label">' + t('impactRefills') + '</div></div>' +
        '<div class="impact-tile"><div class="impact-num">3+</div><div class="impact-label">' + t('impactCountries') + '</div></div>' +
      '</div>' +
      '<div class="healthblock"><div class="hlabel"><span>' + st.healthyPct + '% ' + t('statsHealthyPct') + '</span></div>' +
        '<div class="healthbar"><div class="fill" style="width:' + st.healthyPct + '%; background:' + getCss('--h-healthy') + '"></div></div></div>' +
      '<div class="healthblock"><div class="hlabel"><span>' + t('statsRefillLine', {n: st.refillsWeek}) + '</span></div></div>' +
      '<p style="font-size:12px;color:var(--ink-faint);margin-top:6px;">' + t('simplifiedNote') + '</p>' +
      '<button class="secondarybtn" id="exportCsvBtn">' + t('exportData') + '</button>' +
      '<button class="secondarybtn" id="aboutBtn">' + t('aboutScoutPaw') + '</button>';
    document.getElementById('exportCsvBtn').addEventListener('click', exportCSV);
    document.getElementById('aboutBtn').addEventListener('click', function () {
      closeSheet('stats');
      showOnboarding();
    });
    openSheet('stats');
  });

  /* ---------------- CSV EXPORT ---------------- */
  function csvEscape(v) {
    var s = (v === null || v === undefined) ? '' : String(v);
    if (/[",\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function exportCSV() {
    var cols = ['id','name','type','animals','needs','lat','lng','created_by','created_at',
      'food_last_refill','water_last_refill','food_refill_count','water_refill_count',
      'exists_confirmations','missing_reporters_count','worst_health_pct','adopted_by'];
    var rows = [cols.join(',')];
    state.stations.forEach(function (s) {
      rows.push([
        s.id, s.name, s.type, (s.animals || []).join('|'), (s.needs || []).join('|'), s.lat, s.lng,
        s.createdBy, new Date(s.createdAt).toISOString(),
        s.foodLastRefill ? new Date(s.foodLastRefill).toISOString() : '',
        s.waterLastRefill ? new Date(s.waterLastRefill).toISOString() : '',
        s.foodRefillCount, s.waterRefillCount, s.existsConfirmations,
        (s.missingReporters || []).length, worstHealth(s), s.adoptedBy || ''
      ].map(csvEscape).join(','));
    });
    var blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'scoutpaw-stations-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast(t('exportedToast'));
  }

  /* ---------------- FILTERS UI ---------------- */
  var FILTER_DEFS = [
    { k: 'water', icon: ICON.water, labelKey: 'typeWater', tipKey: 'tipWater' },
    { k: 'food', icon: ICON.food, labelKey: 'typeFood', tipKey: 'tipFood' },
    { k: 'typeBoth', icon: ICON.both, labelKey: 'filterTypeBoth', tipKey: 'tipTypeBoth' },
    { k: 'cats', icon: ICON.cats, labelKey: 'animalCats', tipKey: 'tipCats' },
    { k: 'dogs', icon: ICON.dogs, labelKey: 'animalDogs', tipKey: 'tipDogs' },
    { k: 'birds', icon: ICON.birds, labelKey: 'animalBirds', tipKey: 'tipBirds' },
    { k: 'needsRefill', icon: '\u26A0\uFE0F', labelKey: 'filterNeedsRefill', tipKey: 'tipNeedsRefill' },
    { k: 'hasNeeds', icon: '\uD83E\uDDE1', labelKey: 'filterHasNeeds', tipKey: 'tipHasNeeds' },
    { k: 'recentlyAdded', icon: '\uD83C\uDD95', labelKey: 'filterRecentlyAdded', tipKey: 'tipRecentlyAdded' },
    { k: 'nearMe', icon: '\uD83D\uDCCD', labelKey: 'filterNearMe', tipKey: 'tipNearMe' },
    { k: 'mine', icon: '\u2B50', labelKey: 'filterMine', tipKey: 'tipMine' },
    { k: 'showFlagged', icon: '\uD83D\uDEA9', labelKey: 'filterFlagged', tipKey: 'tipShowFlagged' },
    { k: 'showReports', icon: '\uD83D\uDE91', labelKey: 'filterReports', tipKey: 'tipShowReports' }
  ];
  function anyFilterActive() {
    return FILTER_DEFS.some(function (f) { return state.filters[f.k]; });
  }
  function renderFilters() {
    var host = document.getElementById('filters');
    host.innerHTML = FILTER_DEFS.map(function (f) {
      var active = state.filters[f.k] ? ' active' : '';
      return '<div class="chip' + active + '" data-k="' + f.k + '" data-tip="' + escapeAttr(t(f.tipKey)) + '">' + f.icon + ' ' + t(f.labelKey) + '</div>';
    }).join('') + (anyFilterActive() ? '<div class="chip chip-clear" id="clearFiltersChip" data-tip="' + escapeAttr(t('tipClearFilters')) + '">\u2715 ' + t('clearFilters') + '</div>' : '');
    wireTooltips(host);
    host.querySelectorAll('.chip[data-k]').forEach(function (el) {
      el.addEventListener('click', function () {
        var k = el.getAttribute('data-k');
        if (k === 'nearMe' && !state.filters.nearMe && !state.userLoc) {
          requestLocation(function () { state.filters.nearMe = true; renderFilters(); renderMarkers(); });
          return;
        }
        state.filters[k] = !state.filters[k];
        renderFilters();
        renderMarkers();
        if (k === 'showReports') renderReportMarkers();
      });
    });
    var clearChip = document.getElementById('clearFiltersChip');
    if (clearChip) {
      clearChip.addEventListener('click', function () {
        FILTER_DEFS.forEach(function (f) { state.filters[f.k] = false; });
        renderFilters();
        renderMarkers();
        renderReportMarkers();
      });
    }
  }

  /* ---------------- SEARCH ---------------- */
  var searchTimer = null;
  var searchInput = document.getElementById('searchInput');
  var searchResults = document.getElementById('searchResults');
  var clearSearchBtn = document.getElementById('clearSearch');

  searchInput.addEventListener('input', function () {
    clearSearchBtn.classList.toggle('show', !!searchInput.value);
    clearTimeout(searchTimer);
    var q = searchInput.value.trim();
    if (q.length < 3) { searchResults.style.display = 'none'; return; }
    searchTimer = setTimeout(function () { runSearch(q); }, 400);
  });
  clearSearchBtn.addEventListener('click', function () {
    searchInput.value = ''; clearSearchBtn.classList.remove('show'); searchResults.style.display = 'none';
  });

  async function runSearch(q) {
    try {
      var res = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&q=' + encodeURIComponent(q) + '&limit=6');
      var data = await res.json();
      if (!data.length) {
        searchResults.innerHTML = '<div class="note">' + t('searchNoResults') + '</div>';
        searchResults.style.display = 'block';
        return;
      }
      searchResults.innerHTML = data.map(function (r, i) {
        return '<button data-i="' + i + '">' + escapeHtml(shortAddress(r.display_name)) + '</button>';
      }).join('');
      searchResults.style.display = 'block';
      searchResults.querySelectorAll('button').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var r = data[parseInt(btn.getAttribute('data-i'), 10)];
          searchResults.style.display = 'none';
          searchInput.value = shortAddress(r.display_name);
          var lat = parseFloat(r.lat), lon = parseFloat(r.lon);
          map.flyTo([lat, lon], 15);
          activateAddPin(lat, lon);
        });
      });
    } catch (e) { /* network hiccup -- fail quietly */ }
  }

  /* ---------------- GEOLOCATION ---------------- */
  function requestLocation(onSuccess) {
    if (!navigator.geolocation) { toast(t('geoDenied')); return; }
    try {
      navigator.geolocation.getCurrentPosition(function (pos) {
        state.userLoc = [pos.coords.latitude, pos.coords.longitude];
        placeMeMarker();
        if (onSuccess) onSuccess();
      }, function () { toast(t('geoDenied')); }, { enableHighAccuracy: true, timeout: 8000 });
    } catch (e) { toast(t('geoDenied')); }
  }
  function placeMeMarker() {
    if (state.meMarker) state.meMarker.remove();
    var icon = L.divIcon({ html: '<div class="me-dot"></div>', className: 'pp-marker-icon', iconSize: [18, 18], iconAnchor: [9, 9] });
    state.meMarker = L.marker([state.userLoc[0], state.userLoc[1]], { icon: icon }).addTo(map);
  }
  document.getElementById('locateBtn').addEventListener('click', function () {
    requestLocation(function () {
      map.flyTo([state.userLoc[0], state.userLoc[1]], 15);
      activateAddPin(state.userLoc[0], state.userLoc[1]);
    });
  });

  /* ---------------- LANGUAGE TOGGLE ---------------- */
  document.getElementById('langBtn').addEventListener('click', async function () {
    state.lang = state.lang === 'en' ? 'sr' : 'en';
    document.getElementById('langBtn').textContent = state.lang.toUpperCase();
    document.documentElement.lang = state.lang;
    var prefs = await loadPrefs();
    prefs.lang = state.lang;
    await savePrefs(prefs);
    applyStaticText();
    renderFilters();
    renderMarkers();
    renderStatsPill();
  });

  function applyStaticText() {
    searchInput.placeholder = t('searchPlaceholder');
    document.getElementById('locateBtn').setAttribute('aria-label', t('locateMe'));
    document.getElementById('soundBtn').setAttribute('aria-label', t('soundToggle'));
    document.getElementById('addBtnText').textContent = t('addStation');
    document.getElementById('emptyTitle').textContent = t('emptyTitle');
    document.getElementById('emptyBody').textContent = t('emptyBody');
    document.getElementById('emptyHintCtaText').textContent = t('addStation');
    document.getElementById('loadingText').textContent = t('loading');
    document.getElementById('onboardTitle').textContent = t('onboardTitle');
    document.getElementById('onboardDesc').textContent = t('onboardDesc');
    document.getElementById('onboardFeat1').textContent = t('onboardFeat1');
    document.getElementById('onboardFeat2').textContent = t('onboardFeat2');
    document.getElementById('onboardFeat3').textContent = t('onboardFeat3');
    document.getElementById('onboardCta').textContent = t('onboardCta');
    document.getElementById('onboardNicknameLabel').textContent = t('fieldNickname');
    document.getElementById('onboardNickname').placeholder = t('nicknamePh');
    document.getElementById('urgentBtn').setAttribute('aria-label', t('urgentTitle'));
    document.getElementById('urgentTitleText').textContent = t('urgentTitle');
    document.getElementById('reportTitleText').textContent = t('reportAnimal');
    document.getElementById('settingsTitleText').textContent = t('settingsTitle');
    document.getElementById('legendTitleText').textContent = t('legendTitle');
    document.getElementById('legendHealthyText').textContent = t('legendHealthy');
    document.getElementById('legendAttentionText').textContent = t('legendAttention');
    document.getElementById('legendRefillText').textContent = t('legendRefill');
    document.getElementById('legendFlaggedText').textContent = t('legendFlagged');
    document.getElementById('legendVerifyText').textContent = t('legendVerify');

    document.getElementById('soundBtn').setAttribute('data-tip', t('tipSound'));
    document.getElementById('langBtn').setAttribute('data-tip', t('tipLang'));
    document.getElementById('settingsBtn').setAttribute('data-tip', t('tipSettings'));
    document.getElementById('locateBtn').setAttribute('data-tip', t('tipLocate'));
    document.getElementById('urgentBtn').setAttribute('data-tip', t('tipUrgent'));
    document.getElementById('addBtn').setAttribute('data-tip', t('tipAdd'));
  }

  /* ---------------- HELPERS ---------------- */
  function escapeHtml(str) {
    return (str || '').replace(/[&<>"']/g, function (c) {
      return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
    });
  }
  function escapeAttr(str) { return escapeHtml(str); }
  function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function camel(s) { return s.replace(/_([a-z])/g, function (_, c) { return c.toUpperCase(); }); }

  /* ---------------- SETTINGS ---------------- */
  function pillOpt(v, label, active) {
    return '<div class="option' + (active ? ' on' : '') + '" data-v="' + v + '">' + label + '</div>';
  }
  async function renderSettingsBody() {
    var prefs = await loadPrefs();
    document.getElementById('settingsTitleText').textContent = t('settingsTitle');
    var body = document.getElementById('settingsBody');
    body.innerHTML =
      '<div class="field"><label>' + t('fieldNickname') + '</label>' +
        '<input type="text" id="setNickname" placeholder="' + t('nicknamePh') + '" value="' + escapeAttr(state.nickname) + '">' +
        '<div class="hint">' + t('settingsNicknameHint') + '</div></div>' +
      '<div class="field"><label>' + t('settingsTheme') + '</label>' +
        '<div class="optionrow" id="themeRow">' +
          pillOpt('light', t('settingsThemeLight'), prefs.themeMode === 'light') +
          pillOpt('dark', t('settingsThemeDark'), prefs.themeMode === 'dark') +
        '</div></div>' +
      '<div class="field"><label>' + t('settingsColorblind') + '</label>' +
        '<div class="optionrow" id="colorblindRow">' +
          pillOpt('off', t('settingsOff'), !prefs.colorblindMode) +
          pillOpt('on', t('settingsOn'), !!prefs.colorblindMode) +
        '</div>' +
        '<div class="hint">' + t('settingsColorblindHint') + '</div></div>' +
      '<div class="field"><label>' + t('settingsSound') + '</label>' +
        '<div class="optionrow" id="soundRow">' +
          pillOpt('off', t('settingsOff'), !state.soundOn) +
          pillOpt('on', t('settingsOn'), !!state.soundOn) +
        '</div></div>' +
      '<div class="field"><label>' + t('settingsLanguage') + '</label>' +
        '<div class="optionrow" id="langRow">' +
          pillOpt('en', 'EN', state.lang === 'en') +
          pillOpt('sr', 'SR', state.lang === 'sr') +
        '</div></div>';

    document.getElementById('setNickname').addEventListener('change', async function () {
      var nick = this.value.trim();
      state.nickname = nick;
      var p = await loadPrefs();
      p.nickname = nick;
      await savePrefs(p);
      toast(t('toastNicknameSaved'));
    });
    document.getElementById('themeRow').querySelectorAll('.option').forEach(function (el) {
      el.addEventListener('click', async function () {
        var v = el.getAttribute('data-v');
        var p = await loadPrefs();
        p.themeMode = v;
        await savePrefs(p);
        applyTheme(v);
        renderSettingsBody();
      });
    });
    document.getElementById('colorblindRow').querySelectorAll('.option').forEach(function (el) {
      el.addEventListener('click', async function () {
        var v = el.getAttribute('data-v') === 'on';
        var p = await loadPrefs();
        p.colorblindMode = v;
        await savePrefs(p);
        applyColorblind(v);
        cssCache = {};
        renderMarkers();
        renderStatsPill();
        renderSettingsBody();
      });
    });
    document.getElementById('soundRow').querySelectorAll('.option').forEach(function (el) {
      el.addEventListener('click', async function () {
        var v = el.getAttribute('data-v') === 'on';
        state.soundOn = v;
        updateSoundBtn();
        var p = await loadPrefs();
        p.soundOn = v;
        await savePrefs(p);
        if (v) playSound('confirm');
        renderSettingsBody();
      });
    });
    document.getElementById('langRow').querySelectorAll('.option').forEach(function (el) {
      el.addEventListener('click', async function () {
        var v = el.getAttribute('data-v');
        if (v === state.lang) return;
        state.lang = v;
        document.getElementById('langBtn').textContent = state.lang.toUpperCase();
        document.documentElement.lang = state.lang;
        var p = await loadPrefs();
        p.lang = state.lang;
        await savePrefs(p);
        applyStaticText();
        renderFilters();
        renderMarkers();
        renderStatsPill();
        renderSettingsBody();
      });
    });
  }
  document.getElementById('settingsBtn').addEventListener('click', async function () {
    await renderSettingsBody();
    openSheet('settings');
  });

  /* ---------------- URGENT LIST (needs help most) ---------------- */
  function renderUrgentList() {
    var body = document.getElementById('urgentBody');
    var list = state.stations.filter(function (s) { return !isFlagged(s); }).slice();
    list.sort(function (a, b) { return worstHealth(a) - worstHealth(b); });
    if (!list.length) {
      body.innerHTML = '<div class="urgentempty">' + t('urgentEmpty') + '</div>';
      return;
    }
    body.innerHTML = list.map(function (s) {
      var pct = worstHealth(s);
      var color = healthColor(pct);
      var dist = state.userLoc ? (haversineKm(state.userLoc, [s.lat, s.lng]).toFixed(1) + ' km') : '';
      var name = s.name || (s.type === 'water' ? t('typeWater') : s.type === 'food' ? t('typeFood') : t('typeBoth'));
      var lastRefill = s.type === 'water' ? s.waterLastRefill : s.foodLastRefill;
      return '<div class="urgentrow" data-id="' + s.id + '">' +
        '<span class="updot" style="background:' + color + '"></span>' +
        '<div class="upinfo"><div class="upname">' + escapeHtml(name) + '</div>' +
        '<div class="upmeta">' + t('lastRefill') + ': ' + fmtSince(lastRefill) + (dist ? ' · ' + dist : '') + '</div></div>' +
        '<span class="uppct" style="color:' + color + '">' + pct + '%</span>' +
      '</div>';
    }).join('');
    body.querySelectorAll('.urgentrow').forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-id');
        var s = state.stations.filter(function (x) { return x.id === id; })[0];
        if (!s) return;
        closeSheet('urgent');
        map.flyTo([s.lat, s.lng], 16);
        openDetail(s);
      });
    });
  }
  document.getElementById('urgentBtn').addEventListener('click', function () {
    document.getElementById('urgentTitleText').textContent = t('urgentTitle');
    renderUrgentList();
    openSheet('urgent');
  });

  /* ---------------- INJURED/SICK ANIMAL REPORT FORM ---------------- */
  var reportPhotoFiles = [null];
  var reportPhotoPreviews = [''];

  function openReportSheet(latlng) {
    reportPhotoFiles = [null];
    reportPhotoPreviews = [''];
    renderReportForm(latlng);
    openSheet('report');
  }
  function renderReportForm(latlng) {
    var body = document.getElementById('reportBody');
    body.innerHTML =
      '<div class="locationcaption">📍 ' + latlng[0].toFixed(5) + ', ' + latlng[1].toFixed(5) + '</div>' +
      '<div class="field"><label>' + t('reportFieldDesc') + '</label>' +
        '<textarea id="rDesc" placeholder="' + t('reportDescPh') + '"></textarea></div>' +
      '<div class="field"><label>' + t('fieldPhotos') + '</label>' +
        '<div class="photoupload" id="reportPhotoRow"></div></div>' +
      '<div class="field"><label>' + t('reportFieldContact') + '</label>' +
        '<input type="text" id="rContact" placeholder="' + t('reportContactPh') + '"></div>' +
      '<button class="primarybtn" id="reportSubmitBtn">' + t('reportSubmit') + '</button>';
    renderPhotoSlots('reportPhotoRow', reportPhotoFiles, reportPhotoPreviews);
    document.getElementById('reportSubmitBtn').addEventListener('click', function () { submitReport(latlng); });
  }
  async function submitReport(latlng) {
    var desc = document.getElementById('rDesc').value.trim();
    var contact = document.getElementById('rContact').value.trim();
    var btn = document.getElementById('reportSubmitBtn');
    btn.disabled = true;
    btn.classList.add('busy');
    try {
      var photos = await resolvePhotos(reportPhotoFiles, reportPhotoPreviews);
      await ReportsDB.insert({ lat: latlng[0], lng: latlng[1], description: desc, photo: photos[0] || '', contact: contact });
      closeSheet('report');
      toast(t('toastReportSubmitted'));
      setTimeout(function () { toast(t('reportRescueNote')); }, 1000);
      if (state.filters.showReports) renderReportMarkers();
    } catch (e) {
      toast(t('errorSaving'));
    }
    btn.disabled = false;
    btn.classList.remove('busy');
  }

  /* ---------------- WEATHER NUDGE ---------------- */
  async function checkWeatherNudge() {
    try {
      var prefs = await loadPrefs();
      var today = new Date().toISOString().slice(0, 10);
      if (prefs.lastWeatherNudge === today) return;
      var loc = state.userLoc || DEFAULT_CENTER_LATLNG;
      var res = await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + loc[0] + '&longitude=' + loc[1] + '&daily=temperature_2m_min,temperature_2m_max&timezone=auto&forecast_days=1');
      if (!res.ok) return;
      var data = await res.json();
      var tmin = data.daily && data.daily.temperature_2m_min ? data.daily.temperature_2m_min[0] : null;
      var tmax = data.daily && data.daily.temperature_2m_max ? data.daily.temperature_2m_max[0] : null;
      var msg = null;
      if (tmin !== null && tmin <= 0) msg = t('weatherFreezing');
      else if (tmax !== null && tmax >= 32) msg = t('weatherHeat');
      if (msg) {
        toast(msg, 'weather');
        prefs.lastWeatherNudge = today;
        await savePrefs(prefs);
      }
    } catch (e) { /* weather is a nice-to-have -- fail silently */ }
  }

  /* ---------------- ADOPTION REMINDERS ---------------- */
  async function checkAdoptionReminders() {
    try {
      var prefs = await loadPrefs();
      if (!prefs.myAdoptions || !prefs.myAdoptions.length) return;
      var today = new Date().toISOString().slice(0, 10);
      if (prefs.lastAdoptReminder === today) return;
      var needy = state.stations.filter(function (s) {
        return prefs.myAdoptions.indexOf(s.id) !== -1 && !isFlagged(s) && worstHealth(s) < 45;
      });
      if (needy.length) {
        var names = needy.map(function (s) { return s.name || t('aNeighbor'); }).slice(0, 3).join(', ');
        toast(t('toastAdoptReminder', { n: needy.length, names: names }));
        prefs.lastAdoptReminder = today;
        await savePrefs(prefs);
      }
    } catch (e) { /* best-effort */ }
  }

  /* ---------------- BOOT ---------------- */
  async function boot() {
    var prefs = await loadPrefs();
    state.nickname = prefs.nickname || '';
    state.deviceId = prefs.deviceId;
    state.myStationIds = prefs.myStationIds || [];
    state.lang = prefs.lang || 'en';
    state.soundOn = typeof prefs.soundOn === 'boolean' ? prefs.soundOn : true;
    updateSoundBtn();
    applyTheme(prefs.themeMode);
    applyColorblind(!!prefs.colorblindMode);
    document.getElementById('langBtn').textContent = state.lang.toUpperCase();
    document.documentElement.lang = state.lang;
    applyStaticText();
    wireTooltips();
    renderFilters();

    try {
      state.stations = await DB.load();
    } catch (e) {
      state.stations = [];
      toast(t('errorLoading'));
    }
    renderMarkers();
    renderStatsPill();
    document.getElementById('loading').classList.add('hidden');

    if (!prefs.hasOnboarded) {
      showOnboarding();
    }

    checkWeatherNudge();
    checkAdoptionReminders();

    // Keep health colors/percentages fresh without any user action.
    setInterval(function () { renderMarkers(); renderStatsPill(); }, 5 * 60 * 1000);
  }

  function showOnboarding() {
    document.getElementById('onboardNickname').value = state.nickname || '';
    document.getElementById('onboarding').classList.remove('hidden');
  }
  document.getElementById('onboardCta').addEventListener('click', async function () {
    var nick = document.getElementById('onboardNickname').value.trim();
    state.nickname = nick;
    document.getElementById('onboarding').classList.add('hidden');
    var prefs = await loadPrefs();
    prefs.hasOnboarded = true;
    prefs.nickname = nick;
    await savePrefs(prefs);
  });

  boot().catch(function (err) {
    fatalError('ScoutPaw hit a problem starting up: ' + (err && err.message ? err.message : err));
  });

  } // end main()

  /* ---------------- LEAFLET LOAD GATE ---------------- */
  function loadLeafletFallback() {
    var fb = document.createElement('script');
    fb.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    fb.crossOrigin = 'anonymous';
    fb.onload = function () {
      if (window.L) { runMain(); }
      else { fatalError('The map library failed to load. Please check your connection and reload.'); }
    };
    fb.onerror = function () {
      fatalError('The map library failed to load from the CDN. Please check your connection and reload.');
    };
    document.head.appendChild(fb);
  }
  function runMain() {
    try { main(); } catch (err) {
      fatalError('ScoutPaw hit a problem starting up: ' + (err && err.message ? err.message : err));
    }
  }

  if (window.L) {
    runMain();
  } else {
    loadLeafletFallback();
  }

})();
