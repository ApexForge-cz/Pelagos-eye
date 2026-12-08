// Isolated aviation domain profiles & hub labels (kept separate from maritime modules per AGENTS.md #13).

export const AVIATION_HUB_NAME_ZH: Record<string, string> = {
  London: '伦敦',
  Frankfurt: '法兰克福',
  Dubai: '迪拜',
  Singapore: '新加坡',
  'Hong Kong': '香港',
  Tokyo: '东京',
  'Los Angeles': '洛杉矶',
  'New York': '纽约',
  Sydney: '悉尼',
}

const AIRCRAFT_TYPE_PROFILES: Record<string, string> = {
  A388: '空客 A380-800 · 双层四发超大型远程宽体客机',
  A359: '空客 A350-900 · 新一代远程复合材料宽体客机',
  A35K: '空客 A350-1000 · 超远程大型双发宽体客机',
  A332: '空客 A330-200 · 中远程双发宽体客机',
  A333: '空客 A330-300 · 中远程高载客宽体客机',
  A339: '空客 A330-900neo · 新一代低油耗宽体客机',
  A320: '空客 A320 · 全球主力中短程单通道窄体客机',
  A321: '空客 A321 · 加长型中短程单通道窄体客机',
  A20N: '空客 A320neo · 新一代节能窄体客机',
  A21N: '空客 A321neo · 中远程单通道窄体客机',
  A319: '空客 A319 · 支线与高高原适用窄体客机',
  B744: '波音 747-400 · 经典四发大型宽体客/货机',
  B748: '波音 747-8 · 远程大型宽体洲际货机/客机',
  B77W: '波音 777-300ER · 全球主力洲际远程双发宽体客机',
  B77L: '波音 777-200LR/F · 超远程双发宽体客机或全货机',
  B772: '波音 777-200 · 远程双发宽体客机',
  B788: '波音 787-8 梦想客机 · 远程复合材料宽体客机',
  B789: '波音 787-9 梦想客机 · 主力洲际远程宽体客机',
  B78X: '波音 787-10 梦想客机 · 加长型中远程宽体客机',
  B738: '波音 737-800 · 全球主力中短程单通道客机',
  B38M: '波音 737 MAX 8 · 新一代中短程单通道客机',
  B39M: '波音 737 MAX 9 · 加长型单通道客机',
  B763: '波音 767-300 · 中远程宽体客机或航空货运主力机',
  B752: '波音 757-200 · 中远程窄体客/货机',
  E190: '巴航工业 E190 · 支线喷气式客机',
  E195: '巴航工业 E195 · 大型支线喷气式客机',
  AT76: 'ATR 72-600 · 双发涡桨区域支线客机',
}

export function getAircraftProfile(
  typeCode: string | null,
  altitudeFt: number | null,
  verticalRateFpm: number | null,
): { modelDesc: string; flightPhase: string } {
  const modelDesc =
    typeCode && AIRCRAFT_TYPE_PROFILES[typeCode.toUpperCase()]
      ? AIRCRAFT_TYPE_PROFILES[typeCode.toUpperCase()]!
      : typeCode
        ? `ICAO 机型代码 ${typeCode}（ADS-B 实测申报机型）`
        : '商用/通用航空器（ADS-B 未附带机型代码）'

  let flightPhase = '在空飞行'
  if (altitudeFt !== null && altitudeFt < 1500) {
    flightPhase = '起飞离场 / 着陆进近（低空）'
  } else if (verticalRateFpm !== null && verticalRateFpm >= 450) {
    flightPhase = `爬升阶段（+${verticalRateFpm} 英尺/分）`
  } else if (verticalRateFpm !== null && verticalRateFpm <= -450) {
    flightPhase = `下降进近（${verticalRateFpm} 英尺/分）`
  } else if (altitudeFt !== null && altitudeFt >= 24000) {
    flightPhase = '高空平飞巡航'
  } else if (altitudeFt !== null) {
    flightPhase = '中空航路飞行'
  }

  return { modelDesc, flightPhase }
}
