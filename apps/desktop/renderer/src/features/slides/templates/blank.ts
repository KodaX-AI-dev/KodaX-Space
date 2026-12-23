import type { SlideContent } from '@kodax-space/space-ipc-schema';

/** Pages to add by hand, one per layout, with words to type over. */
export function blankPages(locale: string): readonly SlideContent[] {
  const zh = locale.startsWith('zh');
  const say = (chinese: string, english: string): string => (zh ? chinese : english);
  const title = say('这一页的标题', 'Title of this page');
  const eyebrow = say('小标签', 'Topic');
  const heading = say('小标题', 'Heading');
  const body = say('在这里写一两句说明。', 'A sentence or two here.');
  const point = say('写一条要点', 'One point');
  const [a, b, c] = [say('第一项', 'First'), say('第二项', 'Second'), say('第三项', 'Third')];
  const names = [a, b, c] as const;
  return [
    { layout: 'points', title, items: [point, point, point] },
    {
      layout: 'cards',
      eyebrow,
      title,
      items: names.map((name) => ({ eyebrow: name, heading, body })),
      mark: 1,
    },
    {
      layout: 'figure',
      eyebrow,
      value: '00%',
      title: say('这个数字说明了什么', 'What this number says'),
      items: names.map((label) => ({ value: '00', label })),
    },
    { layout: 'numbers', eyebrow, title, items: names.map((label) => ({ value: '00', label })) },
    {
      layout: 'chart',
      eyebrow,
      title,
      chart: 'area',
      categories: [...names],
      series: [{ name: say('数据', 'Data'), values: [30, 42, 56] }],
      mark: c,
      figure: { value: '+00%', label: say('最重要的变化', 'The change that matters') },
      points: [point, point],
    },
    {
      layout: 'table',
      eyebrow,
      title,
      rows: [
        [say('项目', 'Item'), a, b],
        [a, '0', '0'],
        [b, '0', '0'],
        [c, '0', '0'],
      ],
    },
    {
      layout: 'steps',
      eyebrow,
      title,
      items: names.map((when) => ({ when, heading, body })),
    },
    {
      layout: 'compare',
      eyebrow,
      title,
      left: { heading, points: [point, point] },
      right: { heading, points: [point, point] },
    },
    { layout: 'statement', title: say('最重要的一句话', 'The one thing to remember'), body },
    {
      layout: 'quote',
      title: say('在这里写下别人说过的一句话。', 'Something someone said.'),
      by: say('姓名', 'Name'),
      role: say('身份、时间', 'Who and when'),
    },
    { layout: 'section', eyebrow, title: say('下一部分', 'Next part') },
    {
      layout: 'closing',
      eyebrow,
      title: say('接下来要做的事', 'What happens next'),
      actions: names.map((when) => ({ when, what: point, who: say('负责人', 'Owner') })),
    },
  ];
}
