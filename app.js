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
  // Only errors during startup take over the screen. Once the map is up, a
  // failed sound, popup or background fetch must not replace the whole app.
  var booted = false;
  function fatalError(msg) {
    var loading = document.getElementById('loading');
    if (!loading) return;
    fatalShown = true;
    loading.classList.remove('hidden');
    loading.innerHTML =
      '<p>' + escapeHtmlSafe(msg) + '</p>' +
      '<button id="fatalRetry" class="fatal-retry">Reload</button>';
    var btn = document.getElementById('fatalRetry');
    if (btn) btn.addEventListener('click', function () { location.reload(); });
  }
  window.addEventListener('error', function (e) {
    if (booted) { console.warn('ScoutPaw error', e && e.message); return; }
    if (fatalShown) return;
    var detail = (e && e.message) ? e.message : 'Unknown error';
    if (e && e.filename) detail += ' (' + String(e.filename).split('/').pop() + ':' + e.lineno + ')';
    fatalError('ScoutPaw hit a problem: ' + detail);
  });
  window.addEventListener('unhandledrejection', function (e) {
    if (booted) { console.warn('ScoutPaw rejection', e && e.reason); return; }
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
  // ?local in the URL runs on this browser's storage instead of the shared
  // database -- for testing without touching live data (or while it's down).
  var forceLocal = /[?&]local\b/.test(location.search);
  var supabaseReady = !forceLocal && SUPABASE_URL.indexOf('YOUR_SUPABASE') === -1 && SUPABASE_ANON_KEY.indexOf('YOUR_SUPABASE') === -1;
  // Explicit columns: the public may not read every column (see migration_3.sql).
  var STATION_COLS = 'id,lat,lng,name,description,type,animals,photos,created_by,created_at,food_last_refill,water_last_refill,food_refill_count,water_refill_count,exists_confirmations,missing_reporters,needs,adopted_by,adopted_at';
  var REPORT_COLS = 'id,lat,lng,description,photo,status,created_at';

  var STATIONS_KEY = 'scoutpaw:stations:v1';
  var PREFS_KEY = 'scoutpaw:prefs:v1';
  var DAY_MS = 86400000;
  var DEFAULT_CENTER_LATLNG = [44.05, 20.9]; // Serbia -- Leaflet uses [lat, lng]
  var DEFAULT_ZOOM = 7.2;

  /* One line-icon set (lucide paths, plus a drawn bowl), 1.5 stroke, sized by CSS. */
  var ICON_PATHS = {
    water: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>',
    food: '<path d="M3 11h18a9 7 0 0 1-18 0Z"/><path d="M8.5 7.5c.6-1.2 1.9-1.2 2.5 0s1.9 1.2 2.5 0"/>',
    cats: '<path d="M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3-9-7.56c0-1.25.5-2.4 1-3.44 0 0-1.89-6.42-.5-7 1.39-.58 4.72.23 6.5 2.23A9.04 9.04 0 0 1 12 5Z"/><path d="M8 14v.5"/><path d="M16 14v.5"/><path d="M11.25 16.25h1.5L12 17l-.75-.75Z"/>',
    dogs: '<path d="M10 5.172C10 3.782 8.423 2.679 6.5 3c-2.823.47-4.113 6.006-4 7 .08.703 1.725 1.722 3.656 1 1.261-.472 1.96-1.45 2.344-2.5"/><path d="M14.267 5.172c0-1.39 1.577-2.493 3.5-2.172 2.823.47 4.113 6.006 4 7-.08.703-1.725 1.722-3.656 1-1.261-.472-1.855-1.45-2.239-2.5"/><path d="M8 14v.5"/><path d="M16 14v.5"/><path d="M11.25 16.25h1.5L12 17l-.75-.75Z"/><path d="M4.42 11.247A13.152 13.152 0 0 0 4 14.556C4 18.728 7.582 21 12 21s8-2.272 8-6.444c0-1.061-.162-2.2-.493-3.309m-9.243-6.082A8.801 8.801 0 0 1 12 5c.78 0 1.5.108 2.161.306"/>',
    birds: '<path d="M16 7h.01"/><path d="M3.4 18H12a8 8 0 0 0 8-8V7a4 4 0 0 0-7.28-2.3L2 20"/><path d="m20 7 2 .5-2 .5"/><path d="M10 18v3"/><path d="M14 17.75V21"/><path d="M7 18a6 6 0 0 0 3.84-10.61"/>',
    other: '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
    heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
    nav: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
    cross: '<path d="M11 2a2 2 0 0 0-2 2v5H4a2 2 0 0 0-2 2v2c0 1.1.9 2 2 2h5v5c0 1.1.9 2 2 2h2a2 2 0 0 0 2-2v-5h5a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2h-5V4a2 2 0 0 0-2-2h-2z"/>',
    camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
    undo: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
    home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    bed: '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'
  };
  function icon(name, cls) {
    return '<svg class="ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (ICON_PATHS[name] || '') + '</svg>';
  }
  var REASON_KEYS = ['empty', 'broken', 'removed', 'unsafe', 'other'];
  var NEED_DEFS = [
    { k: 'bowl', icon: 'food', labelKey: 'needBowl' },
    { k: 'shelter', icon: 'home', labelKey: 'needShelter' },
    { k: 'blanket', icon: 'bed', labelKey: 'needBlanket' },
    { k: 'volunteer', icon: 'user', labelKey: 'needVolunteer' }
  ];

  /* ---------------- I18N ---------------- */
  var I18N = {
    en: {
      appTagline: "Water and food stations for street animals",
      onboardTitle: "Keep the bowls full for street animals near you",
      onboardDesc: "Neighbors put out water and food for stray cats and dogs. This map shows where, and how recently someone refilled them.",
      onboardCta: "Open the map",
      searchPlaceholder: "Search an address",
      locateMe: 'My location',
      soundToggle: 'Toggle sound',
      addStation: 'Add station',
      locating: "Finding the address",
      tapMapHint: "Drag the pin to adjust it, or press and hold anywhere on the map",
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
      nicknamePh: "e.g. Ana",
      location: 'Location',
      submit: 'Save station',
      saveChanges: 'Save changes',
      close: 'Close', edit: 'Edit',
      addedFood: 'Added food', addedWater: 'Added water',
      stillHere: 'Still here', reportMissing: 'Report missing',
      foodHealth: 'Food', waterHealth: 'Water',
      lastRefill: 'Last refill', never: 'never', today: "today",
      daysAgo: '{n}d ago',
      addedBy: 'Added by', aNeighbor: 'a neighbor',
      filtersLabel: 'Filters',
      filterNeedsRefill: 'Needs refill', filterNearMe: 'Near me', filterFlagged: 'Show flagged',
      statsStations: 'stations', statsHealthy: 'healthy',
      statsRefillsWeek: 'refills this week', statsVolunteers: 'volunteers',
      emptyTitle: "No stations in this area yet",
      emptyBody: "Know a bowl nearby? Add it",
      flaggedNotice: "Several neighbors reported this station may be gone. If you can see it, tap Still here.",
      toastStationAdded: "Station added",
      toastRefill: 'Marked as refilled',
      toastStill: "Thanks for checking",
      toastReported: "Reported. Thanks for keeping the map accurate",
      toastSaved: 'Changes saved',
      errorSaving: "Couldn’t save. Check your connection and try again",
      errorLoading: "Couldn’t load stations",
      retry: 'Retry',
      geoDenied: "Location access is off for this site",
      searchNoResults: 'No results',
      loading: "Loading the map",
      loadingSlow: "This is taking longer than usual",
      selectTypeError: 'Choose water, food, or both',
      communityStats: 'Community stats',
      statsHealthyPct: 'of stations are healthy',
      statsTotalLine: '{n} stations on the map',
      statsRefillLine: '{n} refills logged this week',
      statsVolunteerLine: '{n} people have pitched in',
      simplifiedNote: "Counted from the stations on this shared map right now.",
      loadingShort: "Loading",
      fieldNeeds: 'What would help (optional)',
      needBowl: 'Bowl', needShelter: 'Shelter', needBlanket: 'Bedding', needVolunteer: 'Regular helper',
      photoAdd: 'Add photo', photoTooBig: 'Photo is too large (max 5MB)',
      photoUploadError: 'Could not upload one of the photos',
      photoHint: "Photos are made smaller before upload.",
      filterHasNeeds: 'Could use help', filterMine: 'My stations', filterReports: 'Animal reports',
      adoptStation: 'Adopt this station', unadoptStation: 'Stop adopting',
      adoptedBy: 'Adopted by {name}', adoptedByYou: 'You adopted this station',
      toastAdopted: "You adopted this station", toastUnadopted: 'Adoption removed',
      toastAdoptReminder: "{n} of your adopted stations need a refill: {names}",
      activityTitle: 'Activity', activityEmpty: 'No activity yet',
      eventCreated: '{actor} added this station',
      eventFoodRefill: '{actor} added food',
      eventWaterRefill: '{actor} added water',
      eventConfirmed: '{actor} confirmed it\u2019s still here',
      eventReportedMissing: '{actor} reported it missing',
      eventAdopted: '{actor} adopted this station',
      eventUnadopted: '{actor} stopped adopting',
      urgentTitle: 'Needs help most', urgentEmpty: "Every station was refilled recently",
      reportAnimal: 'Report injured/sick animal',
      reportFieldDesc: 'What did you see?',
      reportDescPh: 'e.g. Limping cat near the market, looked hurt',
      reportFieldContact: 'Your contact (optional)',
      reportContactPh: "Phone or nickname. Only the map admins can see it",
      reportSubmit: 'Submit report',
      toastReportSubmitted: "Report sent. Thank you for looking out",
      reportRescueNote: 'If this is urgent, please also contact your local shelter or animal control directly.',
      markResolved: 'Mark resolved', toastReportResolved: 'Marked as resolved',
      reportNoDesc: 'No description provided',
      exportData: 'Export data (CSV)', exportedToast: 'CSV downloaded',
      weatherFreezing: "Freezing tonight. Water may ice over, so check nearby stations if you can",
      weatherHeat: "Heatwave today. Stations may run dry faster",
      settingsTitle: 'Settings',
      settingsNicknameHint: "Shown next to anything you add or update.",
      settingsTheme: 'Appearance', settingsThemeLight: 'Light', settingsThemeDark: 'Dark',
      settingsColorblind: 'Color blind mode', settingsColorblindHint: "Uses blue and orange for station health instead of green and red.",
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
      tipMine: "Stations you added or helped with",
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
      credibilityConfirmations: "Seen by {n} neighbors",
      credibilityConfirmationsZero: "No one has confirmed it yet",
      reliabilityVerified: "Confirmed", reliabilityUnverified: "Not confirmed yet", reliabilityFlagged: "Reported missing",
      reportReasonPrompt: "What’s wrong with it?",
      reasonEmpty: 'Empty', reasonBroken: 'Broken', reasonRemoved: 'Removed', reasonUnsafe: 'Unsafe', reasonOther: 'Other',
      reportReasonCancel: 'Cancel',
      photoViewAria: 'View photo larger',
      navGoogleMaps: 'Google Maps', navAppleMaps: 'Apple Maps', navDirections: 'Directions',
      filterTypeBoth: 'Both', tipTypeBoth: 'Only stations with both water and food',
      filterRecentlyAdded: 'Recently added', tipRecentlyAdded: 'Stations added in the last 7 days',
      clearFilters: 'Clear filters', tipClearFilters: 'Reset all filters',
      legendTitle: "The ring shows how full a station is",
      legendHealthy: "Refilled recently",
      legendAttention: "Running low",
      legendRefill: "Needs a refill",
      legendFlagged: "Reported as possibly gone",
      legendVerify: "Passing by one? Refill it or tap Still here. No account needed.",
      aboutScoutPaw: 'About ScoutPaw',
      impactTitle: "So far",
      impactStations: 'Stations', impactMembers: "Contributors",
      impactRefills: "Refills logged",
      backendDown: "Can’t reach the shared map right now",
      popupAddHere: "Add a station here",
      popupReportHere: "Report an injured animal",
      stationFallback: "Station",
      lastRefillWhen: "Last refill {when}",
      revisionsTitle: "Edit history",
      revisionsEmpty: "No edits yet",
      revisionBefore: "Before {actor}’s edit",
      revisionRestore: "Restore",
      toastRestored: "Earlier version restored",
      eventEdited: "{actor} edited the details",
      eventReverted: "{actor} restored an earlier version",
      adoptTaken: "Someone else has adopted this station",
      statsHealthTitle: "Station health right now",
      statsGood: "Refilled recently",
      statsWarn: "Running low",
      statsBad: "Needs a refill",
      statsPillStations: "stations",
      statsPillHealthy: "healthy",
      localModeNote: "Local test mode: data stays in this browser"
    },
    sr: {
      appTagline: "Stanice sa vodom i hranom za ulične životinje",
      onboardTitle: "Neka posude za ulične životinje oko tebe budu pune",
      onboardDesc: "Komšije ostavljaju vodu i hranu za ulične mačke i pse. Mapa pokazuje gde, i kad ih je neko poslednji put dopunio.",
      onboardCta: "Otvori mapu",
      searchPlaceholder: "Pretraži adresu",
      locateMe: 'Moja lokacija',
      soundToggle: 'Uklju\u010di/isklju\u010di zvuk',
      addStation: 'Dodaj stanicu',
      locating: "Tražim adresu",
      tapMapHint: "Prevuci pin da ga pomeriš, ili pritisni i drži bilo gde na mapi",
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
      nicknamePh: "npr. Ana",
      location: 'Lokacija',
      submit: 'Sa\u010duvaj stanicu',
      saveChanges: 'Sa\u010duvaj izmene',
      close: 'Zatvori', edit: 'Izmeni',
      addedFood: 'Dodata hrana', addedWater: 'Dodata voda',
      stillHere: 'Jo\u0161 uvek postoji', reportMissing: 'Prijavi da ne postoji',
      foodHealth: 'Hrana', waterHealth: 'Voda',
      lastRefill: 'Poslednje punjenje', never: 'nikad', today: "danas",
      daysAgo: 'pre {n}d',
      addedBy: 'Dodao/la', aNeighbor: 'kom\u0161ija/kom\u0161inica',
      filtersLabel: 'Filteri',
      filterNeedsRefill: 'Treba napuniti', filterNearMe: 'U blizini', filterFlagged: 'Prika\u017ei prijavljene',
      statsStations: 'stanica', statsHealthy: 'zdravih',
      statsRefillsWeek: 'punjenja ove nedelje', statsVolunteers: 'volontera',
      emptyTitle: "U ovoj oblasti još nema stanica",
      emptyBody: "Znaš za posudu u blizini? Dodaj je",
      flaggedNotice: "Više komšija je prijavilo da ova stanica možda više ne postoji. Ako je vidiš, dodirni Još uvek postoji.",
      toastStationAdded: "Stanica je dodata",
      toastRefill: 'Ozna\u010deno kao dopunjeno',
      toastStill: "Hvala na proveri",
      toastReported: "Prijavljeno. Hvala što čuvaš tačnost mape",
      toastSaved: 'Izmene su sa\u010duvane',
      errorSaving: "Čuvanje nije uspelo. Proveri konekciju i pokušaj ponovo",
      errorLoading: "Učitavanje stanica nije uspelo",
      retry: 'Poku\u0161aj ponovo',
      geoDenied: "Pristup lokaciji je isključen za ovaj sajt",
      searchNoResults: 'Nema rezultata',
      loading: "Učitavam mapu",
      loadingSlow: "Ovo traje duže nego obično",
      selectTypeError: 'Izaberi vodu, hranu ili oboje',
      communityStats: 'Statistika zajednice',
      statsHealthyPct: 'stanica je zdravo',
      statsTotalLine: '{n} stanica na mapi',
      statsRefillLine: '{n} punjenja zabele\u017eeno ove nedelje',
      statsVolunteerLine: '{n} ljudi je pomoglo',
      simplifiedNote: "Izračunato iz stanica koje su trenutno na mapi.",
      loadingShort: "Učitavanje",
      fieldNeeds: '\u0160ta bi pomoglo (opciono)',
      needBowl: 'Posuda', needShelter: 'Zaklon', needBlanket: 'Prostirka', needVolunteer: 'Redovni volonter',
      photoAdd: 'Dodaj fotografiju', photoTooBig: 'Fotografija je prevelika (maks 5MB)',
      photoUploadError: 'Nije uspelo otpremanje jedne fotografije',
      photoHint: "Fotografije se smanjuju pre otpremanja.",
      filterHasNeeds: 'Treba pomo\u0107', filterMine: 'Moje stanice', filterReports: 'Prijave \u017eivotinja',
      adoptStation: 'Usvoji ovu stanicu', unadoptStation: 'Prestani da usvaja\u0161',
      adoptedBy: 'Usvojio/la {name}', adoptedByYou: 'Ti si usvojio/la ovu stanicu',
      toastAdopted: "Usvojio/la si ovu stanicu", toastUnadopted: 'Usvajanje uklonjeno',
      toastAdoptReminder: "{n} tvojih usvojenih stanica treba dopuniti: {names}",
      activityTitle: 'Aktivnost', activityEmpty: 'Jo\u0161 nema aktivnosti',
      eventCreated: '{actor} je dodao/la ovu stanicu',
      eventFoodRefill: '{actor} je dodao/la hranu',
      eventWaterRefill: '{actor} je dodao/la vodu',
      eventConfirmed: '{actor} je potvrdio/la da je jo\u0161 tu',
      eventReportedMissing: '{actor} je prijavio/la da ne postoji',
      eventAdopted: '{actor} je usvojio/la ovu stanicu',
      eventUnadopted: '{actor} je prestao/la da usvaja',
      urgentTitle: 'Kojima najvi\u0161e treba pomo\u0107', urgentEmpty: "Sve stanice su nedavno dopunjene",
      reportAnimal: 'Prijavi povre\u0111enu/bolesnu \u017eivotinju',
      reportFieldDesc: '\u0160ta si video/la?',
      reportDescPh: 'npr. Ma\u010dka \u0161epa kod pijace, izgleda povre\u0111eno',
      reportFieldContact: 'Tvoj kontakt (opciono)',
      reportContactPh: "Telefon ili nadimak. Vide ga samo administratori mape",
      reportSubmit: 'Po\u0161alji prijavu',
      toastReportSubmitted: "Prijava poslata. Hvala što paziš",
      reportRescueNote: 'Ako je hitno, kontaktiraj i lokalno skloni\u0161te ili slu\u017ebu za \u017eivotinje.',
      markResolved: 'Ozna\u010di kao re\u0161eno', toastReportResolved: 'Ozna\u010deno kao re\u0161eno',
      reportNoDesc: 'Nema opisa',
      exportData: 'Izvezi podatke (CSV)', exportedToast: 'CSV preuzet',
      weatherFreezing: "Večeras mraz. Voda može da se zaledi, proveri obližnje stanice ako možeš",
      weatherHeat: "Danas vrućina. Stanice se brže prazne",
      settingsTitle: 'Pode\u0161avanja',
      settingsNicknameHint: "Prikazuje se pored svega što dodaš ili izmeniš.",
      settingsTheme: 'Izgled', settingsThemeLight: 'Svetli', settingsThemeDark: 'Tamni',
      settingsColorblind: 'Re\u017eim za daltoniste', settingsColorblindHint: "Koristi plavu i narandžastu za zdravlje stanice umesto zelene i crvene.",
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
      credibilityConfirmations: "Videlo je {n} komšija",
      credibilityConfirmationsZero: "Još niko nije potvrdio",
      reliabilityVerified: "Potvrđeno", reliabilityUnverified: "Još nije potvrđeno", reliabilityFlagged: "Prijavljeno da ne postoji",
      reportReasonPrompt: "Šta nije u redu?",
      reasonEmpty: 'Prazno', reasonBroken: 'Polomljeno', reasonRemoved: 'Uklonjeno', reasonUnsafe: 'Nebezbedno', reasonOther: 'Ostalo',
      reportReasonCancel: 'Otka\u017ei',
      photoViewAria: 'Prika\u017ei fotografiju uve\u0107ano',
      navGoogleMaps: 'Google Maps', navAppleMaps: 'Apple Maps', navDirections: 'Pravac',
      filterTypeBoth: 'Oboje', tipTypeBoth: 'Samo stanice sa vodom i hranom',
      filterRecentlyAdded: 'Nedavno dodato', tipRecentlyAdded: 'Stanice dodate u poslednjih 7 dana',
      clearFilters: 'Ukloni filtere', tipClearFilters: 'Resetuj sve filtere',
      legendTitle: "Prsten pokazuje koliko je stanica puna",
      legendHealthy: "Nedavno dopunjeno",
      legendAttention: "Pri kraju",
      legendRefill: "Treba dopuniti",
      legendFlagged: "Prijavljeno da možda ne postoji",
      legendVerify: "Prolaziš pored jedne? Dopuni je ili dodirni Još uvek postoji. Nalog nije potreban.",
      aboutScoutPaw: 'O ScoutPaw-u',
      impactTitle: "Do sada",
      impactStations: 'Stanica', impactMembers: "Doprinosioci",
      impactRefills: "Zabeleženih dopuna",
      backendDown: "Zajednička mapa trenutno nije dostupna",
      popupAddHere: "Dodaj stanicu ovde",
      popupReportHere: "Prijavi povređenu životinju",
      stationFallback: "Stanica",
      lastRefillWhen: "Poslednja dopuna {when}",
      revisionsTitle: "Istorija izmena",
      revisionsEmpty: "Još nema izmena",
      revisionBefore: "Pre izmene korisnika {actor}",
      revisionRestore: "Vrati",
      toastRestored: "Vraćena ranija verzija",
      eventEdited: "{actor} je izmenio/la podatke",
      eventReverted: "{actor} je vratio/la raniju verziju",
      adoptTaken: "Neko drugi je već usvojio ovu stanicu",
      statsHealthTitle: "Zdravlje stanica trenutno",
      statsGood: "Nedavno dopunjeno",
      statsWarn: "Pri kraju",
      statsBad: "Treba dopuniti",
      statsPillStations: "stanica",
      statsPillHealthy: "zdravo",
      localModeNote: "Lokalni test režim: podaci ostaju u ovom pregledaču"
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
    myAdoptions: [],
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
    needs: 'needs'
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
      if ((k === 'foodLastRefill' || k === 'waterLastRefill') && typeof v === 'number') v = new Date(v).toISOString();
      row[FIELD_MAP[k]] = v;
    });
    return row;
  }
  // The fields an edit may change, and that edit history stores.
  function snapshotOf(s) {
    return { name: s.name || '', description: s.description || '', type: s.type,
      animals: (s.animals || []).slice(), needs: (s.needs || []).slice(), photos: (s.photos || []).slice() };
  }

  /* Data interface (both backends):
       load() insert(payload) refill(id, 'food'|'water') confirm(id)
       reportMissing(id, reason) adopt(id) unadopt(id) edit(id, fields)
       revisions(id) revert(revisionId)
     Every method that changes a station resolves to the updated station. */
  function sbHeaders(extra) {
    return Object.assign({ apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, extra || {});
  }
  async function sbFetch(path, opts) {
    var res = await fetch(SUPABASE_URL + '/rest/v1/' + path, Object.assign({ headers: sbHeaders() }, opts || {}));
    var text = await res.text();
    if (!res.ok) {
      var err = new Error('Supabase ' + res.status + ': ' + text);
      err.status = res.status; err.body = text;
      throw err;
    }
    return text ? JSON.parse(text) : null;
  }
  async function rpcStation(name, args) {
    return rowToStation(await sbFetch('rpc/' + name, { method: 'POST', body: JSON.stringify(args) }));
  }

  var SupabaseDB = {
    async load() {
      var rows = await sbFetch('stations?select=' + STATION_COLS + '&order=created_at.asc');
      return rows.map(rowToStation);
    },
    async insert(payload) {
      var rows = await sbFetch('stations?select=' + STATION_COLS, {
        method: 'POST', headers: sbHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify(stationToRow(payload))
      });
      return rowToStation(rows[0]);
    },
    refill: function (id, kind) { return rpcStation('refill_station', { p_id: id, p_kind: kind, p_actor: state.nickname }); },
    confirm: function (id) { return rpcStation('confirm_station', { p_id: id, p_actor: state.nickname }); },
    reportMissing: function (id, reason) {
      return rpcStation('report_station_missing', { p_id: id, p_device: state.deviceId, p_reason: reason || '', p_actor: state.nickname });
    },
    adopt: function (id) { return rpcStation('adopt_station', { p_id: id, p_device: state.deviceId, p_actor: state.nickname }); },
    unadopt: function (id) { return rpcStation('unadopt_station', { p_id: id, p_device: state.deviceId, p_actor: state.nickname }); },
    edit: function (id, f) {
      return rpcStation('edit_station', { p_id: id, p_name: f.name, p_description: f.description, p_type: f.type,
        p_animals: f.animals, p_needs: f.needs, p_photos: f.photos, p_actor: state.nickname });
    },
    async revisions(id) {
      var rows = await sbFetch('station_revisions?select=id,snapshot,actor,created_at&station_id=eq.' + encodeURIComponent(id) + '&order=created_at.desc&limit=10');
      return rows.map(function (r) { return { id: r.id, snapshot: r.snapshot || {}, actor: r.actor || '', createdAt: Date.parse(r.created_at) }; });
    },
    revert: function (revId) { return rpcStation('revert_station', { p_revision: revId, p_actor: state.nickname }); }
  };

  /* Single-browser backend: ?local, or no Supabase configured. Mirrors the
     server functions in migration_3.sql, including the event log and history. */
  function makeBlobDB(getFn, setFn) {
    async function getJSON(key, fallback) {
      try { var raw = await getFn(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
    }
    function loadList() { return getJSON(STATIONS_KEY, []); }
    function saveList(list) { return setFn(STATIONS_KEY, JSON.stringify(list)); }
    async function mutate(id, fn) {
      var list = await loadList();
      var updated = null;
      list = list.map(function (s) {
        if (s.id !== id) return s;
        updated = fn(Object.assign({}, s));
        return updated;
      });
      if (!updated) throw new Error('station not found');
      await saveList(list);
      return updated;
    }
    async function addRevision(s) {
      var key = 'scoutpaw:revisions:' + s.id;
      var revs = await getJSON(key, []);
      revs.unshift({ id: 'rv_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8), stationId: s.id,
        snapshot: snapshotOf(s), actor: state.nickname, createdAt: Date.now() });
      await setFn(key, JSON.stringify(revs.slice(0, 20)));
    }
    async function logged(id, type, detail, promise) {
      var s = await promise;
      await EventsDB.log(id, type, state.nickname, detail);
      return s;
    }
    return {
      load: loadList,
      async insert(payload) {
        var now = Date.now();
        var station = Object.assign({
          id: 'st_' + now + '_' + Math.random().toString(36).slice(2, 8),
          createdAt: now, foodRefillCount: 0, waterRefillCount: 0, existsConfirmations: 0, missingReporters: [], needs: [], adoptedBy: ''
        }, payload);
        var list = await loadList();
        list.push(station);
        await saveList(list);
        return station;
      },
      refill: function (id, kind) {
        return logged(id, kind + '_refill', '', mutate(id, function (s) {
          s[kind + 'LastRefill'] = Date.now();
          s[kind + 'RefillCount'] = (s[kind + 'RefillCount'] || 0) + 1;
          return s;
        }));
      },
      confirm: function (id) {
        return logged(id, 'confirmed', '', mutate(id, function (s) {
          s.existsConfirmations = (s.existsConfirmations || 0) + 1; s.missingReporters = []; return s;
        }));
      },
      reportMissing: function (id, reason) {
        return logged(id, 'reported_missing', reason, mutate(id, function (s) {
          var r = (s.missingReporters || []).slice();
          if (r.indexOf(state.deviceId) === -1) r.push(state.deviceId);
          s.missingReporters = r; return s;
        }));
      },
      adopt: function (id) {
        return logged(id, 'adopted', '', mutate(id, function (s) {
          if (s.adoptedBy && s.adoptedDevice && s.adoptedDevice !== state.deviceId) throw new Error('already adopted');
          s.adoptedBy = state.nickname; s.adoptedAt = Date.now(); s.adoptedDevice = state.deviceId; return s;
        }));
      },
      unadopt: function (id) {
        return logged(id, 'unadopted', '', mutate(id, function (s) {
          if (s.adoptedDevice && s.adoptedDevice !== state.deviceId) throw new Error('not your adoption');
          s.adoptedBy = ''; s.adoptedAt = null; s.adoptedDevice = ''; return s;
        }));
      },
      async edit(id, f) {
        var current = (await loadList()).filter(function (s) { return s.id === id; })[0];
        if (!current) throw new Error('station not found');
        await addRevision(current);
        return logged(id, 'edited', '', mutate(id, function (s) { return Object.assign(s, snapshotOf(f)); }));
      },
      revisions: function (id) { return getJSON('scoutpaw:revisions:' + id, []); },
      async revert(revId) {
        var list = await loadList();
        for (var i = 0; i < list.length; i++) {
          var revs = await getJSON('scoutpaw:revisions:' + list[i].id, []);
          var rev = revs.filter(function (r) { return r.id === revId; })[0];
          if (!rev) continue;
          await addRevision(list[i]);
          return logged(list[i].id, 'reverted', '', mutate(list[i].id, function (s) { return Object.assign(s, rev.snapshot); }));
        }
        throw new Error('revision not found');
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
     With Supabase, the server functions write every action's event; the
     client only logs 'created'. Locally, every event is written here. */
  var EventsDB = {
    async log(stationId, type, actor, detail) {
      if (supabaseReady) {
        try {
          await fetch(SUPABASE_URL + '/rest/v1/station_events', {
            method: 'POST', headers: sbHeaders(),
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
          var rows = await sbFetch('station_events?select=type,actor,detail,created_at&station_id=eq.' + encodeURIComponent(stationId) + '&order=created_at.desc&limit=8');
          return rows.map(function (r) { return { type: r.type, actor: r.actor, detail: r.detail || '', createdAt: Date.parse(r.created_at) }; });
        } catch (e) { return []; }
      }
      try { return JSON.parse(localStorage.getItem('scoutpaw:events:' + stationId) || '[]'); } catch (e) { return []; }
    }
  };

  /* ---------------- ANIMAL REPORTS (injured/sick sightings) ----------------
     The contact field is write-only for the public: it's never read back. */
  function rowToReport(r) {
    return { id: r.id, lat: r.lat, lng: r.lng, description: r.description, photo: r.photo, createdAt: Date.parse(r.created_at) };
  }
  var REPORTS_KEY = 'scoutpaw:reports:v1';
  var ReportsDB = {
    async insert(payload) {
      if (!supabaseReady) {
        var list = JSON.parse(localStorage.getItem(REPORTS_KEY) || '[]');
        var row = Object.assign({ id: 'rp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8), status: 'open', createdAt: Date.now() }, payload);
        list.push(row);
        localStorage.setItem(REPORTS_KEY, JSON.stringify(list));
        return row;
      }
      var rows = await sbFetch('animal_reports?select=' + REPORT_COLS, {
        method: 'POST', headers: sbHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify({ lat: payload.lat, lng: payload.lng, description: payload.description, photo: payload.photo || '', contact: payload.contact || '' })
      });
      return rowToReport(rows[0]);
    },
    async loadOpen() {
      if (!supabaseReady) {
        return JSON.parse(localStorage.getItem(REPORTS_KEY) || '[]').filter(function (r) { return r.status !== 'resolved'; });
      }
      try {
        var rows = await sbFetch('animal_reports?select=' + REPORT_COLS + '&status=eq.open&order=created_at.desc');
        return rows.map(rowToReport);
      } catch (e) { return []; }
    },
    async resolve(id) {
      if (!supabaseReady) {
        var list = JSON.parse(localStorage.getItem(REPORTS_KEY) || '[]');
        list.forEach(function (r) { if (r.id === id) r.status = 'resolved'; });
        localStorage.setItem(REPORTS_KEY, JSON.stringify(list));
        return;
      }
      await sbFetch('rpc/resolve_animal_report', { method: 'POST', body: JSON.stringify({ p_id: id }) });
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
  /* Three tiers everywhere (markers, bars, lists): easy to tell apart at a
     glance. The status word still uses five steps for nuance. */
  function markerTier(pct) {
    if (pct >= 65) return 'good';
    if (pct >= 30) return 'warn';
    return 'bad';
  }
  function tierVar(tier) { return 'var(--h-' + tier + ')'; }
  function healthColor(pct) { return tierVar(markerTier(pct)); }

  /* The signature: a ring around the station that fills with its health,
     like the level in a bowl. size: '' (map), 'lg' (station sheet). */
  function glyphHtml(type) {
    if (type === 'both') return '<span class="glyph pair">' + icon('food') + icon('water') + '</span>';
    return '<span class="glyph">' + icon(type === 'water' ? 'water' : 'food') + '</span>';
  }
  function ringSvg(pct) {
    return '<svg class="ring" viewBox="0 0 36 36" aria-hidden="true">' +
      '<circle class="track" cx="18" cy="18" r="16"/>' +
      (pct > 0 ? '<circle class="level" cx="18" cy="18" r="16" pathLength="100" stroke-dasharray="' + Math.max(pct, 3) + ' 100"/>' : '') +
    '</svg>';
  }
  function markerHtml(s, size) {
    var flagged = isFlagged(s);
    var pct = flagged ? 0 : worstHealth(s);
    var cls = flagged ? 'flagged' : markerTier(pct);
    return '<div class="st-marker ' + cls + (size ? ' ' + size : '') + '">' + ringSvg(pct) + glyphHtml(s.type) + '</div>';
  }
  function healthStatusKey(pct) {
    if (pct >= 85) return 'statusFresh';
    if (pct >= 65) return 'statusGood';
    if (pct >= 45) return 'statusAttention';
    if (pct >= 20) return 'statusNeedsRefill';
    return 'statusEmpty';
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
  /* OSM tiles, toned down in CSS (style.css, .leaflet-tile-pane) so the
     streets stay calm and the station rings carry the color. Dark mode
     inverts them. shortcut: OSM's public tile server is for light use only;
     move to a dedicated tile provider if ScoutPaw gets real traffic. */
  var map, tileLayer;
  function setBasemap() {
    if (tileLayer) return;
    tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    }).addTo(map);
  }
  try {
    map = L.map('map', {
      center: DEFAULT_CENTER_LATLNG,
      zoom: DEFAULT_ZOOM,
      zoomControl: false,
      doubleClickZoom: false
    });
    L.control.zoom({ position: 'topright' }).addTo(map);
    setBasemap();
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
        showCoverageOnHover: false,
        // The cluster's ring shows what share of the stations inside are healthy.
        iconCreateFunction: function (cluster) {
          var children = cluster.getAllChildMarkers();
          var count = children.length;
          var good = children.filter(function (m) { return m.options.tier === 'good'; }).length;
          var size = count < 10 ? 40 : count < 50 ? 44 : 52;
          return L.divIcon({
            html: '<div class="st-cluster">' + ringSvg(Math.round(100 * good / count)) + '<span>' + count + '</span></div>',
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

  /* ---------------- APPEARANCE (theme / color blind mode) ---------------- */
  function applyTheme(mode) {
    if (mode !== 'dark') mode = 'light';
    document.documentElement.setAttribute('data-theme', mode);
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

    var pinIcon = L.divIcon({
      html: '<div class="drop-pin"><svg viewBox="0 0 32 40" aria-hidden="true"><path d="M16 39s13-12.4 13-23A13 13 0 0 0 3 16c0 10.6 13 23 13 23Z" fill="currentColor" stroke="#fff" stroke-width="2"/><circle cx="16" cy="16" r="5" fill="#fff"/></svg></div>',
      className: 'pp-marker-icon', iconSize: [32, 40], iconAnchor: [16, 39]
    });
    state.tempMarker = L.marker([lat, lng], { icon: pinIcon, draggable: true, autoPan: true }).addTo(map);
    // Fine-tune the spot by dragging the pin; the popup and address follow it.
    state.tempMarker.on('dragend', function () {
      var ll = state.tempMarker.getLatLng();
      activateAddPin(ll.lat, ll.lng);
    });

    var thisPin = state.tempMarker;
    L.popup({ closeButton: true, offset: [0, -36], className: 'pp-popup', autoPan: true })
      .on('remove', function () {
        // Closing the popup clears its pin, unless a newer pin already replaced it.
        if (state.tempMarker === thisPin) { thisPin.remove(); state.tempMarker = null; }
      })
      .setLatLng([lat, lng])
      .setContent(
        '<div class="pp-popup-inner">' +
          '<div class="pp-popup-addr" id="popupAddr">' + t('locating') + '</div>' +
          '<div class="pp-popup-actions">' +
            '<button class="primary" id="popupAddBtn">' + icon('plus', 'sm') + t('popupAddHere') + '</button>' +
            '<button id="popupReportBtn">' + icon('cross', 'sm') + t('popupReportHere') + '</button>' +
          '</div>' +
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
      '<div class="locationcaption">' + icon('pin', 'sm') + '<span id="locCaption">' + loc[0].toFixed(5) + ', ' + loc[1].toFixed(5) + '</span></div>' +
      '<div class="field"><label for="fName">' + t('fieldName') + '</label>' +
        '<input type="text" id="fName" maxlength="120" placeholder="' + t('fieldNamePh') + '" value="' + (existing ? escapeAttr(existing.name) : '') + '"></div>' +
      '<div class="field"><label for="fDesc">' + t('fieldDescription') + '</label>' +
        '<textarea id="fDesc" maxlength="1000" placeholder="' + t('fieldDescriptionPh') + '">' + (existing ? escapeHtml(existing.description) : '') + '</textarea></div>' +
      '<div class="field"><label>' + t('fieldType') + '</label>' +
        '<div class="optionrow" id="typeRow">' +
          option('water', icon('water'), t('typeWater')) +
          option('food', icon('food'), t('typeFood')) +
          option('both', icon('food') + icon('water'), t('typeBoth')) +
        '</div></div>' +
      '<div class="field"><label>' + t('fieldAnimals') + '</label>' +
        '<div class="optionrow four" id="animalRow">' +
          animalOpt('cats', icon('cats'), t('animalCats')) +
          animalOpt('dogs', icon('dogs'), t('animalDogs')) +
          animalOpt('birds', icon('birds'), t('animalBirds')) +
          animalOpt('other', icon('other'), t('animalOther')) +
        '</div></div>' +
      '<div class="field"><label>' + t('fieldNeeds') + '</label>' +
        '<div class="optionrow four" id="needsRow">' +
          NEED_DEFS.map(function (d) { return needOpt(d.k, icon(d.icon), t(d.labelKey)); }).join('') +
        '</div></div>' +
      '<div class="field"><label>' + t('fieldPhotos') + '</label>' +
        '<div class="photoupload" id="formPhotoRow"></div>' +
        '<div class="hint">' + t('photoHint') + '</div></div>' +
      '<div class="field"><label for="fNick">' + t('fieldNickname') + '</label>' +
        '<input type="text" id="fNick" maxlength="60" placeholder="' + t('nicknamePh') + '" value="' + escapeAttr(state.nickname) + '"></div>' +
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
        setOn(el, !!formAnimals[v]);
      });
    });
    document.getElementById('needsRow').querySelectorAll('.option').forEach(function (el) {
      el.addEventListener('click', function () {
        var v = el.getAttribute('data-v');
        formNeeds[v] = !formNeeds[v];
        setOn(el, !!formNeeds[v]);
      });
    });
    renderPhotoSlots('formPhotoRow', formPhotoFiles, formPhotoPreviews);
    document.getElementById('formSubmit').addEventListener('click', function () { submitForm(existing, loc); });
  }

  function optionBtn(v, iconHtml, label, on) {
    return '<button type="button" class="option' + (on ? ' on' : '') + '" data-v="' + v + '" aria-pressed="' + !!on + '">' + iconHtml + '<span>' + label + '</span></button>';
  }
  function setOn(el, on) { el.classList.toggle('on', on); el.setAttribute('aria-pressed', String(on)); }
  function option(v, iconHtml, label) { return optionBtn(v, iconHtml, label, false); }
  function animalOpt(v, iconHtml, label) { return optionBtn(v, iconHtml, label, formAnimals[v]); }
  function needOpt(v, iconHtml, label) { return optionBtn(v, iconHtml, label, formNeeds[v]); }
  function updateTypeOptions() {
    document.getElementById('typeRow').querySelectorAll('.option').forEach(function (el) {
      setOn(el, el.getAttribute('data-v') === formTypeSel);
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
        (preview ? '<img src="' + escapeAttr(preview) + '" alt="">' : icon('camera') + '<span>' + t('photoAdd') + '</span>') +
        '<input type="file" accept="image/*" data-i="' + i + '" aria-label="' + escapeAttr(t('photoAdd')) + '">' +
        (preview ? '<button type="button" class="rm" data-i="' + i + '" aria-label="' + escapeAttr(t('close')) + '">' + icon('x') + '</button>' : '') +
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
    if (cap) cap.textContent = addr;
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
        var updated = await DB.edit(existing.id, {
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
      // Keep the sheet open so nothing typed is lost; the person can retry.
      console.warn(e);
      toast(t('errorSaving'));
      submitBtn.disabled = false;
      submitBtn.classList.remove('busy');
      return;
    }
    submitBtn.disabled = false;
    submitBtn.classList.remove('busy');
    closeSheet('form');
    if (state.tempMarker) { state.tempMarker.remove(); state.tempMarker = null; }
    renderMarkers();
    renderStatsPill();
    if (existing) openDetail(updated);
  }

  document.getElementById('addBtnText').textContent = t('addStation');

  /* ---------------- STATION DETAIL ---------------- */
  function isFlagged(s) { return (s.missingReporters || []).length >= 5; }
  function stationName(s) { return s.name || t('stationFallback'); }
  // Only show images from http(s) or inline image data -- photos are user-supplied.
  function safeImg(u) { return /^(https?:\/\/|data:image\/)/i.test(u || '') ? u : ''; }

  function openDetail(station) {
    document.getElementById('detailTitle').textContent = stationName(station);
    renderDetailBody(station);
    openSheet('detail');
  }

  function lastRefillOf(s) {
    var times = [];
    if (s.type !== 'water' && s.foodLastRefill) times.push(s.foodLastRefill);
    if (s.type !== 'food' && s.waterLastRefill) times.push(s.waterLastRefill);
    return times.length ? Math.max.apply(null, times) : null;
  }

  function renderDetailBody(s) {
    var body = document.getElementById('detailBody');
    body.setAttribute('data-station-id', s.id);
    var flagged = isFlagged(s);
    var worst = worstHealth(s);

    // 1. The level card: the ring, one status word, when it was last refilled.
    var levels = '';
    if (s.type !== 'water') levels += healthBlock(t('foodHealth'), s.foodLastRefill);
    if (s.type !== 'food') levels += healthBlock(t('waterHealth'), s.waterLastRefill);
    var levelCard =
      '<div class="levelcard">' + markerHtml(s, 'lg') +
        '<div class="levelcard-main">' +
          '<div class="levelcard-status">' + (flagged ? t('reliabilityFlagged') : t(healthStatusKey(worst))) + '</div>' +
          '<div class="levelcard-meta">' + t('lastRefillWhen', { when: fmtSince(lastRefillOf(s)) }) + '</div>' +
        '</div>' +
      '</div>';

    // 2. The main action: refill. Then the two quieter ones.
    var refill = '<div class="refillrow">';
    if (s.type !== 'water') refill += '<button class="primarybtn" data-act="food">' + icon('food') + t('addedFood') + '</button>';
    if (s.type !== 'food') refill += '<button class="primarybtn" data-act="water">' + icon('water') + t('addedWater') + '</button>';
    refill += '</div>';
    var sub =
      '<div class="subactions" id="stillMissingRow">' +
        '<button class="quietbtn" data-act="still">' + icon('check', 'sm') + t('stillHere') + '</button>' +
        '<button class="quietbtn danger" id="reportMissingBtn">' + icon('flag', 'sm') + t('reportMissing') + '</button>' +
      '</div><div id="reasonPickerHost"></div>';

    // 3. What it is.
    var tags = (s.animals || []).map(function (a) {
      return '<span class="tag">' + icon(a) + t('animal' + capitalize(a)) + '</span>';
    }).join('') + (s.needs || []).map(function (k) {
      var def = NEED_DEFS.filter(function (d) { return d.k === k; })[0];
      return def ? '<span class="tag need">' + icon(def.icon) + t(def.labelKey) + '</span>' : '';
    }).join('');
    var photos = (s.photos || []).map(safeImg).filter(Boolean);
    var photosHtml = photos.length ? '<div class="photos">' + photos.map(function (p, i) {
      return '<button type="button" class="photothumb" data-i="' + i + '" aria-label="' + t('photoViewAria') + '">' +
        '<img src="' + escapeAttr(p) + '" alt="" loading="lazy" onerror="this.closest(\'.photothumb\').style.display=\'none\'">' +
      '</button>';
    }).join('') + '</div>' : '';

    var n = s.existsConfirmations || 0;
    var credDot = flagged ? 'var(--h-bad)' : (n > 0 ? 'var(--h-good)' : 'var(--flagged)');
    var cred = '<div class="metarow"><span class="statusdot" style="background:' + credDot + '"></span>' +
      escapeHtml(n > 0 ? t('credibilityConfirmations', { n: n }) : t('credibilityConfirmationsZero')) + '</div>';
    var adopt = '';
    var isAdopted = !!(s.adoptedBy || s.adoptedAt);
    var mine = state.myAdoptions.indexOf(s.id) !== -1;
    if (isAdopted) {
      adopt = '<div class="metarow">' + icon('heart') + (mine ? t('adoptedByYou') : t('adoptedBy', { name: escapeHtml(s.adoptedBy || t('aNeighbor')) })) + '</div>';
    }

    var gmaps = 'https://www.google.com/maps/dir/?api=1&destination=' + s.lat + ',' + s.lng;
    var amaps = 'https://maps.apple.com/?daddr=' + s.lat + ',' + s.lng;
    var nav = '<div class="navrow">' +
      '<a class="navbtn" href="' + gmaps + '" target="_blank" rel="noopener noreferrer">' + icon('nav') + t('navGoogleMaps') + '</a>' +
      '<a class="navbtn" href="' + amaps + '" target="_blank" rel="noopener noreferrer">' + icon('nav') + t('navAppleMaps') + '</a>' +
    '</div>';

    // Someone else's adoption can't be changed from here (enforced server-side too).
    var adoptBtn = (isAdopted && !mine) ? '' :
      '<button class="secondarybtn" id="adoptBtn" style="margin-top:12px">' + icon('heart') + (isAdopted ? t('unadoptStation') : t('adoptStation')) + '</button>';

    body.innerHTML =
      '<div class="section">' +
        (flagged ? '<div class="flagnotice">' + t('flaggedNotice') + '</div>' : '') +
        levelCard +
        '<div class="levels">' + levels + '</div>' +
      '</div>' +
      '<div class="section">' + refill + sub + '</div>' +
      '<div class="section">' +
        (tags ? '<div class="tagrow">' + tags + '</div>' : '') +
        (s.description ? '<p class="detail-desc">' + escapeHtml(s.description) + '</p>' : '') +
        photosHtml + cred + adopt +
        '<div style="margin-top:16px">' + nav + '</div>' + adoptBtn +
      '</div>' +
      '<div class="section"><h3 class="section-title">' + t('activityTitle') + '</h3>' +
        '<div class="eventlist" id="stationEventList"><div class="skeleton-row"></div><div class="skeleton-row"></div></div></div>' +
      '<div class="section"><h3 class="section-title">' + t('revisionsTitle') + '</h3>' +
        '<div class="revlist" id="stationRevList"><div class="skeleton-row"></div></div></div>' +
      '<div class="metafoot"><span>' + t('addedBy') + ' ' + escapeHtml(s.createdBy || t('aNeighbor')) + '</span>' +
        '<button class="linkbtn" id="editStationBtn">' + t('edit') + '</button></div>';

    body.querySelectorAll('[data-act]').forEach(function (el) {
      el.addEventListener('click', function () { handleStationAction(s.id, el.getAttribute('data-act'), '', el); });
    });
    body.querySelectorAll('.photothumb').forEach(function (el) {
      el.addEventListener('click', function () { openLightbox(photos, parseInt(el.getAttribute('data-i'), 10)); });
    });
    document.getElementById('reportMissingBtn').addEventListener('click', function () {
      document.getElementById('stillMissingRow').style.display = 'none';
      var host = document.getElementById('reasonPickerHost');
      host.innerHTML = renderReasonPicker();
      var chosen = null;
      var submitBtn = host.querySelector('#reasonSubmitBtn');
      host.querySelectorAll('.option').forEach(function (opt) {
        opt.addEventListener('click', function () {
          host.querySelectorAll('.option').forEach(function (o) { setOn(o, false); });
          setOn(opt, true);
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
        handleStationAction(s.id, 'missing', chosen, submitBtn);
      });
    });
    document.getElementById('editStationBtn').addEventListener('click', function () {
      closeSheet('detail');
      openForm(s, [s.lat, s.lng]);
    });
    var adoptEl = document.getElementById('adoptBtn');
    if (adoptEl) adoptEl.addEventListener('click', function () {
      handleStationAction(s.id, isAdopted ? 'unadopt' : 'adopt', '', adoptEl);
    });

    EventsDB.list(s.id).then(function (events) {
      if (body.getAttribute('data-station-id') !== s.id) return;
      var list = document.getElementById('stationEventList');
      if (!list) return;
      if (!events.length) { list.innerHTML = '<div class="eventempty">' + t('activityEmpty') + '</div>'; return; }
      list.innerHTML = events.map(function (ev) {
        var text = capitalize(t('event' + capitalize(camel(ev.type)), { actor: ev.actor || t('aNeighbor') }));
        if (ev.detail && REASON_KEYS.indexOf(ev.detail) !== -1) text += ' (' + t('reason' + capitalize(ev.detail)) + ')';
        return '<div class="eventrow"><span>' + escapeHtml(text) + '</span><span class="evwhen">' + fmtEventTime(ev.createdAt) + '</span></div>';
      }).join('');
    });
    renderRevisions(s);
  }

  /* Edit history: each row is the version as it was before someone's edit.
     Restoring is itself saved as a new version, so nothing is ever lost. */
  var FIELD_KEYS = { name: 'fieldName', description: 'fieldDescription', type: 'fieldType', animals: 'fieldAnimals', needs: 'fieldNeeds', photos: 'fieldPhotos' };
  function changedFields(before, after) {
    return Object.keys(FIELD_KEYS).filter(function (k) {
      return JSON.stringify(before[k] || (k === 'name' || k === 'description' || k === 'type' ? '' : [])) !==
             JSON.stringify(after[k] || (k === 'name' || k === 'description' || k === 'type' ? '' : []));
    });
  }
  function fieldLabel(k) { return t(FIELD_KEYS[k]).replace(/\s*\(.*\)$/, '').toLowerCase(); }
  function renderRevisions(s) {
    var body = document.getElementById('detailBody');
    DB.revisions(s.id).then(function (revs) {
      if (body.getAttribute('data-station-id') !== s.id) return;
      var host = document.getElementById('stationRevList');
      if (!host) return;
      if (!revs.length) { host.innerHTML = '<div class="eventempty">' + t('revisionsEmpty') + '</div>'; return; }
      // revs are newest first; the version after rev[i] is rev[i-1], or the current station.
      host.innerHTML = revs.map(function (r, i) {
        var after = i === 0 ? snapshotOf(s) : revs[i - 1].snapshot;
        var fields = changedFields(r.snapshot, after).map(fieldLabel).join(', ');
        return '<div class="revrow"><div class="revtext"><b>' + escapeHtml(t('revisionBefore', { actor: r.actor || t('aNeighbor') })) + '</b>' +
            (fields ? '<div>' + escapeHtml(fields) + '</div>' : '') + '</div>' +
          '<span class="evwhen">' + fmtEventTime(r.createdAt) + '</span>' +
          '<button class="quietbtn" data-rev="' + escapeAttr(String(r.id)) + '">' + icon('undo', 'sm') + t('revisionRestore') + '</button></div>';
      }).join('');
      host.querySelectorAll('[data-rev]').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          var revId = btn.getAttribute('data-rev');
          btn.classList.add('busy');
          try {
            var updated = await DB.revert(/^\d+$/.test(revId) ? Number(revId) : revId);
            replaceStation(updated);
            toast(t('toastRestored'));
            document.getElementById('detailTitle').textContent = stationName(updated);
            renderDetailBody(updated);
            renderMarkers();
          } catch (e) {
            console.warn(e);
            btn.classList.remove('busy');
            toast(t('errorSaving'));
          }
        });
      });
    }).catch(function () {
      var host = document.getElementById('stationRevList');
      if (host) host.innerHTML = '<div class="eventempty">' + t('revisionsEmpty') + '</div>';
    });
  }

  function healthBlock(label, lastRefill) {
    var pct = computeHealth(lastRefill);
    return '<div class="healthblock">' +
      '<div class="hlabel"><span><b>' + label + '</b><span class="pct">' + pct + '%</span></span><span>' + fmtSince(lastRefill) + '</span></div>' +
      '<div class="healthbar"><div class="fill" style="width:' + pct + '%; background:' + healthColor(pct) + '"></div></div>' +
    '</div>';
  }

  /* ---------------- REASONED MISSING REPORT ---------------- */
  function renderReasonPicker() {
    return '<div class="reasonpicker">' +
      '<div class="reasonprompt">' + t('reportReasonPrompt') + '</div>' +
      '<div class="optionrow">' +
        REASON_KEYS.map(function (k) { return optionBtn(k, '', t('reason' + capitalize(k)), false); }).join('') +
      '</div>' +
      '<div class="reasonbtns">' +
        '<button class="secondarybtn" id="reasonCancelBtn">' + t('reportReasonCancel') + '</button>' +
        '<button class="primarybtn" id="reasonSubmitBtn" disabled>' + t('reportSubmit') + '</button>' +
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

  /* ---------------- STATION ACTIONS ---------------- */
  function replaceStation(updated) {
    state.stations = state.stations.map(function (s) { return s.id === updated.id ? updated : s; });
  }
  async function handleStationAction(id, act, reason, btn) {
    if (btn) { if (btn.classList.contains('busy')) return; btn.classList.add('busy'); }
    var updated;
    try {
      if (act === 'food' || act === 'water') updated = await DB.refill(id, act);
      else if (act === 'still') updated = await DB.confirm(id);
      else if (act === 'missing') updated = await DB.reportMissing(id, reason);
      else if (act === 'adopt') updated = await DB.adopt(id);
      else if (act === 'unadopt') updated = await DB.unadopt(id);
      else return;
    } catch (e) {
      console.warn(e);
      if (btn) btn.classList.remove('busy');
      var msg = String((e && (e.body || e.message)) || '');
      toast(/already adopted|not your adoption/.test(msg) ? t('adoptTaken') : t('errorSaving'));
      return;
    }
    replaceStation(updated);

    var prefs = await loadPrefs();
    if (prefs.myStationIds.indexOf(id) === -1) prefs.myStationIds.push(id);
    if (act === 'adopt' && prefs.myAdoptions.indexOf(id) === -1) prefs.myAdoptions.push(id);
    if (act === 'unadopt') prefs.myAdoptions = prefs.myAdoptions.filter(function (x) { return x !== id; });
    await savePrefs(prefs);
    state.myStationIds = prefs.myStationIds;
    state.myAdoptions = prefs.myAdoptions;

    if (act === 'food' || act === 'water') { toast(t('toastRefill')); playSound('refill'); }
    if (act === 'still') { toast(t('toastStill')); playSound('confirm'); }
    if (act === 'missing') toast(t('toastReported'));
    if (act === 'adopt') toast(t('toastAdopted'));
    if (act === 'unadopt') toast(t('toastUnadopted'));

    if (document.getElementById('detailBody').getAttribute('data-station-id') === id) renderDetailBody(updated);
    renderMarkers();
    renderStatsPill();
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
      var tier = isFlagged(s) ? 'flagged' : markerTier(worstHealth(s));
      var divIcon = L.divIcon({ html: markerHtml(s), className: 'pp-marker-icon', iconSize: [36, 36], iconAnchor: [18, 18] });
      var marker = L.marker([s.lat, s.lng], { icon: divIcon, tier: tier, title: stationName(s), keyboard: true });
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
      var reportIcon = L.divIcon({ html: '<div class="report-pin">' + icon('cross') + '</div>', className: 'pp-marker-icon', iconSize: [30, 30], iconAnchor: [15, 15] });
      var marker = L.marker([r.lat, r.lng], { icon: reportIcon, title: t('reportAnimal') }).addTo(map);
      marker.on('click', function () { openReportPopup(r, marker); });
      state.reportMarkers.push(marker);
    });
  }
  function openReportPopup(r, marker) {
    var photo = safeImg(r.photo);
    L.popup({ closeButton: true, className: 'pp-popup', autoPan: true })
      .setLatLng(marker.getLatLng())
      .setContent(
        '<div class="report-popup">' +
          '<p>' + escapeHtml(r.description || t('reportNoDesc')) + '</p>' +
          (photo ? '<img src="' + escapeAttr(photo) + '" alt="">' : '') +
          '<div class="when">' + fmtEventTime(r.createdAt) + '</div>' +
          '<button class="primarybtn" id="reportResolveBtn">' + icon('check', 'sm') + t('markResolved') + '</button>' +
        '</div>'
      ).openOn(map);
    setTimeout(function () {
      var btn = document.getElementById('reportResolveBtn');
      if (!btn) return;
      btn.addEventListener('click', async function () {
        btn.classList.add('busy');
        try { await ReportsDB.resolve(r.id); }
        catch (e) { console.warn(e); btn.classList.remove('busy'); toast(t('errorSaving')); return; }
        map.closePopup();
        renderReportMarkers();
        toast(t('toastReportResolved'));
      });
    }, 0);
  }


  /* ---------------- STATS ---------------- */
  function computeStats() {
    var list = state.stations.filter(function (s) { return !isFlagged(s); });
    var tiers = { good: 0, warn: 0, bad: 0 };
    var refillsWeek = 0, refillsTotal = 0, contributors = {}, now = Date.now();
    list.forEach(function (s) {
      tiers[markerTier(worstHealth(s))]++;
      if (s.createdBy) contributors[s.createdBy] = true;
      if (s.foodLastRefill && now - s.foodLastRefill < 7 * DAY_MS) refillsWeek++;
      if (s.waterLastRefill && now - s.waterLastRefill < 7 * DAY_MS) refillsWeek++;
      refillsTotal += (s.foodRefillCount || 0) + (s.waterRefillCount || 0);
    });
    var total = list.length;
    return {
      total: total, tiers: tiers,
      healthyPct: total ? Math.round(100 * tiers.good / total) : 0,
      refillsWeek: refillsWeek, refillsTotal: refillsTotal,
      volunteers: Object.keys(contributors).length
    };
  }

  function renderStatsPill() {
    var st = computeStats();
    document.getElementById('statsPill').innerHTML =
      '<span><b>' + st.total + '</b> ' + t('statsPillStations') + '</span>' +
      '<span class="sep" aria-hidden="true"></span>' +
      '<span class="healthy-part"><b>' + st.healthyPct + '%</b> ' + t('statsPillHealthy') + '</span>';
  }
  function figure(n, label) {
    return '<div class="figure"><div class="figure-num">' + n.toLocaleString(state.lang === 'sr' ? 'sr-Latn' : 'en') + '</div><div class="figure-label">' + label + '</div></div>';
  }
  document.getElementById('statsPill').addEventListener('click', function () {
    var st = computeStats();
    var share = function (k) { return st.total ? (100 * st.tiers[k] / st.total) : 0; };
    document.getElementById('statsTitleText').textContent = t('communityStats');
    document.getElementById('statsBody').innerHTML =
      '<div class="section">' +
        '<h3 class="section-title">' + t('impactTitle') + '</h3>' +
        '<div class="figures">' +
          figure(st.total, t('impactStations')) + figure(st.volunteers, t('impactMembers')) + figure(st.refillsTotal, t('impactRefills')) +
        '</div>' +
        '<h3 class="section-title">' + t('statsHealthTitle') + '</h3>' +
        '<div class="sharebar">' + ['good', 'warn', 'bad'].map(function (k) {
          return '<span style="width:' + share(k) + '%; background:' + tierVar(k) + '"></span>';
        }).join('') + '</div>' +
        '<div class="sharelegend">' +
          ['good', 'warn', 'bad'].map(function (k) {
            return '<span><i class="statusdot" style="background:' + tierVar(k) + '"></i>' + t('stats' + capitalize(k)) + ' <b class="pct">' + st.tiers[k] + '</b></span>';
          }).join('') +
        '</div>' +
        '<p class="stats-note">' + t('statsRefillLine', { n: st.refillsWeek }) + '. ' + t('simplifiedNote') + '</p>' +
      '</div>' +
      '<div class="section stack">' +
        '<button class="secondarybtn" id="exportCsvBtn">' + t('exportData') + '</button>' +
        '<button class="secondarybtn" id="aboutBtn">' + t('aboutScoutPaw') + '</button>' +
      '</div>';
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
    // Station names are user text: stop spreadsheets from running them as formulas.
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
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
    { k: 'water', labelKey: 'typeWater', tipKey: 'tipWater' },
    { k: 'food', labelKey: 'typeFood', tipKey: 'tipFood' },
    { k: 'typeBoth', labelKey: 'filterTypeBoth', tipKey: 'tipTypeBoth' },
    { k: 'cats', labelKey: 'animalCats', tipKey: 'tipCats' },
    { k: 'dogs', labelKey: 'animalDogs', tipKey: 'tipDogs' },
    { k: 'birds', labelKey: 'animalBirds', tipKey: 'tipBirds' },
    { k: 'needsRefill', labelKey: 'filterNeedsRefill', tipKey: 'tipNeedsRefill' },
    { k: 'hasNeeds', labelKey: 'filterHasNeeds', tipKey: 'tipHasNeeds' },
    { k: 'recentlyAdded', labelKey: 'filterRecentlyAdded', tipKey: 'tipRecentlyAdded' },
    { k: 'nearMe', labelKey: 'filterNearMe', tipKey: 'tipNearMe' },
    { k: 'mine', labelKey: 'filterMine', tipKey: 'tipMine' },
    { k: 'showFlagged', labelKey: 'filterFlagged', tipKey: 'tipShowFlagged' },
    { k: 'showReports', labelKey: 'filterReports', tipKey: 'tipShowReports' }
  ];
  function anyFilterActive() {
    return FILTER_DEFS.some(function (f) { return state.filters[f.k]; });
  }
  // A mouse wheel scrolls the single chip row sideways.
  document.getElementById('filters').addEventListener('wheel', function (e) {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { this.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });
  function renderFilters() {
    var host = document.getElementById('filters');
    host.innerHTML = FILTER_DEFS.map(function (f) {
      var active = state.filters[f.k] ? ' active' : '';
      return '<button class="chip' + active + '" data-k="' + f.k + '" aria-pressed="' + !!state.filters[f.k] + '" data-tip="' + escapeAttr(t(f.tipKey)) + '">' + t(f.labelKey) + '</button>';
    }).join('') + (anyFilterActive() ? '<button class="chip chip-clear" id="clearFiltersChip">' + t('clearFilters') + '</button>' : '');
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

  /* ---------------- LANGUAGE (switched in Settings) ---------------- */
  function applyStaticText() {
    searchInput.placeholder = t('searchPlaceholder');
    document.getElementById('locateBtn').setAttribute('aria-label', t('locateMe'));
    document.getElementById('addBtnText').textContent = t('addStation');
    document.getElementById('emptyTitle').textContent = t('emptyTitle');
    document.getElementById('emptyBody').textContent = t('emptyBody');
    document.getElementById('emptyHintCtaText').textContent = t('addStation');
    document.getElementById('loadingText').textContent = t('loading');
    document.getElementById('onboardTitle').textContent = t('onboardTitle');
    document.getElementById('onboardDesc').textContent = t('onboardDesc');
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
    document.getElementById('backendBannerText').textContent = t('backendDown');
    document.getElementById('backendRetry').textContent = t('retry');
    document.getElementById('settingsBtn').setAttribute('aria-label', t('settingsTitle'));
    document.getElementById('statsPill').setAttribute('aria-label', t('communityStats'));
    searchInput.setAttribute('aria-label', t('searchPlaceholder'));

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
  function pillOpt(v, label, active) { return optionBtn(v, '', label, active); }
  async function renderSettingsBody() {
    var prefs = await loadPrefs();
    document.getElementById('settingsTitleText').textContent = t('settingsTitle');
    var body = document.getElementById('settingsBody');
    body.innerHTML =
      '<div class="field"><label for="setNickname">' + t('fieldNickname') + '</label>' +
        '<input type="text" id="setNickname" maxlength="60" placeholder="' + t('nicknamePh') + '" value="' + escapeAttr(state.nickname) + '">' +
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
        renderMarkers();
        renderStatsPill();
        renderSettingsBody();
      });
    });
    document.getElementById('soundRow').querySelectorAll('.option').forEach(function (el) {
      el.addEventListener('click', async function () {
        var v = el.getAttribute('data-v') === 'on';
        state.soundOn = v;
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
      var dist = state.userLoc ? (haversineKm(state.userLoc, [s.lat, s.lng]).toFixed(1) + ' km') : '';
      var name = s.name || (s.type === 'water' ? t('typeWater') : s.type === 'food' ? t('typeFood') : t('typeBoth'));
      return '<button class="urgentrow" data-id="' + escapeAttr(s.id) + '">' + markerHtml(s) +
        '<div class="upinfo"><div class="upname">' + escapeHtml(name) + '</div>' +
        '<div class="upmeta">' + t('lastRefillWhen', { when: fmtSince(lastRefillOf(s)) }) + (dist ? ' · ' + dist : '') + '</div></div>' +
        '<span class="uppct">' + pct + '%</span>' +
      '</button>';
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
      '<div class="locationcaption">' + icon('pin', 'sm') + '<span>' + latlng[0].toFixed(5) + ', ' + latlng[1].toFixed(5) + '</span></div>' +
      '<div class="field"><label for="rDesc">' + t('reportFieldDesc') + '</label>' +
        '<textarea id="rDesc" maxlength="1000" placeholder="' + t('reportDescPh') + '"></textarea></div>' +
      '<div class="field"><label>' + t('fieldPhotos') + '</label>' +
        '<div class="photoupload" id="reportPhotoRow"></div></div>' +
      '<div class="field"><label for="rContact">' + t('reportFieldContact') + '</label>' +
        '<input type="text" id="rContact" maxlength="120" placeholder="' + t('reportContactPh') + '"></div>' +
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
    state.myAdoptions = prefs.myAdoptions || [];
    state.lang = prefs.lang || 'en';
    state.soundOn = typeof prefs.soundOn === 'boolean' ? prefs.soundOn : true;
    applyTheme(prefs.themeMode);
    applyColorblind(!!prefs.colorblindMode);
    document.documentElement.lang = state.lang;
    applyStaticText();
    wireTooltips();
    renderFilters();

    document.querySelectorAll('[data-legend]').forEach(function (el) {
      var k = el.getAttribute('data-legend');
      var pct = { good: 90, warn: 50, bad: 15, flagged: 0 }[k];
      el.innerHTML = '<div class="st-marker ' + k + '">' + ringSvg(pct) + glyphHtml('water') + '</div>';
    });

    var slowTimer = setTimeout(function () { document.getElementById('loadingText').textContent = t('loadingSlow'); }, 6000);
    await loadStations();
    clearTimeout(slowTimer);
    document.getElementById('loading').classList.add('hidden');
    booted = true;
    if (forceLocal) toast(t('localModeNote'));

    if (!prefs.hasOnboarded) {
      showOnboarding();
    }

    checkWeatherNudge();
    checkAdoptionReminders();

    // Keep health colors/percentages fresh without any user action.
    setInterval(function () { renderMarkers(); renderStatsPill(); }, 5 * 60 * 1000);
  }

  /* If the shared database can't be reached, say so where it stays visible
     and offer a retry, instead of showing an empty map as if it were real. */
  async function loadStations() {
    try {
      state.stations = await DB.load();
      document.getElementById('backendBanner').classList.remove('show');
    } catch (e) {
      console.warn(e);
      document.getElementById('backendBanner').classList.add('show');
    }
    renderMarkers();
    renderStatsPill();
  }
  document.getElementById('backendRetry').addEventListener('click', function () {
    var btn = this;
    btn.classList.add('busy');
    loadStations().then(function () { btn.classList.remove('busy'); });
  });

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
