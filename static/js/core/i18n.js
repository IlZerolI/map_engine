/**
 * Internationalization (i18n) Module
 *
 * Provides translation dictionaries and locale detection.
 * Supports English (en), Spanish (es), French (fr), German (de),
 * Chinese (zh), Japanese (ja), and Arabic (ar).
 */

const SUPPORTED_LOCALES = ['en', 'es', 'fr', 'de', 'zh', 'ja', 'ar'];
const DEFAULT_LOCALE = 'en';

const translations = {
  en: {
    'nav.start': 'Start Navigation',
    'nav.stop': 'Stop Navigation',
    'nav.arrive': 'You have arrived at your destination.',
    'nav.turn_left': 'Turn left',
    'nav.turn_right': 'Turn right',
    'nav.straight': 'Continue straight',
    'nav.slight_left': 'Keep left',
    'nav.slight_right': 'Keep right',
    'nav.sharp_left': 'Sharp left',
    'nav.sharp_right': 'Sharp right',
    'nav.in_meters': 'in {distance} meters',
    'route.plan': 'Plan Route',
    'route.no_route': 'No route available',
    'route.fallback': 'Showing direct line',
    'search.placeholder': 'Search places...',
    'speed.limit': 'Speed limit: {speed} {unit}',
    'parking.nearby': 'Parking nearby',
    'parking.none': 'No parking found',
    'compass.north': 'North',
    'common.loading': 'Loading...',
    'common.error': 'Error',
    'common.offline': 'You are offline',
  },
  es: {
    'nav.start': 'Iniciar navegación',
    'nav.stop': 'Detener navegación',
    'nav.arrive': 'Has llegado a tu destino.',
    'nav.turn_left': 'Gira a la izquierda',
    'nav.turn_right': 'Gira a la derecha',
    'nav.straight': 'Sigue recto',
    'nav.slight_left': 'Mantente a la izquierda',
    'nav.slight_right': 'Mantente a la derecha',
    'nav.sharp_left': 'Giro cerrado a la izquierda',
    'nav.sharp_right': 'Giro cerrado a la derecha',
    'nav.in_meters': 'en {distance} metros',
    'route.plan': 'Planificar ruta',
    'route.no_route': 'No hay ruta disponible',
    'route.fallback': 'Mostrando línea directa',
    'search.placeholder': 'Buscar lugares...',
    'speed.limit': 'Límite de velocidad: {speed} {unit}',
    'parking.nearby': 'Estacionamiento cercano',
    'parking.none': 'No se encontró estacionamiento',
    'compass.north': 'Norte',
    'common.loading': 'Cargando...',
    'common.error': 'Error',
    'common.offline': 'Estás sin conexión',
  },
  fr: {
    'nav.start': 'Démarrer la navigation',
    'nav.stop': 'Arrêter la navigation',
    'nav.arrive': 'Vous êtes arrivé à destination.',
    'nav.turn_left': 'Tournez à gauche',
    'nav.turn_right': 'Tournez à droite',
    'nav.straight': 'Continuez tout droit',
    'nav.slight_left': 'Restez à gauche',
    'nav.slight_right': 'Restez à droite',
    'nav.sharp_left': 'Virage serré à gauche',
    'nav.sharp_right': 'Virage serré à droite',
    'nav.in_meters': 'dans {distance} mètres',
    'route.plan': 'Planifier l\'itinéraire',
    'route.no_route': 'Aucun itinéraire disponible',
    'route.fallback': 'Affichage de la ligne directe',
    'search.placeholder': 'Rechercher des lieux...',
    'speed.limit': 'Limite de vitesse : {speed} {unit}',
    'parking.nearby': 'Stationnement à proximité',
    'parking.none': 'Aucun stationnement trouvé',
    'compass.north': 'Nord',
    'common.loading': 'Chargement...',
    'common.error': 'Erreur',
    'common.offline': 'Vous êtes hors ligne',
  },
  de: {
    'nav.start': 'Navigation starten',
    'nav.stop': 'Navigation stoppen',
    'nav.arrive': 'Sie haben Ihr Ziel erreicht.',
    'nav.turn_left': 'Links abbiegen',
    'nav.turn_right': 'Rechts abbiegen',
    'nav.straight': 'Geradeaus weiter',
    'nav.slight_left': 'Links halten',
    'nav.slight_right': 'Rechts halten',
    'nav.sharp_left': 'Scharf links',
    'nav.sharp_right': 'Scharf rechts',
    'nav.in_meters': 'in {distance} Metern',
    'route.plan': 'Route planen',
    'route.no_route': 'Keine Route verfügbar',
    'route.fallback': 'Direkte Linie wird angezeigt',
    'search.placeholder': 'Orte suchen...',
    'speed.limit': 'Geschwindigkeitsbegrenzung: {speed} {unit}',
    'parking.nearby': 'Parkplatz in der Nähe',
    'parking.none': 'Kein Parkplatz gefunden',
    'compass.north': 'Nord',
    'common.loading': 'Laden...',
    'common.error': 'Fehler',
    'common.offline': 'Sie sind offline',
  },
  zh: {
    'nav.start': '开始导航',
    'nav.stop': '停止导航',
    'nav.arrive': '您已到达目的地。',
    'nav.turn_left': '左转',
    'nav.turn_right': '右转',
    'nav.straight': '直行',
    'nav.slight_left': '靠左',
    'nav.slight_right': '靠右',
    'nav.sharp_left': '急左转',
    'nav.sharp_right': '急右转',
    'nav.in_meters': '{distance}米后',
    'route.plan': '规划路线',
    'route.no_route': '无可用路线',
    'route.fallback': '显示直线',
    'search.placeholder': '搜索地点...',
    'speed.limit': '速度限制：{speed} {unit}',
    'parking.nearby': '附近停车场',
    'parking.none': '未找到停车场',
    'compass.north': '北',
    'common.loading': '加载中...',
    'common.error': '错误',
    'common.offline': '您处于离线状态',
  },
  ja: {
    'nav.start': 'ナビ開始',
    'nav.stop': 'ナビ停止',
    'nav.arrive': '目的地に到着しました。',
    'nav.turn_left': '左折',
    'nav.turn_right': '右折',
    'nav.straight': '直進',
    'nav.slight_left': '左寄り',
    'nav.slight_right': '右寄り',
    'nav.sharp_left': '急左折',
    'nav.sharp_right': '急右折',
    'nav.in_meters': '{distance}メートル先',
    'route.plan': 'ルート計画',
    'route.no_route': 'ルートがありません',
    'route.fallback': '直線を表示',
    'search.placeholder': '場所を検索...',
    'speed.limit': '速度制限: {speed} {unit}',
    'parking.nearby': '近くの駐車場',
    'parking.none': '駐車場が見つかりません',
    'compass.north': '北',
    'common.loading': '読み込み中...',
    'common.error': 'エラー',
    'common.offline': 'オフラインです',
  },
  ar: {
    'nav.start': 'بدء الملاحة',
    'nav.stop': 'إيقاف الملاحة',
    'nav.arrive': 'لقد وصلت إلى وجهتك.',
    'nav.turn_left': 'انعطف يساراً',
    'nav.turn_right': 'انعطف يميناً',
    'nav.straight': 'استمر straight',
    'nav.slight_left': 'ابقَ يساراً',
    'nav.slight_right': 'ابقَ يميناً',
    'nav.sharp_left': 'انعطف حاداً يساراً',
    'nav.sharp_right': 'انعطف حاداً يميناً',
    'nav.in_meters': 'بعد {distance} متر',
    'route.plan': 'تخطيط المسار',
    'route.no_route': 'لا يوجد مسار',
    'route.fallback': 'عرض خط مستقيم',
    'search.placeholder': 'بحث عن أماكن...',
    'speed.limit': 'حد السرعة: {speed} {unit}',
    'parking.nearby': 'موقف قريب',
    'parking.none': 'لم يتم العثور على موقف',
    'compass.north': 'شمال',
    'common.loading': 'جارٍ التحميل...',
    'common.error': 'خطأ',
    'common.offline': 'أنت غير متصل',
  },
};

let currentLocale = DEFAULT_LOCALE;

/**
 * Detect browser locale and set it.
 */
export function detectLocale() {
  const browserLang = (navigator.language || navigator.userLanguage || 'en').split('-')[0].toLowerCase();
  if (SUPPORTED_LOCALES.includes(browserLang)) {
    currentLocale = browserLang;
  } else {
    currentLocale = DEFAULT_LOCALE;
  }
  return currentLocale;
}

/**
 * Set the active locale.
 */
export function setLocale(locale) {
  if (SUPPORTED_LOCALES.includes(locale)) {
    currentLocale = locale;
  }
}

/**
 * Get the active locale.
 */
export function getLocale() {
  return currentLocale;
}

/**
 * Get supported locales.
 */
export function getSupportedLocales() {
  return [...SUPPORTED_LOCALES];
}

/**
 * Translate a key with optional interpolation.
 * @param {string} key - Translation key
 * @param {Object} params - Interpolation params (e.g., { distance: 200 })
 * @returns {string}
 */
export function t(key, params = {}) {
  const dict = translations[currentLocale] || translations[DEFAULT_LOCALE];
  let text = dict[key] || translations[DEFAULT_LOCALE][key] || key;

  // Interpolate {param} placeholders
  for (const [k, v] of Object.entries(params)) {
    text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
  }
  return text;
}

/**
 * Check if a locale is RTL.
 */
export function isRTL(locale = currentLocale) {
  return locale === 'ar';
}
