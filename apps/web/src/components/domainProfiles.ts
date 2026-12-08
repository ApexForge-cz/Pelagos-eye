import type { SubmarineCable } from '../api/maritimeLive'
import type { SatelliteOrbitRecord } from '../api/space'

export interface SatelliteProfile {
  operator: string
  launchInfo: string
  missionRole: string
  summary: string
  officialUrl: string
}

const SATELLITE_PROFILES: Array<{ match: string; profile: SatelliteProfile }> = [
  {
    match: 'CSS (TIANHE)',
    profile: {
      operator: '中国载人航天工程办公室 (CMSA)',
      launchInfo: '2021 年 4 月 29 日 · 海南文昌（长征五号 B 运载火箭）',
      missionRole: '三舱“T”字基本构型常驻载人空间站',
      summary:
        '中国自主建造运行的近地轨道空间实验室，由天和核心舱与问天、梦天实验舱组成，支持 3 名航天员常态化在轨驻留轮换，持续开展微重力物理、空间生命科学、天文与对地遥感观测实验。',
      officialUrl: 'https://www.cmse.gov.cn/',
    },
  },
  {
    match: 'ISS (ZARYA)',
    profile: {
      operator: 'NASA / Roscosmos / ESA / JAXA / CSA 国际合作',
      launchInfo: '1998 年 11 月 20 日 · 曙光号首舱入轨',
      missionRole: '国际大型常驻近地载人空间站',
      summary:
        '人类在近地轨道规模最大的多国共建空间站，自 2000 年 11 月以来保持人类连续在轨驻留。51.6° 轨道倾角使其每天绕地约 15.5 圈，飞越全球 90% 以上人口居住区域。',
      officialUrl: 'https://www.nasa.gov/international-space-station/',
    },
  },
  {
    match: 'SENTINEL-3A',
    profile: {
      operator: '欧洲航天局 (ESA) / EUMETSAT（哥白尼计划）',
      launchInfo: '2016 年 2 月 16 日 · 普列谢茨克发射场',
      missionRole: '海洋与陆地综合遥感测高卫星',
      summary:
        '哥白尼对地观测计划的核心海洋卫星，搭载 OLCI 海洋水色仪、SLSTR 海面温度辐射计及 SRAL 雷达高度计，高精度提供全球海面高度、有效波高、海表温度与洋流变化数据。',
      officialUrl: 'https://www.esa.int/Applications/Observing_the_Earth/Copernicus/Sentinel-3',
    },
  },
  {
    match: 'SENTINEL-3B',
    profile: {
      operator: '欧洲航天局 (ESA) / EUMETSAT（哥白尼计划）',
      launchInfo: '2018 年 4 月 25 日 · 与 Sentinel-3A 双星组网',
      missionRole: '海洋与陆地综合遥感测高卫星',
      summary:
        '与 Sentinel-3A 在同一太阳同步轨道呈 140° 相位协同运行，将全球海洋水色、海面温度与海浪高度重访周期缩短一半，直接服务海洋预报与航运安全监测。',
      officialUrl: 'https://www.esa.int/Applications/Observing_the_Earth/Copernicus/Sentinel-3',
    },
  },
  {
    match: 'NOAA 20',
    profile: {
      operator: '美国国家海洋和大气管理局 (NOAA) / NASA',
      launchInfo: '2017 年 11 月 18 日 · JPSS-1 极轨气象主力星',
      missionRole: '联合极轨卫星系统 (JPSS) 午后轨道气象星',
      summary:
        '搭载 VIIRS 可见光红外成像辐射计、CrIS 高光谱红外探测仪与 ATMS 微波探测仪，每天两次扫描全球大气温湿廓线、海温与热带气旋云系，是全球中期数值天气预报的关键数据来源。',
      officialUrl:
        'https://www.nesdis.noaa.gov/our-satellites/currently-flying/joint-polar-satellite-system',
    },
  },
  {
    match: 'NOAA 21',
    profile: {
      operator: '美国国家海洋和大气管理局 (NOAA) / NASA',
      launchInfo: '2022 年 11 月 10 日 · JPSS-2 新一代极轨气象星',
      missionRole: '联合极轨卫星系统 (JPSS) 主力气象观测星',
      summary:
        '新一代太阳同步极轨气象与环境监测卫星，与 NOAA-20 协同提供高分辨率全球云图、海表温度、极地海冰及极端风暴三维大气观测，支撑远洋气象预警。',
      officialUrl:
        'https://www.nesdis.noaa.gov/our-satellites/currently-flying/joint-polar-satellite-system',
    },
  },
  {
    match: 'SUOMI NPP',
    profile: {
      operator: 'NASA / NOAA 联合运行',
      launchInfo: '2011 年 10 月 28 日 · 范登堡发射场',
      missionRole: '极轨海洋气象与气候观测先导星',
      summary:
        '连接 NASA 地球观测系统与新一代 JPSS 气象星的桥梁卫星，持续监测全球海表温度、大气臭氧、海冰范围、野火与夜间灯光观测，广泛应用于海洋气候分析。',
      officialUrl:
        'https://www.nesdis.noaa.gov/our-satellites/currently-flying/joint-polar-satellite-system',
    },
  },
  {
    match: 'METOP-SGA1',
    profile: {
      operator: '欧洲气象卫星组织 (EUMETSAT) / ESA',
      launchInfo: '欧洲第二代极轨气象卫星 (MetOp-SG) 首发星',
      missionRole: '新一代上午轨道气象与海面风场探测星',
      summary:
        '欧洲第二代极轨气象系统首星，大幅提升大气红外探测、海面风场散射测量与大气成分监测分辨率，为全球数值天气预报与海洋航线气象提供高精度输入。',
      officialUrl: 'https://www.eumetsat.int/our-satellites/metop-series',
    },
  },
  {
    match: 'METOP-',
    profile: {
      operator: '欧洲气象卫星组织 (EUMETSAT) / ESA',
      launchInfo: '欧洲上午太阳同步极轨气象业务系列',
      missionRole: '全球海面风场散射计与极轨气象星',
      summary:
        '搭载 ASCAT 先进微波散射计与 IASI 高光谱红外探测仪，能够直接反演全球海洋表面风速与风向矢量，是国际海事气象风场预报与台风定强的重要星载实测源。',
      officialUrl: 'https://www.eumetsat.int/our-satellites/metop-series',
    },
  },
  {
    match: 'FY-3E',
    profile: {
      operator: '中国气象局国家卫星气象中心 (NSMC)',
      launchInfo: '2021 年 7 月 5 日 · 酒泉卫星发射中心',
      missionRole: '全球首颗民用晨昏轨道业务气象卫星',
      summary:
        '风云三号系列黎明轨道卫星，填补了全球数值天气预报在地方时晨昏时段 6 小时卫星观测空白，搭载风场测量雷达与微波成像仪，显著提升全球台风与远洋气象预报精度。',
      officialUrl: 'https://www.nsmc.org.cn/',
    },
  },
  {
    match: 'FY-3G',
    profile: {
      operator: '中国气象局国家卫星气象中心 (NSMC)',
      launchInfo: '2023 年 4 月 16 日 · 酒泉卫星发射中心',
      missionRole: '中国首颗低倾角轨道降水测量卫星',
      summary:
        '专职台风与强降水三维结构探测的“降水星”，搭载双频降水测量雷达，可穿透台风云墙获取中低纬度海洋与陆地强对流降水三维剖面。',
      officialUrl: 'https://www.nsmc.org.cn/',
    },
  },
  {
    match: 'FY-3',
    profile: {
      operator: '中国气象局国家卫星气象中心 (NSMC)',
      launchInfo: '中国第二代太阳同步极轨气象卫星系列',
      missionRole: '全天候全球大气、海表与台风遥感监测星',
      summary:
        '我国第二代极轨业务气象卫星，实现全球大气温湿三维探测、海表温度、台风监测与极地海冰监测，已纳入世界气象组织 (WMO) 全球业务应用序列。',
      officialUrl: 'https://www.nsmc.org.cn/',
    },
  },
  {
    match: 'NOAA 19',
    profile: {
      operator: '美国国家海洋和大气管理局 (NOAA)',
      launchInfo: '2009 年 2 月 6 日 · POES 系列收官气象星',
      missionRole: '经典太阳同步极轨气象监测星',
      summary:
        '美国极轨环境卫星 (POES) 系列第五代收官星，长期执行全球云图、海表温度及海洋搜救信号中继 (SARSAT) 任务。',
      officialUrl: 'https://www.nesdis.noaa.gov/',
    },
  },
]

export function getSatelliteProfile(sat: SatelliteOrbitRecord): SatelliteProfile {
  const upper = sat.object_name.toUpperCase()
  const hit = SATELLITE_PROFILES.find((item) => upper.includes(item.match))
  if (hit) return hit.profile
  if (sat.category === 'station') {
    return {
      operator: '国际公开在轨载人航天设施',
      launchInfo: '近地轨道载人运行阶段',
      missionRole: '近地轨道载人空间站',
      summary: '在低地球轨道常态化运行的载人航天器，依据 CelesTrak NORAD GP 星历实时推演过境轨迹。',
      officialUrl: 'https://celestrak.org/',
    }
  }
  if (sat.category === 'ocean') {
    return {
      operator: '国际海洋遥感对地观测业务机构',
      launchInfo: '太阳同步海洋观测轨道',
      missionRole: '海洋测高与海表环境遥感卫星',
      summary: '专注全球海面高度、有效波高、海温与海洋水色遥感监测，服务海洋科学及远洋航运安全。',
      officialUrl: 'https://celestrak.org/',
    }
  }
  return {
    operator: '国际极轨气象业务机构',
    launchInfo: '太阳同步极轨气象监测轨道',
    missionRole: '全球极轨气象与海况观测卫星',
    summary: '在太阳同步极轨持续扫描全球大气云系、海表温度与海洋风暴，为全球气象预报提供实测输入。',
    officialUrl: 'https://celestrak.org/',
  }
}

export interface EarthquakeAssessment {
  magnitudeClass: string
  depthClass: string
  summary: string
}

export function getEarthquakeAssessment(
  magnitude: number | null,
  depthKm: number,
): EarthquakeAssessment {
  const depthClass =
    depthKm < 70
      ? '浅源地震（< 70 km）'
      : depthKm <= 300
        ? '中源地震（70–300 km）'
        : '深源地震（> 300 km）'

  if (magnitude === null) {
    return {
      magnitudeClass: '震级待定',
      depthClass,
      summary: '该事件已由 USGS 地震网收录，具体震级参数待上游地震台网进一步复核。',
    }
  }
  if (magnitude >= 6.0) {
    return {
      magnitudeClass: '强震 / 破坏性级别',
      depthClass,
      summary:
        depthKm < 70
          ? '震级较高且属浅源地震，若位于海域俯冲带需密切关注官方海啸中心（PTWC/国家海洋局）通报，不可仅凭单一震源参数判断海啸。'
          : '震级较高但震源较深，能量在向地表传播过程中有所衰减，仍建议关注 USGS 官方续报与周边港口设施状态。',
    }
  }
  if (magnitude >= 4.5) {
    return {
      magnitudeClass: '中强地震（沿海/岛弧常见）',
      depthClass,
      summary:
        '属于环太平洋与板块交界带常见中强构造地震，近震中区域可能有明显震感，通常不触发远洋海啸，但建议核对官方海啸标识。',
    }
  }
  if (magnitude >= 3.0) {
    return {
      magnitudeClass: '弱震 / 局部有感',
      depthClass,
      summary: '中小规模地壳释放活动，通常仅在震中附近陆地或浅海有轻微体感，对远洋航运基本无影响。',
    }
  }
  return {
    magnitudeClass: '微震（仪器监测级）',
    depthClass,
    summary: '常规地震台网监测到的微弱地壳活动，一般无明显人类体感，用于反映板块边界背景活跃度。',
  }
}

const UNLOCODE_FUNCTION_MAP: Record<string, string> = {
  '1': '海港',
  '2': '铁路枢纽',
  '3': '公路枢纽',
  '4': '航空机场',
  '5': '邮政交换局',
  '6': '多式联运/清关',
  '7': '海上固定设施',
  B: '边境口岸',
}

export function decodeUnLocodeFunctions(functionCode: string | null): string {
  if (!functionCode) return '未披露功能分类'
  const tags: string[] = []
  for (const ch of functionCode.toUpperCase()) {
    const label = UNLOCODE_FUNCTION_MAP[ch]
    if (label && !tags.includes(label)) tags.push(label)
  }
  return tags.length > 0 ? `${tags.join(' · ')} (${functionCode})` : functionCode
}

export interface SeaWeatherAssessment {
  beaufort: string
  seaState: string
  summary: string
}

export function getSeaWeatherAssessment(
  windKn: number | null,
  waveM: number | null,
): SeaWeatherAssessment {
  let beaufort = '风力未观测'
  if (windKn !== null) {
    if (windKn < 1) beaufort = '0 级无风'
    else if (windKn < 4) beaufort = '1 级软风'
    else if (windKn < 7) beaufort = '2 级轻风'
    else if (windKn < 11) beaufort = '3 级微风'
    else if (windKn < 17) beaufort = '4 级和风'
    else if (windKn < 22) beaufort = '5 级清风'
    else if (windKn < 28) beaufort = '6 级强风'
    else if (windKn < 34) beaufort = '7 级疾风'
    else if (windKn < 41) beaufort = '8 级大风'
    else if (windKn < 48) beaufort = '9 级烈风'
    else if (windKn < 56) beaufort = '10 级狂风'
    else beaufort = '11–12 级暴风/飓风'
  }

  let seaState = '浪高未覆盖'
  if (waveM !== null) {
    if (waveM < 0.1) seaState = '0 级无浪'
    else if (waveM < 0.5) seaState = '1–2 级微浪'
    else if (waveM < 1.25) seaState = '3 级轻浪'
    else if (waveM < 2.5) seaState = '4 级中浪'
    else if (waveM < 4.0) seaState = '5 级大浪'
    else if (waveM < 6.0) seaState = '6 级巨浪'
    else seaState = '7+ 级狂浪/怒涛'
  }

  const highRisk = (windKn !== null && windKn >= 28) || (waveM !== null && waveM >= 3.5)
  const moderate = (windKn !== null && windKn >= 18) || (waveM !== null && waveM >= 2.0)
  const summary = highRisk
    ? '当前海域风浪显著偏强（DERIVED 数值预报），小型船舶与集装箱甲板作业需高度警惕大风大浪并核验官方气象台警报。'
    : moderate
      ? '当前海域存在中等风浪，大型商船可正常通航但需注意航速油耗与横摇控制。'
      : '当前海域风浪总体平稳，气象海况利于常规航运与靠泊作业（基于数值模型预报）。'

  return { beaufort, seaState, summary }
}

const CORRIDOR_PROFILES: Record<string, { role: string; summary: string }> = {
  'east-asia-singapore': {
    role: '亚太集装箱与近洋贸易主动脉',
    summary:
      '串联长三角、珠三角与东南亚枢纽港新加坡，是全球班轮密度最高、衔接中国沿海与印度洋航线的核心海运干道。',
  },
  'asia-europe-suez': {
    role: '全球最重要欧亚集装箱黄金水道',
    summary:
      '经马六甲海峡、曼德海峡、红海、苏伊士运河与直布罗陀海峡直通北欧鹿特丹，承担全球约三成集装箱海运周转量，对地缘与运河通行高度敏感。',
  },
  'persian-gulf-malacca': {
    role: '全球核心原油与 LNG 能源大动脉',
    summary:
      '自波斯湾经霍尔木兹海峡横穿阿拉伯海与印度洋直抵马六甲海峡，承载东亚与东南亚主要进口原油与液化天然气海运流。',
  },
  'transpacific-west-coast': {
    role: '中美及东亚—北美西岸班轮快线',
    summary:
      '横跨北太平洋连接上海与洛杉矶/长滩港群，是全球消费品与制造业供应链最繁忙的跨洋集装箱干线之一，冬季需关注北太平洋温带气旋。',
  },
  'asia-panama-us-east': {
    role: '亚洲经巴拿马运河直达美东全水路航线',
    summary:
      '经巴拿马运河船闸通往加勒比海与美国东岸纽约港，受运河水位、吃水限制及加勒比飓风季影响显著。',
  },
  'transatlantic-north': {
    role: '欧美传统工业与集装箱主干航道',
    summary:
      '连接北欧鹿特丹与美国纽约新泽西港，穿越风浪频发的北大西洋西风带，是跨大西洋双向高附加值货流主走廊。',
  },
  'north-sea-baltic': {
    role: '北欧支线集装箱与客滚渡轮密集通道',
    summary:
      '由鹿特丹经北海、丹麦海峡与波罗的海进入芬兰湾，叠加本平台实时接入的 Fintraffic 波罗的海 AIS 实船与真实单船挂靠航次。',
  },
  'cape-good-hope-reroute': {
    role: '苏伊士运河受阻时的欧亚战略绕行航道',
    summary:
      '绕行非洲南端好望角与厄加勒斯角，较苏伊士航线多增约 3,000–3,500 海里与 10–14 天航程，南非好望角海域常年存在强西风与厄加勒斯涌浪。',
  },
  'south-america-europe': {
    role: '南美大宗农产品与矿产输欧干线',
    summary: '连接巴西桑托斯港与欧洲鹿特丹，主要承载大豆、咖啡、铁矿石及南大西洋集装箱贸易流。',
  },
  'australia-east-asia': {
    role: '西澳—东亚铁矿石与 LNG 散货主干线',
    summary:
      '经印尼龙目海峡与望加锡海峡北上进入南海及东海，是全球大型好望角型散货船 (Capesize) 运输铁矿石与能源的核心航道。',
  },
}

export function getCorridorProfile(corridorId: string): { role: string; summary: string } {
  return (
    CORRIDOR_PROFILES[corridorId] ?? {
      role: '国际核心参考海运走廊',
      summary:
        '基于 UN/LOCODE 主要枢纽港与咽喉海峡构建的宏观参考航道，用于研判大尺度航运态势与沿线气象海况。',
    }
  )
}

const CABLE_PROFILES: Array<{ match: string; note: string }> = [
  {
    match: 'waterworth',
    note: '超长距离多洲际海底光缆工程，横跨五大洲海域连接美洲、非洲、印度与亚太数字枢纽，体现全球互联网骨干的跨洋冗余架构。',
  },
  {
    match: '2africa',
    note: '环绕非洲大陆并延伸至欧洲、中东与南亚的超大容量海底光缆系统，全长超 4.5 万公里，服务数十亿人口的国际宽带互联。',
  },
  {
    match: 'sea-me-we',
    note: '东南亚—中东—西欧（SEA-ME-WE）经典亚欧通信主干系列光缆，途经马六甲海峡、红海与地中海，与苏伊士海运咽喉高度重叠。',
  },
  {
    match: 'peace',
    note: '连接亚洲、东非与欧洲的高速低时延国际海底光缆系统，经印度洋、红海直通法国马赛，构成欧亚数字动脉之一。',
  },
  {
    match: 'marea',
    note: '横跨北大西洋连接美国弗吉尼亚海滩与西班牙毕尔巴鄂的高容量跨洋海底光缆，绕开传统纽约—伦敦密集着陆区以提升抗毁性。',
  },
  {
    match: 'faster',
    note: '横跨北太平洋连接美国西岸俄勒冈与日本千叶/三重的高带宽国际海缆，是亚太—北美互联网流量的核心光传输干线。',
  },
  {
    match: 'apg',
    note: '亚太直达海底光缆（Asia Pacific Gateway），串联中国、日本、韩国、东南亚与新加坡，是东亚区内金融与云计算的关键海缆通道。',
  },
  {
    match: 'sjc',
    note: '东南亚—日本海底光缆系统，连接新加坡、中国香港、广东与日本，支撑亚太核心经济圈低时延通信。',
  },
  {
    match: 'flag',
    note: '全球光纤链路（FLAG）跨洋主干海缆之一，连接欧洲、中东、南亚与东亚，是早期商用超长距洲际海缆代表。',
  },
  {
    match: 'equiano',
    note: '沿非洲西海岸铺设的高容量国际海底光缆，连接葡萄牙里斯本与南非开普敦及多个西非沿海枢纽。',
  },
]

function macroRegionFromLonLat(lon: number, lat: number): string {
  if (lon >= 100 && lon <= 165 && lat >= -10 && lat <= 55) return '东亚/西太平洋'
  if (lon >= 45 && lon < 100 && lat >= -35 && lat <= 35) return '印度洋/南亚中东'
  if (lon >= -15 && lon < 45 && lat >= 30 && lat <= 70) return '欧洲/地中海'
  if (lon >= -20 && lon < 52 && lat >= -38 && lat < 30) return '非洲沿岸海域'
  if (lon >= -100 && lon < -15 && lat >= 10 && lat <= 65) return '北大西洋/北美东岸'
  if (lon >= -85 && lon < -20 && lat >= -55 && lat < 10) return '南美/南大西洋'
  if (lon < -100 && lat >= 10) return '北美西岸/东太平洋'
  if (lon >= 110 && lat < -10) return '大洋洲/南太平洋'
  return '跨洋公海'
}

export function getSubmarineCableProfile(cable: SubmarineCable): {
  spanRegion: string
  summary: string
  officialUrl: string
} {
  const firstSeg = cable.segments[0]
  const lastSeg = cable.segments[cable.segments.length - 1]
  const startPt = firstSeg?.[0]
  const endPt = lastSeg?.[lastSeg.length - 1]
  const spanRegion =
    startPt && endPt
      ? `${macroRegionFromLonLat(startPt.longitude, startPt.latitude)} ↔ ${macroRegionFromLonLat(endPt.longitude, endPt.latitude)}`
      : '跨洋海底干线'

  const lower = cable.name.toLowerCase()
  const matched = CABLE_PROFILES.find((item) => lower.includes(item.match))
  const summary =
    matched?.note ??
    `跨洋通信海底光缆干线（跨越 ${spanRegion}），承担全球国际互联网与金融数据跨海传输；在近岸浅水区与海峡咽喉易受商船锚泊与拖网作业影响。`

  return {
    spanRegion,
    summary,
    officialUrl: `https://www.submarinecablemap.com/submarine-cable/${encodeURIComponent(cable.cable_id)}`,
  }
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

const SHIP_TYPE_PROFILES: Record<string, string> = {
  Cargo: '商业货运船舶（集装箱船、散货船或杂货船），承担港口间工业品与原材料海运。',
  Tanker: '液货/油轮/化学品船，负责原油、成品油或液化气体海运，进出港通常需重点关注航道安全间距。',
  Passenger:
    '客轮或大型客滚渡轮（Ro-Pax），波罗的海与芬兰湾航线高频定班运行，往返赫尔辛基、塔林与斯德哥尔摩等港。',
  'High-Speed Craft': '高速客船或快艇，具备高航速与短时跨海通勤能力。',
  Tug: '港口拖轮或海上拖带作业船，协助大型商船靠离泊及狭窄水道护航。',
  Fishing: '渔业捕捞作业船，常在近海渔场低速徘徊或变速作业。',
  'Sailing / Pleasure': '帆船或休闲游艇，多活动于近岸与群岛水道。',
  'Pilot / Search & Rescue': '引航艇、搜救船或执法公务艇，执行港口引航与海上应急保障。',
}

export function getShipTypeProfile(shipTypeLabel: string | null): string {
  if (!shipTypeLabel) {
    return 'AIS 实时在航船舶，具体船型待上游静态报文补充。'
  }
  return (
    SHIP_TYPE_PROFILES[shipTypeLabel] ??
    `商业/特种作业船舶（${shipTypeLabel}），依据官方 AIS 位置与航行静态报文追踪。`
  )
}

export function getHazardProfile(eventType: string, alertLevel: string): string {
  const typeDesc: Record<string, string> = {
    TC: '热带气旋/台风系统伴随强风、巨浪与风暴潮，直接威胁沿线船舶航行安全与港口装卸作业。',
    FL: '流域或沿海洪涝灾害可能影响河口港口疏运、内河航道水位与码头陆侧集疏运。',
    VO: '火山喷发与火山灰云团可同时对周边海域浮石航行安全与国际航空航路造成显著影响。',
    TS: '海啸预警对沿岸港口与浅水锚地破坏力极强，需第一时间以各国官方海啸预警中心指令为准。',
    EQ: '全球显著构造地震预警，建议结合近海位置与官方海啸标识研判港航基础设施风险。',
  }
  const levelDesc: Record<string, string> = {
    Red: 'GDACS 红色最高等级预警，表示可能造成严重人道或基础设施冲击。',
    Orange: 'GDACS 橙色中高等级预警，表示具备较高区域影响风险，建议持续跟踪官方路径。',
    Green: 'GDACS 绿色低等级监测提示，表示事件活跃但预计综合破坏风险较低。',
  }
  return `${typeDesc[eventType] ?? 'UN / 欧盟委员会 GDACS 全球多灾种实时预警事件。'}${levelDesc[alertLevel] ?? ''}`
}

export function getEonetCategoryProfile(categoryId: string): {
  labelZh: string
  summary: string
} {
  const map: Record<string, { labelZh: string; summary: string }> = {
    seaLakeIce: {
      labelZh: '巨型冰山 / 海冰漂移',
      summary:
        'NASA 与国家冰中心 (NIC) 持续卫星追踪的大型冰山或海冰异常漂移事件，对高纬航道（南大洋/北大西洋）航行构成直接碰撞风险。',
    },
    volcanoes: {
      labelZh: '活跃火山喷发',
      summary:
        '全球活火山持续喷发或火山灰羽流监测事件，喷发浮石带与火山灰云可同时影响周边海运通道与国际高空航线。',
    },
    severeStorms: {
      labelZh: '强海洋风暴 / 气旋',
      summary:
        'NASA 地球观测站追踪的活跃热带或温带气旋系统，伴随强风巨浪，可结合本平台全球风浪与 GDACS 预警联动研判。',
    },
    wildfires: {
      labelZh: '大型林火与烟羽',
      summary:
        '卫星热异常监测到的活跃大型野火事件，大范围烟尘羽流有时可飘移至沿海空域并降低近岸港口能见度。',
    },
    floods: {
      labelZh: '重大洪涝事件',
      summary: '流域或沿海洪涝灾害，可能对河口港区作业、航道水位及集疏运通道造成阶段性冲击。',
    },
    dustHaze: {
      labelZh: '沙尘 / 烟霾羽流',
      summary: '跨海输送的大范围沙尘或雾霾羽流，可能显著降低红海、波斯湾或西非外海通航能见度。',
    },
  }
  return (
    map[categoryId] ?? {
      labelZh: '全球自然异动',
      summary: 'NASA Earth Observatory 自然事件追踪器 (EONET) 收录的全球活跃地球观测事件。',
    }
  )
}

export function getAuroraStormProfile(
  stormScale: string,
  kpIndex: number | null,
): {
  levelLabel: string
  summary: string
} {
  const map: Record<string, { levelLabel: string; summary: string }> = {
    G0: {
      levelLabel: 'G0 地磁平静',
      summary:
        '当前地球磁场总体平静，极光主要局限于高纬极圈附近（挪威北部、冰岛、阿拉斯加、南极洲），卫星与高纬 GNSS 导航运行正常。',
    },
    G1: {
      levelLabel: 'G1 弱地磁暴',
      summary:
        '高纬极光椭圆有所增强扩张，极地航空高频 (HF) 通信与高纬精密 GNSS 定位可能出现轻度抖动。',
    },
    G2: {
      levelLabel: 'G2 中等地磁暴',
      summary:
        '极光可见范围向中纬扩张，低轨卫星大气阻力轻微上升，高纬船舶与极地航线需关注无线电通信衰减。',
    },
    G3: {
      levelLabel: 'G3 强地磁暴',
      summary:
        '强烈太阳风冲击磁层，极光环显著明亮并大幅南扩/北扩，可能引发间歇性卫星导航误差与高频无线电中断。',
    },
    G4: {
      levelLabel: 'G4 严重地磁暴',
      summary:
        '严重空间天气事件，卫星表面充电与低轨轨道衰减风险升高，多地可见显著极光，建议重点复核极地与跨洋通信链路。',
    },
    G5: {
      levelLabel: 'G5 特大地磁暴',
      summary:
        '极端空间天气事件，极光可推进至中低纬度，对星载电子系统、GNSS 导航与高频无线电存在显著影响。',
    },
  }
  const hit = map[stormScale]
  if (hit) return hit
  return {
    levelLabel: kpIndex !== null ? `Kp ${kpIndex.toFixed(1)}` : '实时空间天气监测',
    summary: '基于 NOAA 空间天气预报中心 (SWPC) OVATION Prime 模型推演的南北极实时极光概率环带。',
  }
}
