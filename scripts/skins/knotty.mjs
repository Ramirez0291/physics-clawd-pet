// OpenAI / GPT 官方六瓣回旋结像素版「OpenAI · 六花结」：node scripts/skins/knotty.mjs [预览.png]
// 按原图 42×42 精确采样六股交织莫比乌斯花瓣与中心正六边形负空间（黑带白芯，深浅桌面皆高对比）；
// 无手脚无眼的纯粹几何图腾，移动时沿接触面无滑动精准滚动前进（rollWalk），思考时如星盘般匀速旋转！

import { build, layer } from '../pixel-skin.mjs';

const palette = {
  body: '#161920',
  black: '#161920',
  white: '#ffffff',
};

const legend = {
  K: 'black',
  W: 'white',
};

const knot = layer(
  [
    '...............KKKKKKK....................',
    '.............KKKKKKKKKKK..................',
    '............KKKKKKKKKKKKKK................',
    '...........KKKKKWWWWWWKKKKKKKKK...........',
    '..........KKKKWWWWWWWWWWKKKKKKKKKK........',
    '.........KKKKWWWWWWWWWKKKKKKKKKKKKKK......',
    '.........KKKWWWWWWWWKKKKKKKWWWWKKKKKK.....',
    '........KKKKWWWWWWWKKKKKKWWWWWWWWWKKKK....',
    '.....KKKKKKWWWWWWKKKKKKWWWWWWWWWWWWKKK....',
    '....KKKKKKKWWWWKKKKKKWWWWWWWWWWWWWWWKKK...',
    '...KKKKKKKKWWWKKKKKWWWWWWWKKKWWWWWWWKKK...',
    '..KKKKWWKKKWWWKKKKWWWWWWWKKKKKWWWWWWWKKK..',
    '.KKKKWWWKKKWWWKKKWWWWWWKKKKKKKKKWWWWWKKK..',
    '.KKKWWWWKKKWWWKKKWWWWKKKKWWWKKKKKKWWWKKK..',
    '.KKKWWWWKKKWWWKKKWWKKKKKWWWWWWKKKKKKWKKK..',
    'KKKWWWWWKKKWWWKKKWKKKKKKKWWWWWWWKKKKKKKK..',
    'KKKWWWWWKKKWWWKKKKKKWWKKKKWWWWWWWKKKKKKK..',
    'KKKWWWWWKKKWWWKKKKWWWWWWKKKKWWWWWWWKKKKK..',
    'KKKWWWWWKKKWWWKKKWWWWWWWWKKKKKWWWWWWWKKK..',
    'KKKWWWWWKKKWWWKKKWWWWWWWWWKKKKKKWWWWWKKKK.',
    'KKKWWWWWKKKWWWKKKWWWWWWWWWKKWKKKKWWWWWKKK.',
    '.KKKWWWWWKKKKWKKKWWWWWWWWWKKWWWKKKWWWWWKKK',
    '.KKKKWWWWWKKKKKKKWWWWWWWWWKKWWWKKKWWWWWKKK',
    '..KKKWWWWWWWKKKKKWWWWWWWWWKKWWWKKKWWWWWKKK',
    '..KKKKKWWWWWWWKKKKWWWWWWKKKKWWWKKKWWWWWKKK',
    '...KKKKKKWWWWWWWKKKKWWKKKKKKWWWKKKWWWWWKKK',
    '..KKKKKKKKWWWWWWWKKKKKKKKWKKWWWKKKWWWWWKKK',
    '..KKKWKKKKKKWWWWWWWKKKKWWWKKWWWKKKWWWWKKKK',
    '..KKKWWWKKKKKKWWWKKKKWWWWWKKWWWKKKWWWWKKK.',
    '..KKKWWWWWKKKKKKKKKWWWWWWWKKWWWKKKWWWKKKK.',
    '...KKKWWWWWWKKKKKKWWWWWWWKKKWWWKKKWWKKKK..',
    '...KKKWWWWWWWKKKWWWWWWWKKKKKWWWKKKKKKKK...',
    '...KKKKWWWWWWWWWWWWWWKKKKKKWWWWKKKKKKK....',
    '....KKKWWWWWWWWWWWWWKKKKKWWWWWWKKKKKK.....',
    '....KKKKKWWWWWWWWWKKKKKKWWWWWWWKKKK.......',
    '.....KKKKKWWWWWWKKKKKKWWWWWWWWKKK.........',
    '......KKKKKKKKKKKKKKWWWWWWWWWKKKK.........',
    '........KKKKKKKKKKKWWWWWWWWWKKKK..........',
    '..........KKKKKKKKKKWWWWWWWKKKK...........',
    '................KKKKKKKKKKKKKK............',
    '.................KKKKKKKKKKKK.............',
    '....................KKKKKKK...............',
  ],
  0,
  0,
);

const skin = build({
  id: 'knotty',
  name: 'OpenAI · 六花结',
  description: '原图级像素复刻 OpenAI 六瓣交织回旋结：纯正黑带白芯几何图腾，移动时如精密齿轮般沿窗台与地面滚动前进，思考时匀速回旋，憋大招时泛起呼吸光晕（同人皮肤，非官方）',
  category: 'creature',
  rollWalk: true,
  laptop: 'side',
  palette,
  legend,
  actions: ['laptop', 'ponder', 'read', 'write', 'guard', 'stocks', 'coin', 'think'],
  parts: [{ id: 'body', role: 'body', art: knot }],
  out: new URL('../../skins/knotty/skin.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  preview: process.argv[2],
});

console.log(`Generated ${skin.id}: ${skin.grid[0]}x${skin.grid[1]} cells, ${skin.parts.length} parts`);
