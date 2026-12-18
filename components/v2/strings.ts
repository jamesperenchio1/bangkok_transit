import type { Lang } from "@/lib/i18n";

/**
 * V2-specific UI copy. Shared labels (start, destination, stops, fare, walk,
 * close, settings...) come from the existing i18n table via `useT`; this table
 * only adds what the journey-first shell needs. Both languages are complete,
 * and callers fall back to English if a key is ever missing.
 */
export interface V2Strings {
  brandTagline: string;
  homeKicker: string;
  homeTitle: string;
  homeSubtitle: string;
  fromLabel: string;
  toLabel: string;
  searchPlaceholder: string;
  searchHint: string;
  stationsGroup: string;
  placesGroup: string;
  stationType: string;
  placeType: string;
  noMatches: string;
  searchResults: (n: number) => string;
  planAction: string;
  planNeedBoth: string;
  saveFavorite: string;
  removeFavorite: string;
  favoriteSaved: string;
  favoriteRemoved: string;
  resumeKicker: string;
  resumeStep: (step: number, total: number) => string;
  resumeAction: string;
  cancelAction: string;
  cancelJourney: string;
  cancelConfirmTitle: string;
  cancelConfirmBody: string;
  keepJourney: string;
  replaceActiveTitle: string;
  replaceActiveBody: string;
  replaceActiveConfirm: string;
  replaceActiveNote: string;
  quickRoutes: string;
  quickRoutesEmpty: string;
  quickPlaces: string;
  quickPlacesEmpty: string;
  fromShort: string;
  toShort: string;
  seeAll: string;
  nearbyTitle: string;
  nearbyHelp: string;
  nearbyPick: string;
  nearbySelectLabel: string;
  locationUnsupported: string;
  locationDenied: string;
  locationTimeout: string;
  nearYou: string;
  nearStation: (name: string) => string;
  useLocation: string;
  waitingLocation: string;
  exploreLink: string;
  exploreKicker: string;
  exploreMeta: string;
  exploreTitle: string;
  exploreSubtitle: string;
  networkLabel: string;
  filterStations: string;
  noStationMatches: string;
  exploreSelection: string;
  openPlanner: string;
  savedTitle: string;
  savedSubtitle: string;
  favoritesHeading: string;
  favoritesEmpty: string;
  recentsHeading: string;
  recentsEmpty: string;
  removeLabel: string;
  openAction: string;
  planTitle: string;
  noRouteTitle: string;
  noRouteBody: string;
  samePlaceTitle: string;
  samePlaceBody: string;
  nearbyPlaceTitle: string;
  nearbyPlaceBody: (station: string) => string;
  nearbyPlaceWalk: (distance: string) => string;
  fastest: string;
  alternative: string;
  scheduled: string;
  scheduledLong: string;
  estimated: string;
  estimatedWalk: string;
  noLiveNote: string;
  fareTable: string;
  fareUnavailableNote: string;
  waitingScheduled: (minutes: number) => string;
  extraMinutes: (minutes: number) => string;
  fewerChangesBy: (n: number) => string;
  lessWalkingBy: (meters: string) => string;
  fareDetails: string;
  routeDetailTitle: string;
  rideStops: (stops: number, to: string) => string;
  alightAt: (name: string) => string;
  arriveAt: (name: string) => string;
  scheduledWait: (minutes: number) => string;
  stepKindWalk: string;
  stepKindBoard: string;
  stepKindRide: string;
  stepKindTransfer: string;
  stepKindAlight: string;
  stepKindArrive: string;
  back: string;
  startJourney: string;
  journeyStarted: string;
  journeyCompleted: string;
  journeyCancelled: string;
  currentStep: string;
  stepOf: (step: number, total: number) => string;
  nextAction: string;
  finalStep: string;
  backStep: string;
  nextStep: string;
  completeJourney: string;
  confirmedByYou: string;
  estimatedElapsed: string;
  estimatedNote: string;
  progressLabel: string;
  activeTitle: string;
  minimize: string;
  activeRecoverTitle: string;
  activeRecoverBody: string;
  settingsAppearance: string;
  themeSystem: string;
  themeLight: string;
  themeDark: string;
  languageLabel: string;
  unitsLabel: string;
  unitsMetric: string;
  unitsImperial: string;
  settingsDataTitle: string;
  settingsDataBody: string;
  clearDataAction: string;
  clearDataTitle: string;
  clearDataBody: string;
  clearDataConfirm: string;
  clearDataDone: string;
  liveLabel: string;
  helpKicker: string;
  helpTitle: string;
  helpSubtitle: string;
  helpSources: string;
  classicLink: string;
  offlineBanner: string;
  primaryNav: string;
  tabHome: string;
  tabExplore: string;
  tabSaved: string;
  arrived: string;
  walkStep: string;
  transferAt: (station: string) => string;
}

const en: V2Strings = {
  brandTagline: "Journey planner",
  homeKicker: "Bangkok rail · offline-first",
  homeTitle: "Where are you headed?",
  homeSubtitle: "Plan a journey, compare alternatives, then follow it step by step.",
  fromLabel: "From",
  toLabel: "To",
  searchPlaceholder: "Station, code or place",
  searchHint: "Try Siam, N8, or ICONSIAM",
  stationsGroup: "Stations",
  placesGroup: "Places",
  stationType: "Station",
  placeType: "Place",
  noMatches: "No matching stations or places.",
  searchResults: (n) => `${n} ${n === 1 ? "result" : "results"} found`,
  planAction: "Find routes",
  planNeedBoth: "Choose both a start and a destination.",
  saveFavorite: "Save place",
  removeFavorite: "Remove from saved",
  favoriteSaved: "Saved to favorites.",
  favoriteRemoved: "Removed from favorites.",
  resumeKicker: "Active journey",
  resumeStep: (step, total) => `Step ${step} of ${total}`,
  resumeAction: "Resume journey",
  cancelAction: "Cancel",
  cancelJourney: "Cancel journey",
  cancelConfirmTitle: "Cancel this journey?",
  cancelConfirmBody: "Your saved places and recent trips stay on this device.",
  keepJourney: "Keep journey",
  replaceActiveTitle: "Replace your active journey?",
  replaceActiveBody: "Starting this route ends the journey already in progress.",
  replaceActiveConfirm: "Start new journey",
  replaceActiveNote: "Starting replaces the journey currently in progress.",
  quickRoutes: "Recent journeys",
  quickRoutesEmpty: "Your recent journeys will appear here.",
  quickPlaces: "Saved places",
  quickPlacesEmpty: "Star a station or place to keep it here.",
  fromShort: "From",
  toShort: "To",
  seeAll: "See all",
  nearbyTitle: "Nearby stations",
  nearbyHelp: "Pick a station or use your location.",
  nearbyPick: "Pick a station",
  nearbySelectLabel: "Choose a station to see stations nearby",
  locationUnsupported: "Location isn't available on this device.",
  locationDenied: "Location access is off. Allow it in browser settings, or pick a station.",
  locationTimeout: "Couldn't get your location. Try again or pick a station.",
  nearYou: "Near you",
  nearStation: (name) => `Near ${name}`,
  useLocation: "Use my location",
  waitingLocation: "Waiting for your location…",
  exploreLink: "Explore the network",
  exploreKicker: "Schematic network",
  exploreMeta: "Lines and every station",
  exploreTitle: "Explore",
  exploreSubtitle: "Lines, stations and the full network.",
  networkLabel: "Schematic map of the Bangkok rail network",
  filterStations: "Filter stations",
  noStationMatches: "No stations match.",
  exploreSelection: "Selected endpoints",
  openPlanner: "Open planner",
  savedTitle: "Saved",
  savedSubtitle: "Favorites and recent journeys stay on this device.",
  favoritesHeading: "Favorite places & stations",
  favoritesEmpty: "No favorites yet. Tap the star beside a station or place.",
  recentsHeading: "Recent journeys",
  recentsEmpty: "No recent journeys yet. Plan one from Home.",
  removeLabel: "Remove",
  openAction: "Open",
  planTitle: "Choose a route",
  noRouteTitle: "No rail route found",
  noRouteBody: "These points aren't connected by the network.",
  samePlaceTitle: "Same start and destination",
  samePlaceBody: "Choose a different start or destination.",
  nearbyPlaceTitle: "No train needed",
  nearbyPlaceBody: (station) => `Both points are near ${station}. It's a short walk.`,
  nearbyPlaceWalk: (distance) => `About ${distance} on foot`,
  fastest: "Fastest",
  alternative: "Alternative",
  scheduled: "Scheduled",
  scheduledLong: "Scheduled timetable",
  estimated: "Estimated",
  estimatedWalk: "Estimated walk",
  noLiveNote: "Times use the scheduled timetable, not live arrivals.",
  fareTable: "Fare table",
  fareUnavailableNote: "No published fare for this route.",
  waitingScheduled: (minutes) => `Includes ~${minutes} min scheduled wait`,
  extraMinutes: (minutes) => `+${minutes} min`,
  fewerChangesBy: (n) => `${n} fewer ${n === 1 ? "change" : "changes"}`,
  lessWalkingBy: (meters) => `${meters} less walking`,
  fareDetails: "Fare breakdown",
  routeDetailTitle: "Route steps",
  rideStops: (stops, to) => `Ride ${stops} ${stops === 1 ? "stop" : "stops"} to ${to}`,
  alightAt: (name) => `Alight at ${name}`,
  arriveAt: (name) => `Arrive at ${name}`,
  scheduledWait: (minutes) => `~${minutes} min scheduled wait`,
  stepKindWalk: "Walk",
  stepKindBoard: "Board",
  stepKindRide: "Ride",
  stepKindTransfer: "Transfer",
  stepKindAlight: "Alight",
  stepKindArrive: "Arrive",
  back: "Back",
  startJourney: "Start journey",
  journeyStarted: "Journey started.",
  journeyCompleted: "Journey complete.",
  journeyCancelled: "Journey cancelled.",
  currentStep: "Now",
  stepOf: (step, total) => `Step ${step} of ${total}`,
  nextAction: "Next action",
  finalStep: "This is the final step.",
  backStep: "Back",
  nextStep: "Next step",
  completeJourney: "Complete journey",
  confirmedByYou: "Confirmed by you",
  estimatedElapsed: "Estimated from elapsed time",
  estimatedNote: "Progress is estimated from your start time. Use Next and Back to confirm steps.",
  progressLabel: "Journey progress",
  activeTitle: "Active journey",
  minimize: "Home",
  activeRecoverTitle: "Journey couldn't be restored",
  activeRecoverBody: "The saved route is no longer available. Cancel it and plan again.",
  settingsAppearance: "Appearance",
  themeSystem: "System",
  themeLight: "Light",
  themeDark: "Dark",
  languageLabel: "Language",
  unitsLabel: "Distance units",
  unitsMetric: "Metric",
  unitsImperial: "Imperial",
  settingsDataTitle: "Offline & privacy",
  settingsDataBody:
    "Routes, fares, stations and places come from files bundled with the app. Saved items stay in this browser. BTS live times use the same shared, CDN-cached feed and never include your location.",
  clearDataAction: "Delete saved data",
  clearDataTitle: "Delete everything saved on this device?",
  clearDataBody:
    "This removes favorites, recent journeys and any active journey from this browser. It cannot be undone.",
  clearDataConfirm: "Delete saved data",
  clearDataDone: "Saved data deleted.",
  liveLabel: "Live",
  helpKicker: "Travel guide",
  helpTitle: "Good to know",
  helpSubtitle: "How times, fares, live data and offline mode work — with sources, and no guesses.",
  helpSources: "Sources",
  classicLink: "Open the classic map",
  offlineBanner: "Offline — routes, fares and saved trips still work.",
  primaryNav: "Primary navigation",
  tabHome: "Home",
  tabExplore: "Explore",
  tabSaved: "Saved",
  arrived: "Arrived",
  walkStep: "Walk",
  transferAt: (station) => `Transfer at ${station}`,
};

const th: V2Strings = {
  brandTagline: "วางแผนการเดินทาง",
  homeKicker: "รถไฟฟ้ากรุงเทพฯ · ใช้ได้แม้ออฟไลน์",
  homeTitle: "วันนี้จะไปไหน?",
  homeSubtitle: "วางแผนเส้นทาง เปรียบเทียบตัวเลือก แล้วเดินทางทีละขั้นตอน",
  fromLabel: "จาก",
  toLabel: "ไปยัง",
  searchPlaceholder: "สถานี รหัส หรือสถานที่",
  searchHint: "ลอง สยาม, N8 หรือ ไอคอนสยาม",
  stationsGroup: "สถานี",
  placesGroup: "สถานที่",
  stationType: "สถานี",
  placeType: "สถานที่",
  noMatches: "ไม่พบสถานีหรือสถานที่ที่ตรงกัน",
  searchResults: (n) => `พบ ${n} รายการ`,
  planAction: "ค้นหาเส้นทาง",
  planNeedBoth: "เลือกต้นทางและปลายทาง",
  saveFavorite: "บันทึกสถานที่",
  removeFavorite: "ลบออกจากที่บันทึก",
  favoriteSaved: "บันทึกไว้ในรายการโปรดแล้ว",
  favoriteRemoved: "ลบออกจากรายการโปรดแล้ว",
  resumeKicker: "กำลังเดินทาง",
  resumeStep: (step, total) => `ขั้นที่ ${step} จาก ${total}`,
  resumeAction: "เดินทางต่อ",
  cancelAction: "ยกเลิก",
  cancelJourney: "ยกเลิกการเดินทาง",
  cancelConfirmTitle: "ยกเลิกการเดินทางนี้?",
  cancelConfirmBody: "สถานที่และประวัติที่บันทึกไว้จะยังอยู่ในเครื่องนี้",
  keepJourney: "เดินทางต่อ",
  replaceActiveTitle: "แทนที่การเดินทางปัจจุบัน?",
  replaceActiveBody: "การเริ่มเส้นทางนี้จะสิ้นสุดการเดินทางที่กำลังดำเนินอยู่",
  replaceActiveConfirm: "เริ่มเส้นทางใหม่",
  replaceActiveNote: "การเริ่มจะแทนที่การเดินทางที่กำลังดำเนินอยู่",
  quickRoutes: "เส้นทางล่าสุด",
  quickRoutesEmpty: "เส้นทางที่เพิ่งใช้จะแสดงที่นี่",
  quickPlaces: "สถานที่ที่บันทึกไว้",
  quickPlacesEmpty: "กดดาวสถานีหรือสถานที่เพื่อเก็บไว้ที่นี่",
  fromShort: "จาก",
  toShort: "ไป",
  seeAll: "ดูทั้งหมด",
  nearbyTitle: "สถานีใกล้เคียง",
  nearbyHelp: "เลือกสถานีหรือใช้ตำแหน่งของคุณ",
  nearbyPick: "เลือกสถานี",
  nearbySelectLabel: "เลือกสถานีเพื่อดูสถานีใกล้เคียง",
  locationUnsupported: "อุปกรณ์นี้ไม่รองรับการระบุตำแหน่ง",
  locationDenied: "ปิดการเข้าถึงตำแหน่งอยู่ เปิดในการตั้งค่าเบราว์เซอร์ หรือเลือกสถานี",
  locationTimeout: "ระบุตำแหน่งไม่ได้ ลองใหม่หรือเลือกสถานี",
  nearYou: "ใกล้คุณ",
  nearStation: (name) => `ใกล้ ${name}`,
  useLocation: "ใช้ตำแหน่งของฉัน",
  waitingLocation: "กำลังรอตำแหน่งของคุณ…",
  exploreLink: "ดูโครงข่ายเส้นทาง",
  exploreKicker: "แผนผังโครงข่าย",
  exploreMeta: "ทุกสายและทุกสถานี",
  exploreTitle: "สำรวจ",
  exploreSubtitle: "สาย สถานี และโครงข่ายทั้งหมด",
  networkLabel: "แผนผังเส้นทางรถไฟฟ้ากรุงเทพฯ",
  filterStations: "กรองสถานี",
  noStationMatches: "ไม่พบสถานี",
  exploreSelection: "ต้นทางและปลายทางที่เลือก",
  openPlanner: "เปิดหน้าวางแผน",
  savedTitle: "บันทึกไว้",
  savedSubtitle: "รายการโปรดและเส้นทางล่าสุดเก็บไว้ในเครื่องนี้",
  favoritesHeading: "สถานที่และสถานีโปรด",
  favoritesEmpty: "ยังไม่มีรายการโปรด กดดาวข้างสถานีหรือสถานที่",
  recentsHeading: "เส้นทางล่าสุด",
  recentsEmpty: "ยังไม่มีเส้นทางล่าสุด วางแผนจากหน้าแรก",
  removeLabel: "ลบ",
  openAction: "เปิด",
  planTitle: "เลือกเส้นทาง",
  noRouteTitle: "ไม่พบเส้นทางรถไฟฟ้า",
  noRouteBody: "สองจุดนี้ไม่ได้เชื่อมต่อกันในโครงข่าย",
  samePlaceTitle: "ต้นทางและปลายทางเดียวกัน",
  samePlaceBody: "เลือกต้นทางหรือปลายทางอื่น",
  nearbyPlaceTitle: "ไม่ต้องนั่งรถไฟ",
  nearbyPlaceBody: (station) => `ทั้งสองจุดอยู่ใกล้ ${station} เดินไม่ไกล`,
  nearbyPlaceWalk: (distance) => `เดินประมาณ ${distance}`,
  fastest: "เร็วที่สุด",
  alternative: "ตัวเลือกอื่น",
  scheduled: "ตามตารางเวลา",
  scheduledLong: "ตามตารางเวลาเดินรถ",
  estimated: "ประมาณการ",
  estimatedWalk: "ระยะเดินประมาณ",
  noLiveNote: "เวลาใช้ตารางเดินรถ ไม่ใช่ข้อมูลเรียลไทม์",
  fareTable: "ตารางค่าโดยสาร",
  fareUnavailableNote: "ไม่มีข้อมูลค่าโดยสารสำหรับเส้นทางนี้",
  waitingScheduled: (minutes) => `รวมรอประมาณ ${minutes} นาทีตามตาราง`,
  extraMinutes: (minutes) => `+${minutes} นาที`,
  fewerChangesBy: (n) => `เปลี่ยนสายน้อยลง ${n} ครั้ง`,
  lessWalkingBy: (meters) => `เดินน้อยลง ${meters}`,
  fareDetails: "รายละเอียดค่าโดยสาร",
  routeDetailTitle: "ขั้นตอนเส้นทาง",
  rideStops: (stops, to) => `นั่ง ${stops} สถานีถึง ${to}`,
  alightAt: (name) => `ลงที่ ${name}`,
  arriveAt: (name) => `ถึง ${name}`,
  scheduledWait: (minutes) => `รอประมาณ ${minutes} นาทีตามตาราง`,
  stepKindWalk: "เดิน",
  stepKindBoard: "ขึ้น",
  stepKindRide: "นั่ง",
  stepKindTransfer: "เปลี่ยนสาย",
  stepKindAlight: "ลง",
  stepKindArrive: "ถึง",
  back: "ย้อนกลับ",
  startJourney: "เริ่มเดินทาง",
  journeyStarted: "เริ่มการเดินทางแล้ว",
  journeyCompleted: "เดินทางเสร็จแล้ว",
  journeyCancelled: "ยกเลิกการเดินทางแล้ว",
  currentStep: "ตอนนี้",
  stepOf: (step, total) => `ขั้นที่ ${step} จาก ${total}`,
  nextAction: "ขั้นตอนถัดไป",
  finalStep: "นี่คือขั้นตอนสุดท้าย",
  backStep: "ย้อนกลับ",
  nextStep: "ขั้นตอนถัดไป",
  completeJourney: "เดินทางเสร็จ",
  confirmedByYou: "คุณยืนยันเอง",
  estimatedElapsed: "ประมาณจากเวลาที่ผ่านไป",
  estimatedNote: "ความคืบหน้าคำนวณจากเวลาเริ่มต้น ใช้ถัดไปและย้อนกลับเพื่อยืนยันขั้นตอน",
  progressLabel: "ความคืบหน้าการเดินทาง",
  activeTitle: "กำลังเดินทาง",
  minimize: "หน้าแรก",
  activeRecoverTitle: "กู้คืนการเดินทางไม่ได้",
  activeRecoverBody: "ไม่พบเส้นทางที่บันทึกไว้แล้ว ยกเลิกและวางแผนใหม่",
  settingsAppearance: "ธีม",
  themeSystem: "ตามระบบ",
  themeLight: "สว่าง",
  themeDark: "มืด",
  languageLabel: "ภาษา",
  unitsLabel: "หน่วยระยะทาง",
  unitsMetric: "เมตริก",
  unitsImperial: "อิมพีเรียล",
  settingsDataTitle: "ออฟไลน์และความเป็นส่วนตัว",
  settingsDataBody:
    "เส้นทาง ค่าโดยสาร สถานี และสถานที่มาจากไฟล์ในแอป รายการที่บันทึกอยู่ในเบราว์เซอร์นี้ เวลารถ BTS ใช้ข้อมูลร่วมแบบแคชผ่าน CDN และไม่เก็บตำแหน่งของคุณ",
  clearDataAction: "ลบข้อมูลที่บันทึกไว้",
  clearDataTitle: "ลบข้อมูลทั้งหมดที่บันทึกในอุปกรณ์นี้?",
  clearDataBody:
    "รายการโปรด ประวัติการเดินทาง และการเดินทางที่กำลังใช้งานจะถูกลบออกจากเบราว์เซอร์นี้ และไม่สามารถกู้คืนได้",
  clearDataConfirm: "ลบข้อมูลที่บันทึกไว้",
  clearDataDone: "ลบข้อมูลที่บันทึกไว้แล้ว",
  liveLabel: "สด",
  helpKicker: "คู่มือการเดินทาง",
  helpTitle: "เรื่องที่ควรรู้",
  helpSubtitle: "เวลา ค่าโดยสาร ข้อมูลสด และโหมดออฟไลน์ทำงานอย่างไร พร้อมแหล่งที่มาและไม่มีการเดา",
  helpSources: "แหล่งข้อมูล",
  classicLink: "เปิดแผนที่แบบเดิม",
  offlineBanner: "ออฟไลน์ — เส้นทาง ค่าโดยสาร และรายการที่บันทึกยังใช้งานได้",
  primaryNav: "เมนูหลัก",
  tabHome: "หน้าแรก",
  tabExplore: "สำรวจ",
  tabSaved: "บันทึกไว้",
  arrived: "ถึงแล้ว",
  walkStep: "เดิน",
  transferAt: (station) => `เปลี่ยนสายที่ ${station}`,
};

export const v2Strings: Record<Lang, V2Strings> = { en, th };

export function stringsFor(lang: Lang): V2Strings {
  return v2Strings[lang] ?? en;
}
