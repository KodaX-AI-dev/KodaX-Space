// The heavy parts of Partner, each a file of its own that is read when it is first shown: the four
// editors, and everything that has the ready-made templates in it. Import them from here only; one
// plain import elsewhere puts them back into what is loaded at the start.

import { onDemand } from './onDemand.js';

export const SlidesView = onDemand(() =>
  import('../slides/SlidesView.js').then((file) => file.SlidesView),
);
export const DocsView = onDemand(() => import('../docs/DocsView.js').then((file) => file.DocsView));
export const SheetsView = onDemand(() =>
  import('../sheets/SheetsView.js').then((file) => file.SheetsView),
);
/** Drawn with the pieces of the editor, unlike the places of the other three. */
export const SheetStarting = onDemand(
  () => import('../sheets/SheetStarting.js').then((file) => file.SheetStarting),
  <div className="slides-frame sheet-frame h-full" />,
);
export const BoardsView = onDemand(() =>
  import('../boards/BoardsView.js').then((file) => file.BoardsView),
);

export const PartnerOrbit = onDemand(
  () => import('./PartnerOrbit.js').then((file) => file.PartnerOrbit),
  <div className="partner-headline" aria-hidden />,
);
export const PartnerTemplatesPage = onDemand(() =>
  import('./PartnerTemplatesPage.js').then((file) => file.PartnerTemplatesPage),
);
export const PartnerTemplatePicker = onDemand(() =>
  import('./PartnerTemplatePicker.js').then((file) => file.PartnerTemplatePicker),
);
export const DocTemplateDialog = onDemand(() =>
  import('./PartnerDocTemplates.js').then((file) => file.DocTemplateDialog),
);
export const SheetTemplateDialog = onDemand(() =>
  import('./PartnerSheetTemplates.js').then((file) => file.SheetTemplateDialog),
);
export const BoardTemplateDialog = onDemand(() =>
  import('./PartnerBoardTemplates.js').then((file) => file.BoardTemplateDialog),
);
