// 发音诊所：8 组中文高频难点，每组 10 组最小对立对（A/B 读音对比 + 中文释义）。
export const PRONUNCIATION_GROUPS = [
  {
    id: 'th-s',
    title: '/θ/ 对 /s/',
    subtitle: '咬舌清音 vs 齿龈清音',
    tip: '发 /θ/ 时舌尖轻轻伸到上下齿之间，气流从舌齿缝里送出去（think）；/s/ 舌尖只靠近上齿龈、不咬舌（sink）。中文里没有 /θ/，别用 /s/ 顶替。',
    pairs: [
      { a: 'think', b: 'sink', aZh: '思考', bZh: '下沉' },
      { a: 'thank', b: 'sank', aZh: '感谢', bZh: '下沉（过去式）' },
      { a: 'thick', b: 'sick', aZh: '厚的', bZh: '生病的' },
      { a: 'thin', b: 'sin', aZh: '薄的', bZh: '罪过' },
      { a: 'mouth', b: 'mouse', aZh: '嘴', bZh: '老鼠' },
      { a: 'path', b: 'pass', aZh: '小路', bZh: '通过' },
      { a: 'math', b: 'mass', aZh: '数学', bZh: '大量' },
      { a: 'theme', b: 'seem', aZh: '主题', bZh: '似乎' },
      { a: 'tenth', b: 'tense', aZh: '第十', bZh: '紧张的' },
      { a: 'worth', b: 'worse', aZh: '值得', bZh: '更糟的' },
    ],
  },
  {
    id: 'th-voiced',
    title: '/θ/ 对 /ð/',
    subtitle: '清浊成对：声带震不震',
    tip: '口型完全一样（舌尖都在齿间），区别只在声带：/θ/ 不震动（thin），/ð/ 要震动（then）。把手放在喉咙上，读 /ð/ 时能摸到震动。',
    pairs: [
      { a: 'thin', b: 'then', aZh: '薄的', bZh: '然后' },
      { a: 'thigh', b: 'thy', aZh: '大腿', bZh: '你的（古）' },
      { a: 'teeth', b: 'teethe', aZh: '牙齿（复数）', bZh: '长牙' },
      { a: 'breath', b: 'breathe', aZh: '呼吸（名词）', bZh: '呼吸（动词）' },
      { a: 'bath', b: 'bathe', aZh: '洗澡（名词）', bZh: '洗澡（动词）' },
      { a: 'cloth', b: 'clothe', aZh: '布', bZh: '给…穿衣' },
      { a: 'wreath', b: 'wreathe', aZh: '花环', bZh: '环绕' },
      { a: 'loath', b: 'loathe', aZh: '不情愿的', bZh: '厌恶' },
      { a: 'sooth', b: 'soothe', aZh: '真实（古）', bZh: '安慰' },
      { a: 'sheath', b: 'sheathe', aZh: '鞘', bZh: '插入' },
    ],
  },
  {
    id: 'r-l',
    title: '/r/ 对 /l/',
    subtitle: '卷舌不碰上腭 vs 舌尖顶上齿龈',
    tip: '/r/ 舌尖向上卷起但不碰到上腭，嘴唇略收圆（right）；/l/ 舌尖顶住上齿龈，气流从舌头两侧出来（light）。别把 right 读成 light。',
    pairs: [
      { a: 'right', b: 'light', aZh: '右边', bZh: '光' },
      { a: 'road', b: 'load', aZh: '路', bZh: '装载' },
      { a: 'rice', b: 'lice', aZh: '米饭', bZh: '虱子' },
      { a: 'rock', b: 'lock', aZh: '岩石', bZh: '锁' },
      { a: 'red', b: 'led', aZh: '红色', bZh: '带领（过去式）' },
      { a: 'rain', b: 'lane', aZh: '雨', bZh: '车道' },
      { a: 'read', b: 'lead', aZh: '读', bZh: '领导' },
      { a: 'grass', b: 'glass', aZh: '草', bZh: '玻璃' },
      { a: 'fry', b: 'fly', aZh: '油炸', bZh: '飞' },
      { a: 'collect', b: 'correct', aZh: '收集', bZh: '正确的' },
    ],
  },
  {
    id: 'v-w',
    title: '/v/ 对 /w/',
    subtitle: '上齿咬下唇 vs 双唇收圆',
    tip: '/v/ 上齿轻咬下唇、声带震动（vest）；/w/ 双唇收圆向前噘，牙齿不碰嘴唇（west）。别把 very 读成 wery。',
    pairs: [
      { a: 'vest', b: 'west', aZh: '背心', bZh: '西边' },
      { a: 'vine', b: 'wine', aZh: '藤蔓', bZh: '葡萄酒' },
      { a: 'veil', b: 'whale', aZh: '面纱', bZh: '鲸鱼' },
      { a: 'verse', b: 'worse', aZh: '诗节', bZh: '更糟的' },
      { a: 'very', b: 'wary', aZh: '非常', bZh: '警惕的' },
      { a: 'vet', b: 'wet', aZh: '兽医', bZh: '湿的' },
      { a: 'vent', b: 'went', aZh: '通风口', bZh: '去（过去式）' },
      { a: 'vow', b: 'wow', aZh: '誓言', bZh: '哇' },
      { a: 'vile', b: 'while', aZh: '卑鄙的', bZh: '当…时' },
      { a: 'veal', b: 'wheel', aZh: '小牛肉', bZh: '轮子' },
    ],
  },
  {
    id: 'i-short',
    title: '/iː/ 对 /ɪ/',
    subtitle: '长音咧嘴 vs 短音放松',
    tip: '/iː/ 嘴角向两边拉开像微笑、音要拖长（sheep）；/ɪ/ 嘴型放松、短促收住（ship），不要拖长，也不要读成中文的“衣”。',
    pairs: [
      { a: 'sheep', b: 'ship', aZh: '羊', bZh: '船' },
      { a: 'seat', b: 'sit', aZh: '座位', bZh: '坐' },
      { a: 'beat', b: 'bit', aZh: '打', bZh: '一点' },
      { a: 'feel', b: 'fill', aZh: '感觉', bZh: '填满' },
      { a: 'leave', b: 'live', aZh: '离开', bZh: '居住' },
      { a: 'steal', b: 'still', aZh: '偷', bZh: '仍然' },
      { a: 'peel', b: 'pill', aZh: '剥皮', bZh: '药片' },
      { a: 'heel', b: 'hill', aZh: '脚跟', bZh: '小山' },
      { a: 'teen', b: 'tin', aZh: '青少年', bZh: '锡罐' },
      { a: 'seek', b: 'sick', aZh: '寻找', bZh: '生病的' },
    ],
  },
  {
    id: 'ae-e',
    title: '/æ/ 对 /e/',
    subtitle: '大开口 vs 小开口',
    tip: '/æ/ 下巴放低、嘴张到大约两指宽，嘴角向两边（bad）；/e/ 上下齿之间约一指宽，开口较小（bed）。',
    pairs: [
      { a: 'bad', b: 'bed', aZh: '坏的', bZh: '床' },
      { a: 'man', b: 'men', aZh: '男人', bZh: '男人们' },
      { a: 'sad', b: 'said', aZh: '难过的', bZh: '说（过去式）' },
      { a: 'pan', b: 'pen', aZh: '平底锅', bZh: '钢笔' },
      { a: 'bag', b: 'beg', aZh: '包', bZh: '乞求' },
      { a: 'dad', b: 'dead', aZh: '爸爸', bZh: '死的' },
      { a: 'sat', b: 'set', aZh: '坐（过去式）', bZh: '放置' },
      { a: 'sand', b: 'send', aZh: '沙子', bZh: '发送' },
      { a: 'tan', b: 'ten', aZh: '晒黑', bZh: '十' },
      { a: 'had', b: 'head', aZh: '有（过去式）', bZh: '头' },
    ],
  },
  {
    id: 'n-ng',
    title: '/n/ 对 /ŋ/',
    subtitle: '舌尖顶上齿龈 vs 舌根抬向软腭',
    tip: '/n/ 舌尖顶住上齿龈、气流从鼻子出来（sin）；/ŋ/ 舌尖放下、舌根抬起贴向软腭、嘴巴微开（sing）。词尾 -ng 别多加一个 /g/。',
    pairs: [
      { a: 'sin', b: 'sing', aZh: '罪过', bZh: '唱歌' },
      { a: 'ban', b: 'bang', aZh: '禁止', bZh: '巨响' },
      { a: 'thin', b: 'thing', aZh: '薄的', bZh: '东西' },
      { a: 'ran', b: 'rang', aZh: '跑（过去式）', bZh: '响铃（过去式）' },
      { a: 'win', b: 'wing', aZh: '赢', bZh: '翅膀' },
      { a: 'ton', b: 'tongue', aZh: '吨', bZh: '舌头' },
      { a: 'kin', b: 'king', aZh: '亲属', bZh: '国王' },
      { a: 'son', b: 'song', aZh: '儿子', bZh: '歌' },
      { a: 'pin', b: 'ping', aZh: '别针', bZh: '乒乓声' },
      { a: 'fan', b: 'fang', aZh: '风扇', bZh: '尖牙' },
    ],
  },
  {
    id: 'linking-flap',
    title: '连读 · 失爆 · 闪音',
    subtitle: '句子不是逐词念的',
    tip: '辅音结尾接元音开头常连读（take it easy 听起来像 ta-kei-tea-sy）；/p t k b d g/ 后面紧跟辅音时只做口型、不送气（失去爆破）；美音里两个元音之间的 /t/、/d/ 常读成轻快的闪音，所以下面这些词对听起来几乎一样。',
    pairs: [
      { a: 'writer', b: 'rider', aZh: '作家', bZh: '骑手' },
      { a: 'latter', b: 'ladder', aZh: '后者', bZh: '梯子' },
      { a: 'bitter', b: 'bidder', aZh: '苦的', bZh: '出价人' },
      { a: 'petal', b: 'pedal', aZh: '花瓣', bZh: '踏板' },
      { a: 'metal', b: 'medal', aZh: '金属', bZh: '奖牌' },
      { a: 'matter', b: 'madder', aZh: '事情', bZh: '更生气（mad 比较级）' },
      { a: 'letter', b: 'leader', aZh: '信', bZh: '领导者' },
      { a: 'atom', b: 'Adam', aZh: '原子', bZh: '亚当' },
      { a: 'shutter', b: 'shudder', aZh: '百叶窗', bZh: '发抖' },
      { a: 'betting', b: 'bedding', aZh: '打赌', bZh: '床上用品' },
    ],
  },
];

const GROUP_IDS = new Set(PRONUNCIATION_GROUPS.map((g) => g.id));

export function clinicGroupById(id) {
  return PRONUNCIATION_GROUPS.find((g) => g.id === id) || null;
}

export function sanitizePronunciationDone(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const [id, ts] of Object.entries(src)) {
    if (!GROUP_IDS.has(id)) continue;
    const n = Number(ts);
    if (Number.isFinite(n) && n > 0) out[id] = n;
  }
  return out;
}
