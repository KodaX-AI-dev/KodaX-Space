import assert from 'node:assert/strict';
import test from 'node:test';
import { SheetCalc, SheetError } from '@kodax-space/space-ipc-schema';
import { likelyTemplate, sheetTemplatePrompt, splitSheetTemplate } from '../sheetTemplateChoice.js';
import { bookOfTemplate, SHEET_TEMPLATES, sheetTemplateText } from './index.js';

for (const locale of ['zh-CN', 'en'])
  test(`every template is a whole workbook in ${locale}, and none of its formulas fails`, () => {
    for (const { id, style } of SHEET_TEMPLATES) {
      const book = bookOfTemplate(id, style, locale);
      const calc = new SheetCalc(book);
      let formulas = 0;
      book.tabs.forEach((tab, at) =>
        tab.cells.forEach((row, r) =>
          row.forEach((cell, c) => {
            if (cell?.f === undefined) return;
            formulas += 1;
            const value = calc.value(at, r, c);
            assert.ok(
              !(value instanceof SheetError),
              `${id} ${tab.name} ${r + 1}:${c + 1} =${cell.f}`,
            );
          }),
        ),
      );
      assert.ok(formulas > 0, id);
      if (locale === 'en')
        assert.doesNotMatch(JSON.stringify(sheetTemplateText(id, locale)), /[\u4e00-\u9fff]/, id);
    }
  });

test('the agent is told of the tables, and the transcript of the name alone', () => {
  const text = sheetTemplateText('budget', 'zh-CN');
  const prompt = sheetTemplatePrompt({ id: 'budget', style: 'green', text });
  assert.match(prompt, /style "green"/);
  assert.match(
    prompt,
    /- 明细: .*渠道 \(one of 线上投放\/活动\/内容\/物料\).*差额 \(format change, formula such as =C2-D2\)/,
  );
  assert.deepEqual(splitSheetTemplate(`做一份预算\n\n${prompt}`), {
    text: '做一份预算',
    template: '预算与实际',
  });
});

test('the words of a request bring up the template that comes closest', () => {
  assert.deepEqual(
    [
      '做一份春季推广预算表',
      '排一下下周的班，做成排班表',
      '客户跟进台账',
      '差旅报销表',
      '随便做个表',
    ].map(likelyTemplate),
    ['budget', 'roster', 'sales', 'expense', undefined],
  );
});
