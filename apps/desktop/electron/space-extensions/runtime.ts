import path from 'node:path';
import { getSpaceDataDir } from '../kodax/data-paths.js';
import { pushToRenderer } from '../ipc/push.js';
import { SpaceExtensionStore } from './store.js';
import { SpaceExpertCatalog } from './experts.js';
import { SpaceExtensionProposalService } from './proposals.js';
import { SpaceExtensionHomePrefsStore } from './home-prefs.js';

let extensionStore: SpaceExtensionStore | undefined;
let expertCatalog: SpaceExpertCatalog | undefined;
let proposalService: SpaceExtensionProposalService | undefined;
let homePrefsStore: SpaceExtensionHomePrefsStore | undefined;

/** Lazy construction performs no discovery, disk writes, or third-party code execution. */
export function getSpaceExtensionStore(): SpaceExtensionStore {
  return (extensionStore ??= new SpaceExtensionStore(path.join(getSpaceDataDir(), 'extensions')));
}

export function getSpaceExtensionHomePrefsStore(): SpaceExtensionHomePrefsStore {
  return (homePrefsStore ??= new SpaceExtensionHomePrefsStore(
    path.join(getSpaceDataDir(), 'extension-home-prefs.json'),
    getSpaceExtensionStore(),
  ));
}

export function getSpaceExpertCatalog(): SpaceExpertCatalog {
  return (expertCatalog ??= new SpaceExpertCatalog(
    getSpaceExtensionStore(),
    path.join(getSpaceDataDir(), 'extension-data'),
  ));
}

export function getSpaceExtensionProposalService(): SpaceExtensionProposalService {
  return (proposalService ??= new SpaceExtensionProposalService({
    store: getSpaceExtensionStore(),
    stagedDir: path.join(getSpaceDataDir(), 'extensions', '.staged'),
    onChange: (proposals) => {
      pushToRenderer('space.extensions.proposal.updated', { proposals: [...proposals] });
    },
  }));
}
