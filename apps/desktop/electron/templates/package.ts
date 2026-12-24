// The parts of an Office file, and what each of them points at.

import JSZip from 'jszip';
import path from 'node:path/posix';
import { validateOfficeZip } from '../artifact/office-zip-guard.js';
import { kidsOf, parseXml, type Xml } from './xml.js';

export interface Part {
  /** Where it is in the file. */
  readonly name: string;
  readonly xml: Xml;
  /** What an `r:id` in it stands for. */
  readonly links: ReadonlyMap<string, { readonly type: string; readonly target: string }>;
  /** Addresses outside of the file. */
  readonly outside: ReadonlyMap<string, string>;
}

export class OfficePackage {
  private readonly read = new Map<string, Promise<Part | null>>();
  private constructor(private readonly zip: JSZip) {}

  static async open(bytes: Buffer, main: string): Promise<OfficePackage> {
    await validateOfficeZip(bytes, main);
    return new OfficePackage(await JSZip.loadAsync(bytes));
  }

  part(name: string): Promise<Part | null> {
    const known = this.read.get(name) ?? this.load(name);
    this.read.set(name, known);
    return known;
  }
  /** The part a link of another one leads to. */
  async linked(from: Part | null, id: string | undefined): Promise<Part | null> {
    const link = id === undefined ? undefined : from?.links.get(id);
    return link ? this.part(link.target) : null;
  }
  /** The first part of a kind that another one points at, such as the layout of a slide. */
  async following(from: Part | null, kind: string): Promise<Part | null> {
    const link = [...(from?.links.values() ?? [])].find(({ type }) => type === kind);
    return link ? this.part(link.target) : null;
  }
  async bytes(name: string): Promise<Buffer | null> {
    return (await this.zip.file(name)?.async('nodebuffer')) ?? null;
  }

  private async load(name: string): Promise<Part | null> {
    const source = await this.zip.file(name)?.async('string');
    if (source === undefined) return null;
    const folder = path.dirname(name);
    const list = await this.zip
      .file(path.join(folder, '_rels', `${path.basename(name)}.rels`))
      ?.async('string');
    const links = new Map<string, { readonly type: string; readonly target: string }>();
    const outside = new Map<string, string>();
    for (const { attrs } of kidsOf(list ? parseXml(list).kids[0] : null, 'Relationship')) {
      const { Id: id = '', Target: to, Type: type = '' } = attrs;
      if (!to) continue;
      if (attrs.TargetMode === 'External') outside.set(id, to);
      else
        links.set(id, {
          type: type.replace(/^.*\//, ''),
          target: to.startsWith('/') ? to.slice(1) : path.join(folder, to),
        });
    }
    return { name, xml: parseXml(source), links, outside };
  }
}
