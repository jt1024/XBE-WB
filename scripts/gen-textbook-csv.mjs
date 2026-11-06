/**
 * 生成整册可直接导入的 CSV（对应课本两个附录）：
 *   docs/textbook-wordlist-full.csv  ← Word List p93-96（Unit 1-7 + Review）
 *   docs/textbook-chunks-full.csv   ← Chunks and Sentence Stems p97-101
 *   docs/textbook-full.csv          ← 上两者合并、单表头（家长后台一次粘贴导入用这个）
 *
 * 已录入的 Unit 1-4 单词、Unit 1-3 词组/句型从旧 CSV 原样读入，
 * 本文件只维护后续补齐的部分。教材中文释义以课本为准；例句、同类句型为家庭学习自编。
 * 用法：node scripts/gen-textbook-csv.mjs
 *
 * 【已退役 · 2026-11-06】本脚本依赖的两份早期分附录 CSV 已在 docs/ 清理时移除，
 * 且整册文件已归位为 docs/textbooks/jkj-gz-g5a-en.csv（唯一手工维护的内容源）。
 * 重跑会 ENOENT，即使补回输入也会覆盖手工修订，因此直接拒绝执行。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

console.error('[已退役] 该脚本不再运行。请直接编辑 docs/textbooks/jkj-gz-g5a-en.csv；它是唯一手工维护的内容源，重跑生成脚本会覆盖手工修订。')
process.exit(1)

const root = fileURLToPath(new URL('..', import.meta.url))
const docs = path.join(root, 'docs')
const PREFIX = '教科版（广州） 五年级上册 · '
const HEADER = ['单元', '类型', '英文', '中文', '音标', '例句', '例句翻译']

function splitLine(line) {
  const out = []
  let cur = ''
  let inQ = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++ }
      else inQ = !inQ
    } else if (c === ',' && !inQ) { out.push(cur); cur = '' }
    else cur += c
  }
  out.push(cur)
  return out.map((x) => x.trim())
}

function readRows(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const rows = []
  for (const line of text.split(/\r?\n/).filter((l) => l.trim())) {
    const cols = splitLine(line)
    if (/单元/.test(cols[0]) && /类型/.test(cols[1] || '')) continue
    while (cols.length < 7) cols.push('')
    rows.push(cols.slice(0, 7))
  }
  return rows
}

function esc(v) {
  const s = String(v ?? '')
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function writeCsv(file, rows) {
  fs.writeFileSync(file, [HEADER, ...rows].map((r) => r.map(esc).join(',')).join('\n') + '\n', 'utf8')
}

function stat(label, rows) {
  const byUnit = new Map()
  const byType = new Map()
  for (const r of rows) {
    byUnit.set(r[0], (byUnit.get(r[0]) || 0) + 1)
    byType.set(r[1], (byType.get(r[1]) || 0) + 1)
  }
  console.log(`${label}：${rows.length} 条`)
  for (const [k, v] of byUnit) console.log(`   ${k.replace(PREFIX, '')}: ${v}`)
  console.log(`   类型：${[...byType].map(([k, v]) => `${k} ${v}`).join(' · ')}`)
}

// ── 补齐的单词：Unit 5-7 + Review（单元, 英文, 中文, 音标, 例句, 例句翻译） ──
const NEW_WORDS = [
  ['Unit 5', 'low', '低的', '/ləʊ/', 'The temperature is very low today.', '今天气温很低。'],
  ['Unit 5', 'high', '高的', '/haɪ/', 'The kite is flying high in the sky.', '风筝在天上飞得很高。'],
  ['Unit 5', 'degree', '度数', '/dɪˈɡriː/', 'It is ten degrees below zero.', '气温是零下十度。'],
  ['Unit 5', 'below', '低于；在……下面', '/bɪˈləʊ/', 'The temperature is below zero in Harbin.', '哈尔滨的气温在零度以下。'],
  ['Unit 5', 'cap', '帽子', '/kæp/', 'He wears a blue cap.', '他戴着一顶蓝色帽子。'],
  ['Unit 5', 'skirt', '裙子', '/skɜːt/', 'My sister has a new skirt.', '我妹妹有一条新裙子。'],
  ['Unit 5', 'pair', '条；双', '/peə/', 'I need a pair of warm shoes.', '我需要一双保暖的鞋。'],
  ['Unit 5', 'shorts', '短裤', '/ʃɔːts/', 'He wears shorts in summer.', '他夏天穿短裤。'],
  ['Unit 5', 'cloudy', '多云的', '/ˈklaʊdi/', 'It is cloudy today.', '今天多云。'],
  ['Unit 5', 'temperature', '温度', '/ˈtemprətʃə/', 'What is the temperature today?', '今天温度是多少？'],
  ['Unit 5', 'hat', '帽子', '/hæt/', 'Put on your hat before you go out.', '出门前戴上帽子。'],
  ['Unit 5', 'scarf', '围巾', '/skɑːf/', 'She wears a red scarf in winter.', '她冬天戴一条红围巾。'],
  ['Unit 5', 'sunny', '晴朗的', '/ˈsʌni/', 'It is sunny and warm.', '天气晴朗暖和。'],
  ['Unit 5', 'may', '可以；可能', '/meɪ/', 'It may snow tomorrow.', '明天可能会下雪。'],
  ['Unit 6', 'hotel', '酒店', '/həʊˈtel/', 'The hotel is near the station.', '酒店在车站附近。'],
  ['Unit 6', 'photo', '照片', '/ˈfəʊtəʊ/', 'I took a photo of the moon.', '我拍了一张月亮的照片。'],
  ['Unit 6', 'ride', '旅途；骑', '/raɪd/', 'We had a fun ride on the bus.', '我们坐公交车的旅途很开心。'],
  ['Unit 6', 'astronaut', '航天员', '/ˈæstrənɔːt/', 'The astronaut walks on the moon.', '航天员在月球上行走。'],
  ['Unit 6', 'farm', '农场', '/fɑːm/', 'There is a space farm on the moon.', '月球上有一个太空农场。'],
  ['Unit 6', 'travel', '旅行', '/ˈtrævl/', 'I want to travel to space.', '我想去太空旅行。'],
  ['Unit 6', 'country', '国家', '/ˈkʌntri/', 'China is a big country.', '中国是个大国。'],
  ['Unit 6', 'future', '将来的；未来', '/ˈfjuːtʃə/', 'In the future, people may live on the moon.', '将来人们可能住在月球上。'],
  ['Unit 6', 'bag', '包；袋', '/bæɡ/', 'Put your books in the bag.', '把书放进包里。'],
  ['Unit 6', 'moon', '月亮；月球', '/muːn/', 'The moon is bright tonight.', '今晚月亮很亮。'],
  ['Unit 6', 'life', '生活；生命', '/laɪf/', 'Life in space is different.', '太空里的生活不一样。'],
  ['Unit 6', 'Earth', '地球', '/ɜːθ/', 'The Earth is our home.', '地球是我们的家。'],
  ['Unit 7', 'draw', '画', '/drɔː/', 'Draw a line on the bottle.', '在瓶子上画一条线。'],
  ['Unit 7', 'cut', '切；割', '/kʌt/', 'Cut the paper along the line.', '沿着线剪纸。'],
  ['Unit 7', 'along', '沿着', '/əˈlɒŋ/', 'Walk along the road.', '沿着这条路走。'],
  ['Unit 7', 'feeder', '喂食器', '/ˈfiːdə/', 'We made a bird feeder.', '我们做了一个喂鸟器。'],
  ['Unit 7', 'bottle', '瓶子', '/ˈbɒtl/', 'This is a used plastic bottle.', '这是一个用过的塑料瓶。'],
  ['Unit 7', 'plastic', '塑料的', '/ˈplæstɪk/', "Don't use too many plastic bags.", '别用太多塑料袋。'],
  ['Unit 7', 'hole', '洞', '/həʊl/', 'Make a small hole in the bottle.', '在瓶子上戳一个小洞。'],
  ['Unit 7', 'dry', '干燥的', '/draɪ/', 'Keep the food dry.', '保持食物干燥。'],
  ['Unit 7', 'windy', '多风的', '/ˈwɪndi/', 'It is windy today.', '今天风很大。'],
  ['Unit 7', 'glue', '黏合；胶水', '/ɡluː/', 'Use glue to stick the paper.', '用胶水把纸粘上。'],
  ['Unit 7', 'plate', '盘子', '/pleɪt/', 'Put the cake on the plate.', '把蛋糕放在盘子上。'],
  ['Review', 'camp', '露营', '/kæmp/', 'We camp near the river.', '我们在河边露营。'],
  ['Review', 'hike', '远足', '/haɪk/', "Let's go for a hike in the hills.", '我们去山里远足吧。'],
  ['Review', 'hill', '小山', '/hɪl/', 'There is a small hill behind the camp.', '营地后面有座小山。'],
  ['Review', 'local', '当地的', '/ˈləʊkl/', 'We try the local food.', '我们尝尝当地的食物。'],
  ['Review', 'river', '河', '/ˈrɪvə/', 'The river is deep here.', '这里的河很深。'],
  ['Review', 'forest', '森林', '/ˈfɒrɪst/', 'We walk in the forest.', '我们在森林里走。'],
  ['Review', 'deep', '深的', '/diːp/', "Don't swim in deep water.", '别在深水里游泳。'],
  ['Review', 'bowl', '碗；盆', '/bəʊl/', 'Put the soup in a bowl.', '把汤盛到碗里。'],
  ['Review', 'rope', '绳子', '/rəʊp/', 'Tie the bag with a rope.', '用绳子把袋子系好。'],
  ['Review', 'pen', '钢笔', '/pen/', 'I write with a pen.', '我用钢笔写字。'],
  ['Review', 'glass', '玻璃', '/ɡlɑːs/', 'The bottle is made of glass.', '这个瓶子是玻璃做的。'],
]

// ── 补齐的词组/句型：Unit 4-7 + Review（单元, 类型, 英文, 中文, 例句或同类句型, 翻译） ──
const NEW_CHUNKS = [
  // Unit 4 · Here Comes a Typhoon!
  ['Unit 4', '词组', 'heavy rain', '大雨', 'We stayed at home because of the heavy rain.', '因为下大雨我们待在家里。'],
  ['Unit 4', '词组', 'stay away from trees', '远离树木', 'Stay away from trees in a typhoon.', '台风天要远离树木。'],
  ['Unit 4', '词组', 'turn off the lights', '关灯', 'Please turn off the lights before you leave.', '离开前请关灯。'],
  ['Unit 4', '词组', 'wear a colourful raincoat', '穿彩色的雨衣', 'I wear a colourful raincoat on rainy days.', '下雨天我穿彩色雨衣。'],
  ['Unit 4', '词组', 'bring everything inside', '把所有东西都拿到室内', 'Bring everything inside before the storm comes.', '暴风雨来之前把所有东西都拿进屋。'],
  ['Unit 4', '词组', 'watch your step', '注意脚下', 'Watch your step on the wet floor.', '地板湿，注意脚下。'],
  ['Unit 4', '词组', 'stay indoors', '待在室内', 'We should stay indoors when the typhoon comes.', '台风来时我们应该待在室内。'],
  ['Unit 4', '词组', 'keep safe', '保持安全', 'Follow these rules to keep safe.', '遵守这些规则保证安全。'],
  ['Unit 4', '例句', 'What will you do?', '你会做什么？', 'What will she do?', '她会做什么？'],
  ['Unit 4', '例句', 'I will ...', '我会……', 'I will stay at home.', '我会待在家里。'],
  ['Unit 4', '例句', 'What should we do to keep safe at home?', '我们在家要怎么做才能保证安全？', 'What should we do to keep safe at school?', '我们在学校要怎么做才能保证安全？'],
  ['Unit 4', '例句', 'What about outdoors?', '在户外该怎么办呢？', 'What about the windows?', '窗户怎么办呢？'],
  ['Unit 4', '例句', 'A typhoon is coming/landing.', '台风即将来临/登陆。', 'A storm is coming.', '暴风雨要来了。'],
  ['Unit 4', '例句', 'Please remember to ...', '请记得……（做某事）。', 'Please remember to close the windows.', '请记得关窗。'],
  ['Unit 4', '例句', '... is better than ...', '……比……好。', 'Staying indoors is better than going out.', '待在室内比外出好。'],
  ['Unit 4', '例句', 'Make sure ...', '确保……', 'Make sure the door is closed.', '确保门关好了。'],
  ['Unit 4', '例句', 'If you happen to ...', '如果你碰巧……', 'If you happen to be outside, go home quickly.', '如果你碰巧在外面，赶快回家。'],
  ['Unit 4', '例句', "You'll need/want to ...", '你将需要……', "You'll need to take an umbrella.", '你会需要带把伞。'],
  // Unit 5 · A Trip to Harbin
  ['Unit 5', '词组', 'ten degrees below zero', '零下 10 摄氏度', 'It is ten degrees below zero in Harbin.', '哈尔滨零下十摄氏度。'],
  ['Unit 5', '词组', 'a lot of clothes', '许多衣服', 'You need a lot of clothes in winter.', '冬天你需要很多衣服。'],
  ['Unit 5', '词组', 'a pair of warm shoes', '一双保暖的鞋', 'Take a pair of warm shoes with you.', '带上一双保暖的鞋。'],
  ['Unit 5', '例句', 'It will be ... degree(s) on Friday.', '周五的气温会是……摄氏度。', 'It will be five degrees on Friday.', '周五气温会是五摄氏度。'],
  ['Unit 5', '例句', "I'll need warm clothes, such as ...", '我需要保暖的衣服，比如……', "I'll need warm clothes, such as a coat and a scarf.", '我需要保暖的衣服，比如外套和围巾。'],
  ['Unit 5', '例句', "You'd better take ... with you.", '你最好带上……', "You'd better take a hat with you.", '你最好带顶帽子。'],
  ['Unit 5', '例句', 'Will I need ...?', '我需要……吗？', 'Will I need a thick coat?', '我需要厚外套吗？'],
  ['Unit 5', '例句', "Yes, you will. / No, you won't.", '是的，你需要。/ 不，你不需要。', "Yes, I will. / No, I won't.", '是的，我会。/ 不，我不会。'],
  ['Unit 5', '例句', 'Hello, this is ... May I speak to ...?', '你好，我是……。我能和……通话吗？', 'Hello, this is Ben. May I speak to Janet?', '你好，我是本。我能和珍妮特通话吗？'],
  ['Unit 5', '例句', "Hey, it's ...", '你好，我是……', "Hey, it's Ben.", '你好，我是本。'],
  ['Unit 5', '例句', 'Hey, ... How are you?', '嘿，……（人名）。你还好吗？', 'Hey, Janet. How are you?', '嘿，珍妮特。你还好吗？'],
  ['Unit 5', '例句', "I'm calling to ask ...", '我打电话来是想问……', "I'm calling to ask about the weather.", '我打电话来想问问天气。'],
  ['Unit 5', '例句', "I'm good. Oh, for that ...", '我很好。哦，那件事……', "I'm good. Oh, for that, let me check.", '我很好。哦，那件事，我查一下。'],
  // Unit 6 · Space Travel
  ['Unit 6', '词组', 'go on a spacewalk', '太空行走', 'The astronaut will go on a spacewalk.', '航天员将进行太空行走。'],
  ['Unit 6', '词组', 'watch the sunrise', '看日出', 'We watch the sunrise from the spaceship.', '我们从宇宙飞船上看日出。'],
  ['Unit 6', '词组', 'work with a space robot', '与太空机器人一起工作', 'I want to work with a space robot.', '我想和太空机器人一起工作。'],
  ['Unit 6', '词组', 'talk to astronauts', '与航天员交谈', 'We can talk to astronauts online.', '我们可以在线和航天员交谈。'],
  ['Unit 6', '词组', 'try space food and drinks', '品尝太空食品和饮料', 'You can try space food and drinks there.', '你可以在那里品尝太空食品和饮料。'],
  ['Unit 6', '词组', 'visit the space farm', '参观太空农场', 'We will visit the space farm tomorrow.', '我们明天参观太空农场。'],
  ['Unit 6', '词组', 'a space trip', '一次太空之旅', 'A space trip takes many days.', '一次太空之旅要花很多天。'],
  ['Unit 6', '词组', 'the moon and the stars', '月亮和繁星', 'You can see the moon and the stars clearly.', '你能清楚地看到月亮和繁星。'],
  ['Unit 6', '词组', 'the difference between ... and ...', '……和……的区别', 'What is the difference between the Earth and the moon?', '地球和月球的区别是什么？'],
  ['Unit 6', '词组', 'check in', '登记入住', 'We check in at the space hotel.', '我们在太空酒店登记入住。'],
  ['Unit 6', '词组', 'take photos of Earth', '拍摄地球的照片', 'I want to take photos of Earth.', '我想拍地球的照片。'],
  ['Unit 6', '词组', 'take a ride on a spaceship', '乘坐宇宙飞船', 'We take a ride on a spaceship.', '我们乘坐宇宙飞船。'],
  ['Unit 6', '词组', 'live like an astronaut', '像航天员一样生活', 'You can live like an astronaut here.', '在这里你可以像航天员一样生活。'],
  ['Unit 6', '例句', "You'll see ...", '你将看到……', "You'll see the blue Earth.", '你将看到蓝色的地球。'],
  ['Unit 6', '例句', "You'll get to ...", '你将可以……', "You'll get to try space food.", '你将可以品尝太空食品。'],
  ['Unit 6', '例句', 'You can ...', '你可以……', 'You can take photos there.', '你可以在那里拍照。'],
  ['Unit 6', '例句', "We can ... (in) ... However, we can't do that (in) ...", '我们可以在……（地点）……（做某事）。然而，我们不能在……（地点）那么做。', "We can run on Earth. However, we can't do that in space.", '我们可以在地球上跑步，然而不能在太空那么做。'],
  ['Unit 6', '例句', 'We can ... both (in) ... and (in) ...', '我们在……和……都可以……（做某事）。', 'We can read books both at home and at school.', '我们在家和学校都可以读书。'],
  // Unit 7 · Make a Bird Feeder
  ['Unit 7', '词组', 'make a bird feeder', '做一个喂鸟器', "Let's make a bird feeder with a bottle.", '我们用瓶子做个喂鸟器吧。'],
  ['Unit 7', '词组', 'draw cutting lines', '绘制切割线', 'First, draw cutting lines on the bottle.', '先在瓶子上画切割线。'],
  ['Unit 7', '词组', 'put food inside', '把食物放进去', 'Put food inside the feeder.', '把食物放进喂食器里。'],
  ['Unit 7', '词组', 'place it in a tree', '把它放在树上', 'Place it in a tree near the window.', '把它放在窗边的树上。'],
  ['Unit 7', '词组', 'cut along the lines', '沿着线剪', 'Cut along the lines carefully.', '小心地沿着线剪。'],
  ['Unit 7', '词组', 'a used plastic bottle', '一个用过的塑料瓶', 'Find a used plastic bottle.', '找一个用过的塑料瓶。'],
  ['Unit 7', '词组', 'keep food dry', '保持食物干燥', 'The cap helps keep food dry.', '瓶盖能帮着保持食物干燥。'],
  ['Unit 7', '词组', 'stay still on windy days', '在大风天保持不动', 'The feeder must stay still on windy days.', '喂食器在大风天必须保持不动。'],
  ['Unit 7', '词组', 'last for weeks', '持续数周', 'The food can last for weeks.', '这些食物能维持好几周。'],
  ['Unit 7', '例句', 'What do you think of this bird feeder?', '你觉得这个喂鸟器怎么样？', 'What do you think of this model plane?', '你觉得这架飞机模型怎么样？'],
  ['Unit 7', '例句', 'I will first ...', '我将首先……', 'I will first wash the bottle.', '我先洗瓶子。'],
  ['Unit 7', '例句', 'Next, I will need to ...', '接下来，我将需要……', 'Next, I will need to cut the bottle.', '接下来，我需要剪开瓶子。'],
  ['Unit 7', '例句', "Then, I'll just ...", '然后，我将……', "Then, I'll just put the food in.", '然后，我就把食物放进去。'],
  ['Unit 7', '例句', 'Finally, ...', '最后，……', 'Finally, hang it in a tree.', '最后，把它挂在树上。'],
  // Review · Let's Go Camping!
  ['Review', '词组', 'watch out for ...', '小心……', 'Watch out for the deep river.', '小心那条很深的河。'],
  ['Review', '词组', 'find an old potato', '找一个老土豆', 'Find an old potato with eyes.', '找一个有芽眼的老土豆。'],
  ['Review', '词组', 'put it into the soil', '放进土里', 'Put it into the soil in the bowl.', '把它放进碗里的土中。'],
  ['Review', '词组', 'water the plant', '给植物浇水', 'Water the plant every two days.', '每两天给植物浇一次水。'],
  ['Review', '词组', 'put it under the sunlight', '把它放在阳光下', 'Put it under the sunlight in the morning.', '早上把它放在阳光下。'],
  ['Review', '词组', 'cut it in half', '把它对半切开', 'Cut it in half with a knife.', '用小刀把它对半切开。'],
  ['Review', '词组', 'look for the eyes', '找到出芽点', 'Look for the eyes on the potato.', '找到土豆上的出芽点。'],
  ['Review', '词组', 'a plastic bag', '一个塑料袋', 'Put the bottle in a plastic bag.', '把瓶子放进塑料袋里。'],
  ['Review', '词组', 'a glass bottle', '一个玻璃瓶', 'A glass bottle is heavy but clear.', '玻璃瓶很重但透明。'],
]

const wordRows = [
  ...readRows(path.join(docs, 'wordlist-unit1-4-full.csv')),
  ...NEW_WORDS.map(([u, en, zh, ipa, ex, exZh]) => [PREFIX + u, '单词', en, zh, ipa, ex, exZh]),
]
const chunkRows = [
  ...readRows(path.join(docs, 'wordlist-unit1-3-phrases.csv')),
  ...NEW_CHUNKS.map(([u, t, en, zh, ex, exZh]) => [PREFIX + u, t, en, zh, '', ex, exZh]),
]

const wordOut = path.join(docs, 'textbook-wordlist-full.csv')
const chunkOut = path.join(docs, 'textbook-chunks-full.csv')
const allOut = path.join(docs, 'textbook-full.csv')
writeCsv(wordOut, wordRows)
writeCsv(chunkOut, chunkRows)
writeCsv(allOut, [...wordRows, ...chunkRows])

stat('Word List', wordRows)
stat('Chunks and Sentence Stems', chunkRows)
console.log(`\n已写出：\n  ${wordOut}\n  ${chunkOut}\n  ${allOut}（整册 ${wordRows.length + chunkRows.length} 条，单表头）`)
