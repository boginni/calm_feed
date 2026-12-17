// Calm Feed: default settings shared by every site adapter, the popup and the options page.
// Terms are matched case- and accent-insensitively on whole words.
// A term ending in * matches any word starting with it (e.g. "inflac*" -> inflação, inflacionário).

(function (root) {
  const CATEGORIES = [
    {
      id: 'politics',
      label: 'Politics',
      enabled: true,
      terms: [
        // Português
        'política', 'politica', 'político*', 'eleição', 'eleições', 'eleitoral', 'urna*', 'presidente',
        'governo', 'congresso', 'senado', 'senador*', 'câmara dos deputados', 'ministr*',
        'STF', 'supremo tribunal', 'deputad*', 'senadora*', 'vereador*', 'governador*', 'prefeit*', 'capitalismo', 'capitalista*', 'Estados Unidos', 'EUA', 'TSE', 'Planalto', 'impeachment', 'golpe', 'golpista*', 'anistia',
        '8 de janeiro', 'CPI', 'CPMI', 'PEC', 'esquerda', 'direita', 'extrema direita', 'extrema esquerda',
        'bolsonarista*', 'petista*', 'lulista*', 'comunismo', 'comunista*', 'socialismo', 'fascismo',
        'fascista*', 'conservador*', 'progressista*', 'partido', 'tarifaço', 'sanções', 'geopolítica',
        'Casa Branca', 'imigração', 'deportação', 'ditadura',
        // English
        'politics', 'political', 'politician*', 'election*', 'electoral', 'president', 'presidential',
        'government', 'congress', 'senate', 'senator*', 'parliament', 'white house', 'kremlin',
        'supreme court', 'democrat*', 'republican*', 'GOP', 'MAGA', 'left-wing', 'right-wing', 'far right',
        'far left', 'woke', 'capitalism', 'communism', 'socialism', 'fascism', 'fascist*', 'tariff*', 'sanctions',
        'geopolitic*', 'immigration', 'deportation*', 'dictator*', 'coup', 'Jan 6', 'January 6',
      ],
    },
    {
      id: 'leaders',
      label: 'Political figures',
      enabled: true,
      terms: [
        // Brasil
        'Lula', 'Bolsonaro', 'Alckmin', 'Haddad', 'Alexandre de Moraes', 'Xandão', 'Tarcísio', 'Janja',
        'Ciro Gomes', 'Marina Silva', 'Gleisi', 'Boulos', 'Nikolas Ferreira', 'Pablo Marçal', 'Flávio Dino',
        'Barroso', 'Gilmar Mendes', 'Zanin', 'Hugo Motta', 'Alcolumbre', 'Arthur Lira', 'Rodrigo Pacheco',
        'Zema', 'Ronaldo Caiado', 'Flávio Bolsonaro', 'Eduardo Bolsonaro', 'Michelle Bolsonaro', 'Carlos Bolsonaro', 'Sâmia Bomfim', 'Sâmia', 'Zanatta', 'Erika Hilton', 'Duda Salabert', 'Carla Zambelli', 'Zambelli', 'Marcel van Hattem', 'Kim Kataguiri', 'Ciro Nogueira', 'Damares', 'Sergio Moro', 'Dallagnol', 'Gustavo Gayer', 'Ratinho Júnior',
        // World
        'Trump', 'Biden', 'Kamala', 'JD Vance', 'Putin', 'Zelensky', 'Zelenskyy', 'Netanyahu', 'Xi Jinping',
        'Macron', 'Milei', 'Maduro', 'Kim Jong Un', 'Erdogan', 'Modi', 'Starmer', 'Orbán', 'Orban',
        'Khamenei', 'Le Pen', 'Meloni', 'Trudeau', 'Mark Carney', 'Sheinbaum', 'Gustavo Petro', 'Bukele',
        'Lavrov', 'RFK', 'Elon', 'Elon Musk', 'DOGE', 'Jensen Huang', 'Musk',
      ],
    },
    {
      id: 'economy',
      label: 'Economy & markets',
      enabled: true,
      terms: [
        // Português
        'economia', 'econômic*', 'economic*', 'inflação', 'inflac*', 'hiperinflação', 'recessão',
        'crise econômica', 'colapso econômico', 'crash da bolsa', 'bolsa de valores', 'ibovespa', 'dólar',
        'juros', 'Selic', 'Banco Central', 'Copom', 'PIB', 'desemprego', 'demissões', 'dívida pública',
        'imposto*', 'IOF', 'reforma tributária', 'calote', 'falência', 'câmbio', 'desindustrializ*', 'destruindo a indústria', 'quebradeira', 'quebrar o brasil',
        // English
        'economy', 'inflation', 'hyperinflation', 'recession', 'economic crisis', 'market crash',
        'stock market', 'stocks crash', 'interest rate*', 'Federal Reserve', 'the Fed', 'GDP',
        'unemployment', 'layoffs', 'national debt', 'debt ceiling', 'great depression', 'bankruptcy',
        'housing crash', 'bank run', 'crash', 'crashing', 'currency', 'yen', 'yuan', 'dedollarization', 'trade war', 'bubble burst*', 'AI bubble',
      ],
    },
    {
      id: 'war',
      label: 'War & conflicts',
      enabled: true,
      terms: [
        // Português
        'guerra', 'terceira guerra', 'nuclear', 'míssil', 'mísseis', 'bombardeio*', 'invasão', 'conflito',
        'terrorismo', 'terrorista*', 'tropas', 'militar*', 'Gaza', 'Israel', 'Hamas', 'Hezbollah', 'Ucrânia',
        'Rússia', 'Irã', 'OTAN',
        // English
        'war', 'world war', 'WW3', 'WWIII', 'missile*', 'airstrike*', 'bombing', 'invasion', 'conflict',
        'terrorism', 'terrorist*', 'troops', 'military', 'Ukraine', 'Russia', 'Iran', 'NATO',
      ],
    },
    {
      id: 'doom',
      label: 'Catastrophe & breaking news',
      enabled: true,
      terms: [
        // Português
        'colapso', 'fim do mundo', 'apocalipse', 'catástrofe', 'tragédia', 'crise', 'desastre', 'urgente',
        'plantão', 'últimas notícias', 'notícias', 'jornal', 'massacre', 'atentado', 'tiroteio', 'chacina',
        'pandemia', 'crise climática', 'terremoto', 'tsunami', 'escândalo', 'dias contados',
        // English
        'collapse', 'collapsing', 'end of the world', 'apocalypse', 'catastroph*', 'tragedy', 'crisis',
        'disaster', 'breaking news', 'breaking', 'news', 'massacre', 'mass shooting', 'pandemic',
        'climate crisis', 'earthquake', 'doomsday', 'scandal', 'trainwreck', 'testimony', 'cancelled the future', 'canceled the future',
      ],
    },
    {
      id: 'violence',
      label: 'Violence & fights',
      enabled: true,
      terms: [
        // Português
        'briga de rua', 'briga generalizada', 'porradaria', 'pancadaria', 'espancad*', 'espancamento', 'agressão',
        'agredid*', 'linchamento', 'linchad*', 'esfaquead*', 'baleado*', 'execução', 'executado*', 'assassinato',
        'assassinad*', 'homicídio', 'cenas fortes', 'imagens fortes', 'vídeo forte', 'luta de rua', 'briga na escola',
        'briga no ônibus', 'saiu no soco', 'tomou um soco', 'nocaute na rua',
        // English
        'street fight*', 'fight caught on camera', 'brawl*', 'beat up', 'beaten', 'beating', 'assault*', 'stabbing*',
        'stabbed', 'shooting', 'shot dead', 'murder*', 'lynch*', 'graphic video', 'graphic footage', 'viewer discretion',
        'knocked out cold', 'road rage', 'police brutality', 'fight compilation', 'hood fight*',
      ],
    },
    {
      id: 'aidoom',
      label: 'AI doom',
      enabled: true,
      terms: [
        // Português
        'IA vai substituir', 'IA vai acabar', 'IA vai roubar', 'fim dos programadores', 'fim da programação',
        'fim dos empregos', 'empregos vão acabar', 'perigo da IA', 'superinteligência', 'singularidade',
        'IA consciente', 'IA fora de controle', 'risco existencial',
        // English
        'AGI', 'superintelligence', 'ASI', 'AI doom*', 'p(doom)', 'AI apocalypse', 'AI takeover', 'AI will replace',
        'replaced by AI', 'AI is coming for', 'AI taking jobs', 'AI took my job', 'end of programming',
        'programmers are done', 'software engineers are done', 'AI 2027', 'existential risk', 'x-risk',
        'AI safety', 'misaligned', 'rogue AI', 'the singularity', 'job apocalypse', 'white-collar bloodbath',
      ],
    },
  ];

  // Channels filtered regardless of the video title. Matched by display name or @handle.
  const BLOCKED_CHANNELS = [
    // Brasil
    'Brasil Paralelo', 'MBL - Movimento Brasil Livre', 'Jovem Pan News', 'CNN Brasil', 'CNN Brasil Money',
    'GloboNews', 'g1', 'Band Jornalismo', 'SBT News', 'Record News', 'Jornal da Record', 'UOL',
    'Folha de S.Paulo', 'Estadão', 'O Globo', 'Metrópoles', 'Poder360', 'ICL Notícias', 'Meteoro Brasil',
    'TV 247', 'DCM TV', 'Revista Oeste', 'Gazeta do Povo', 'BBC News Brasil', 'DW Brasil', 'Nando Moura',
    'Paulo Kogos', 'Leandro Ruschel', 'Mídia NINJA', 'Jones Manoel', 'Tempero Drag', 'Henry Bugalho',
    'Professor HOC', 'Galãs Feios', 'Paulo Figueiredo Show', 'Reinaldo Azevedo', 'Marco Antonio Villa',
    'Plantão Brasil', 'InfoMoney', 'Rede TVT', 'Marcelo Marcengo', 'Carol Zoccoli', 'Brasil de Fato', 'Intercept Brasil', 'Opera Mundi', 'Diário do Centro do Mundo', 'Jornal da Band',
    // World
    'CNN', 'Fox News', 'MSNBC', 'BBC News', 'Sky News', 'Al Jazeera English', 'ABC News', 'CBS News',
    'NBC News', 'PBS NewsHour', 'DW News', 'FRANCE 24 English', 'Reuters', 'Associated Press',
    'Bloomberg Television', 'CNBC', 'CNBC Television', 'Fox Business', 'Yahoo Finance', 'The Young Turks',
    'Ben Shapiro', 'The Daily Wire', 'Tucker Carlson', 'Breaking Points', 'Piers Morgan Uncensored',
    'HasanAbi', 'The Majority Report w/ Sam Seder', 'NowThis Impact', 'TLDR News', 'TLDR News Global', 'TLDR News EU', 'TLDR News US', 'Times Radio', 'Chris Norlund',
    'Channel 4 News', 'LastWeekTonight', 'The Daily Show', 'Brian Tyler Cohen', 'MeidasTouch',
    'StevenCrowder', 'PragerU', 'Guardian News', 'Sky News Australia', 'GB News', 'Forbes Breaking News',
  ];

  // X accounts filtered whatever they post. The YouTube channel list above applies on X too
  // (names are compared without spaces, so "Jovem Pan News" also matches @JovemPanNews).
  const BLOCKED_X_ACCOUNTS = [
    // Brasil
    '@LulaOficial', '@jairbolsonaro', '@FlavioBolsonaro', '@BolsonaroSP', '@CarlosBolsonaro', '@nikolas_dm',
    '@CarlaZambelli38', '@Haddad_Fernando', '@g1', '@folha', '@Estadao', '@CNNBrasil', '@JovemPanNews',
    '@metropoles', '@choquei', '@UOLNoticias', '@bbcbrasil', '@GloboNews', '@Poder360', '@revistaoeste',
    '@gazetadopovo', '@midianinja', '@brasilparalelo', '@mblivre', '@ICLnoticias', '@BrasildeFato', '@Planalto',
    '@govbr', '@STF_oficial',
    // World
    '@realDonaldTrump', '@POTUS', '@WhiteHouse', '@elonmusk', '@JDVance', '@CNN', '@FoxNews', '@MSNBC',
    '@nytimes', '@washingtonpost', '@WSJ', '@Reuters', '@AP', '@BBCBreaking', '@BBCWorld', '@AJEnglish',
    '@SkyNews', '@guardian', '@TheEconomist', '@Bloomberg', '@business', '@CNBC', '@spectatorindex',
    '@disclosetv', '@visegrad24', '@Breaking911', '@BNONews', '@unusual_whales', '@zerohedge', '@WatcherGuru',
    '@KobeissiLetter', '@AutismCapital', '@MarioNawfal', '@cb_doge', '@libsoftiktok', '@TheRabbitHole84',
  ];

  // Phrases removed from the text before matching, to avoid false alarms.
  const ALLOW_PHRASES = [
    'god of war', 'star wars', 'war thunder', 'world of warships', 'warhammer', 'art of war',
    'civil war (marvel)', 'clash of clans', 'pokémon', 'minecraft', 'news of the world (queen)', 'crash bandicoot', 'crash team', 'ao vivo no', 'apocalypse now',
    'guerra de travesseiro', 'guerra de comida', 'israel & rodolffo', 'israel e rodolffo', 'partido alto',
    'breaking bad', 'breaking benjamin', 'breaking dawn', 'breakdance', 'golpe de mestre',
  ];

  // Instagram handles that differ from the YouTube names and X handles above (those apply there too).
  const BLOCKED_IG_ACCOUNTS = [
    '@portalg1', '@folhadespaulo', '@estadao', '@cnnbrasil', '@uolnoticias', '@jovempannews', '@metropoles',
    '@bbcbrasil', '@midianinja', '@choquei', '@cnn', '@bbcnews', '@nytimes', '@foxnews', '@washingtonpost', '@reuters',
  ];

  // Everything a protection level applies to: the topics above plus these.
  const EXTRA_SUBJECTS = [
    { id: 'ragebait', label: 'Rage bait', note: 'AI only, experimental' },
    { id: 'custom', label: 'Your own words' },
    { id: 'channels', label: 'Channels and accounts you filter' },
  ];
  const LEVELS = ['off', 'low', 'medium', 'high'];

  // What each preset sets every subject to. Anything not listed gets the preset's own level.
  const PRESETS = {
    low: { ragebait: 'off', aidoom: 'off' },
    medium: { ragebait: 'off' },
    high: {},
  };

  const DEFAULT_SETTINGS = {
    enabled: true,
    tier: 'medium', // 'low' | 'medium' | 'high' | 'custom' (levels set one by one in topicLevels)
    topicLevels: {}, // subject id -> 'off' | 'low' | 'medium' | 'high', only with tier 'custom'
    pausedUntil: 0,
    categories: {}, // id -> { enabled, terms }; empty means "use defaults"
    customTerms: [],
    blockedChannels: BLOCKED_CHANNELS,
    trustedChannels: [],
    allowPhrases: ALLOW_PHRASES,
    manualSubs: [], // channels treated as subscribed even if sync misses them
    musicSafe: true, // never filter things that look like music
    playlistsSafe: true, // playlists and mixes are almost always music
    hideNewsShelves: true, // "Breaking news" / "Top news" shelves on the home page
    hideShorts: false, // also blocks Shorts pages opened from a link
    hideCommunityPosts: false, // YouTube "Posts" / community posts, which YouTube won't let you hide
    focusMode: false, // YouTube shows only music; everything else gets a blue card
    filterWatchPage: true, // interstitial when opening a filtered video directly
    autoSyncSubs: true,
    debug: false, // outline every card with what Calm Feed read from it
    relayDebug: false, // settings show the relay's address and a button to ping it
    sites: { youtube: true, x: true, instagram: true },
    x: {
      blockedAccounts: BLOCKED_X_ACCOUNTS,
      trustedAccounts: [],
      manualFollows: [], // treated as followed even before Calm Feed sees you follow them
      hideTrends: true, // "What's happening", trends and news boxes
      holdUntilChecked: true, // with the AI on, every post waits behind "Checking…" until it is judged
    },
    instagram: {
      blockedAccounts: BLOCKED_IG_ACCOUNTS,
      trustedAccounts: [],
      manualFollows: [],
      holdUntilChecked: true, // like X: every post with a description waits until it is judged
    },
    ai: {
      enabled: true, // off: keywords and your lists decide alone
      scope: 'all', // 'all': every title is checked | 'flagged': only titles the keywords caught
      only: false, // filter with the AI alone: keyword lists stop filtering (your channel lists still apply)
      ragebait: false, // experimental: also filter what the AI thinks is rage bait (kept in step with its level)
      // Who is asked, in this order, each only when the one before can't answer: the Calm Feed service on this
      // computer (nothing leaves it), the Calm Feed relay (with your account), your own API key (from this browser).
      sources: { local: true, relay: true, own: false },
      // The local AI model's address: none until the user picks a detected AI host (or types another one's address).
      localUrl: '',
      // The relay's sources this account wants: PCs lending a GPU, and which AI APIs (null: all of them).
      relay: { hosts: true, apis: true, providers: null },
      // Your own API key: any OpenAI-compatible API, called from this browser. The key never leaves this device.
      own: { baseUrl: '', apiKey: '', model: '' },
    },
    // Your Calm Feed account, for the relay (phones, or any browser away from a PC running the service).
    cloud: {
      email: '',
      deviceName: '', // how this browser is listed in the dashboard; empty: "Chrome on Linux"
      relayUrl: '', // the relay's address; empty: the one published in Firestore (config/relay)
    },
  };

  const TIERS = {
    low: {
      label: 'Low',
      summary: 'A soft card with the title, channel and topic. One click shows the video.',
    },
    medium: {
      label: 'Medium',
      summary: 'Subscriptions and accounts you follow show a card with the title. Others only say who posted it.',
    },
    high: {
      label: 'High',
      summary: 'Filtered videos and posts vanish completely, subscriptions and follows included.',
    },
    custom: {
      label: 'Custom',
      summary: 'Your own level for each subject, set in the settings.',
    },
  };

  // Merge what is stored with the defaults, so new default fields and categories appear on upgrade.
  function resolveSettings(stored) {
    const s = Object.assign({}, DEFAULT_SETTINGS, stored || {});
    const cats = {};
    for (const c of CATEGORIES) {
      const own = (stored && stored.categories && stored.categories[c.id]) || {};
      cats[c.id] = {
        id: c.id,
        label: c.label,
        enabled: own.enabled !== undefined ? own.enabled : c.enabled,
        terms: Array.isArray(own.terms) ? own.terms : c.terms.slice(),
      };
    }
    s.categories = cats;
    s.ai = Object.assign({}, DEFAULT_SETTINGS.ai, (stored && stored.ai) || {});
    s.ai.own = Object.assign({}, DEFAULT_SETTINGS.ai.own, s.ai.own || {});
    s.ai.relay = Object.assign({}, DEFAULT_SETTINGS.ai.relay, s.ai.relay || {});
    // Earlier versions picked one judge (backend): it becomes the order above.
    const was = stored && stored.ai && stored.ai.backend;
    const migrated = was === 'own' ? { local: true, relay: false, own: true } : was ? { local: true, relay: true, own: false } : {};
    s.ai.sources = Object.assign({}, DEFAULT_SETTINGS.ai.sources, migrated, (stored && stored.ai && stored.ai.sources) || {});
    delete s.ai.backend;
    delete s.ai.service;
    delete s.ai.autoLoad;
    s.sites = Object.assign({}, DEFAULT_SETTINGS.sites, (stored && stored.sites) || {});
    s.x = Object.assign({}, DEFAULT_SETTINGS.x, (stored && stored.x) || {});
    s.instagram = Object.assign({}, DEFAULT_SETTINGS.instagram, (stored && stored.instagram) || {});
    s.cloud = Object.assign({}, DEFAULT_SETTINGS.cloud, (stored && stored.cloud) || {});
    if (!TIERS[s.tier] && s.tier !== 'custom') s.tier = 'medium';
    s.topicLevels = Object.assign({}, (stored && stored.topicLevels) || {});
    return s;
  }

  const SUBJECT_IDS = () => CATEGORIES.map((c) => c.id).concat(EXTRA_SUBJECTS.map((x) => x.id));

  // The level a preset gives a subject.
  function presetLevel(tier, id) {
    const p = PRESETS[tier] || PRESETS.medium;
    return p[id] || tier;
  }

  // How a subject is treated: 'off' | 'low' | 'medium' | 'high'. Topic switches (Words) and the rage-bait switch
  // can turn a subject off whatever the level says.
  function levelOf(s, id) {
    if (s.categories[id] && !s.categories[id].enabled) return 'off';
    if (id === 'ragebait' && !s.ai.ragebait) return 'off';
    if (!id) return s.tier === 'custom' ? 'medium' : s.tier;
    if (s.tier === 'custom') return LEVELS.includes(s.topicLevels[id]) ? s.topicLevels[id] : 'medium';
    const lv = presetLevel(s.tier, id);
    // Under a preset, a subject it leaves off but that you switched on yourself gets the preset's level.
    return lv === 'off' ? s.tier : lv;
  }

  // The patch that applies a preset: every topic on (or off, as the preset says) at the preset's level.
  // stored: what is in storage (settings), so topics whose terms you never edited keep following the defaults.
  function presetPatch(s, tier, stored) {
    const own = (stored && stored.categories) || {};
    const categories = {};
    for (const c of CATEGORIES) categories[c.id] = Object.assign({}, own[c.id], { enabled: presetLevel(tier, c.id) !== 'off' });
    return { tier, topicLevels: {}, categories, ai: Object.assign({}, s.ai, { ragebait: presetLevel(tier, 'ragebait') !== 'off' }) };
  }

  // The patch for one subject changed by hand. Becomes 'custom' unless every subject then matches a preset.
  function levelPatch(s, id, level, stored) {
    const own = (stored && stored.categories) || {};
    const levels = {};
    for (const x of SUBJECT_IDS()) levels[x] = levelOf(s, x);
    levels[id] = level;
    const categories = {};
    for (const c of CATEGORIES) categories[c.id] = Object.assign({}, own[c.id], { enabled: levels[c.id] !== 'off' });
    const ai = Object.assign({}, s.ai, { ragebait: levels.ragebait !== 'off' });
    const match = Object.keys(PRESETS).find((t) => SUBJECT_IDS().every((x) => levels[x] === presetLevel(t, x)));
    return match ? { tier: match, topicLevels: {}, categories, ai } : { tier: 'custom', topicLevels: levels, categories, ai };
  }

  // An address typed by hand: "192.168.0.5:8790" becomes "http://192.168.0.5:8790", without a trailing slash.
  function normalizeUrl(text, scheme) {
    let t = String(text || '').trim().replace(/\/+$/, '');
    if (!t) return '';
    if (!/^https?:\/\//i.test(t)) t = `${scheme || 'http'}://${t}`;
    return new URL(t).origin + new URL(t).pathname.replace(/\/+$/, '');
  }

  function isActive(s) {
    return !!s.enabled && !(s.pausedUntil && s.pausedUntil > Date.now());
  }

  function aiActive(s) {
    return !!s.ai.enabled;
  }

  function topicLabel(id) {
    if (id === 'custom') return 'Your words';
    if (id === 'ragebait') return 'Rage bait';
    if (id === 'channels') return 'Filtered channel';
    const c = CATEGORIES.find((x) => x.id === id);
    return c ? c.label : 'Potentially alarming';
  }

  root.CalmDefaults = {
    CATEGORIES, BLOCKED_CHANNELS, BLOCKED_X_ACCOUNTS, BLOCKED_IG_ACCOUNTS, ALLOW_PHRASES, DEFAULT_SETTINGS, TIERS,
    normalizeUrl, EXTRA_SUBJECTS, LEVELS, PRESETS, resolveSettings, isActive, aiActive, topicLabel, levelOf, presetLevel, presetPatch, levelPatch,
  };
})(globalThis);
