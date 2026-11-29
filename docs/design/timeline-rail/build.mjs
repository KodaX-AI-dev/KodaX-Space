// 把 Geist 字体以 base64 内嵌进原型，生成可以直接双击打开的单文件。
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const font = readFileSync(here('../../../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2')).toString('base64');
const html = readFileSync(here('./timeline-rail-prototype.src.html'), 'utf8').replace('__GEIST__', font);
writeFileSync(here('./timeline-rail-prototype.html'), html);
