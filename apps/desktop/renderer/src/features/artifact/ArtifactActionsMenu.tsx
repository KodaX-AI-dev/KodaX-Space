import { Copy, Download, FileText, FolderOpen, Maximize2 } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { revealPath } from '../../lib/openPath.js';
import { SidebarContextMenu, type SidebarContextMenuItem } from '../../shell/SidebarContextMenu.js';
import { copyArtifactPath, saveArtifactAs } from './artifactActions.js';
import { saveWorkAs } from '../partner/saveWork.js';

interface Props {
  readonly id: string;
  readonly version?: number;
  /** A deck, a document or a workbook, which is written out when it is saved. */
  readonly work?: boolean;
  /** False for a work that is not saved as a PDF. */
  readonly pdf?: boolean;
  readonly title: string;
  readonly path?: string;
  readonly projectRoot: string | null;
  readonly x: number;
  readonly y: number;
  readonly onClose: () => void;
  readonly onOpenWindow?: () => void;
}

export function ArtifactActionsMenu(props: Props): JSX.Element {
  const { t } = useI18n();
  const select = (action: () => void): void => {
    props.onClose();
    action();
  };
  const items: SidebarContextMenuItem[] = [
    {
      id: 'save-as',
      label: t('artifact.saveAs'),
      icon: <Download size={14} />,
      onSelect: () =>
        select(() => {
          void (props.work ? saveWorkAs : saveArtifactAs)(props.id, props.version);
        }),
    },
  ];
  if (props.work && props.pdf !== false)
    items.push({
      id: 'save-pdf',
      label: t('slides.savePdf'),
      icon: <FileText size={14} />,
      onSelect: () =>
        select(() => {
          void saveWorkAs(props.id, props.version, 'pdf');
        }),
    });
  if (props.path) {
    const path = props.path;
    items.push(
      {
        id: 'reveal',
        label: t('fileActions.revealInFileManager'),
        icon: <FolderOpen size={14} />,
        onSelect: () =>
          select(() => {
            void revealPath(path, props.projectRoot);
          }),
      },
      {
        id: 'copy-path',
        label: t('fileViewer.copyPath'),
        icon: <Copy size={14} />,
        onSelect: () =>
          select(() => {
            void copyArtifactPath(path);
          }),
      },
    );
  }
  if (props.onOpenWindow)
    items.push({
      id: 'open-window',
      label: t('conversation.openArtifactWindow'),
      icon: <Maximize2 size={14} />,
      onSelect: () => select(props.onOpenWindow!),
    });
  return (
    <SidebarContextMenu
      x={props.x}
      y={props.y}
      ariaLabel={props.title}
      groups={[items]}
      onClose={props.onClose}
      estimatedHeight={160}
    />
  );
}
