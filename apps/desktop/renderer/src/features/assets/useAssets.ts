import { useCallback, useEffect, useState } from 'react';
import { builtInPicture, type PartnerAssetT } from '@kodax-space/space-ipc-schema';

export interface AssetsState {
  readonly assets: readonly PartnerAssetT[] | null;
  readonly error: string | null;
}

/** The library, kept current. `assets` is null until it has been read once. */
export function useAssets(): AssetsState {
  const [state, setState] = useState<AssetsState>({ assets: null, error: null });
  const load = useCallback(async (): Promise<void> => {
    const result = await window.kodaxSpace?.invoke('partner.assets.list', undefined);
    if (!result) return;
    setState((current) =>
      result.ok
        ? { assets: result.data.assets, error: null }
        : { ...current, error: result.error.message },
    );
  }, []);
  useEffect(() => {
    void load();
    return window.kodaxSpace?.on('partner.assets.changed', () => void load());
  }, [load]);
  return state;
}

/** Pictures that come with Space are files beside the page. */
const ownPicture = (id: string): string | undefined =>
  builtInPicture(id) && `./slide-pictures/${id}.jpg`;

// An asset's bytes never change, so each picture is read once per window.
const pictures = new Map<string, Promise<string | null>>();

/** The picture as a URL, read once per window. Null when there is none. */
export function loadAssetPicture(id: string): Promise<string | null> {
  const own = ownPicture(id);
  if (own) return Promise.resolve(own);
  const known = pictures.get(id);
  if (known) return known;
  const reading = (
    window.kodaxSpace?.invoke('partner.assets.read', { id }) ?? Promise.resolve(null)
  )
    .then((result) => (result?.ok ? result.data.dataUrl : null))
    .catch(() => null);
  pictures.set(id, reading);
  // A failed read may be temporary; the next view of it tries again.
  void reading.then((url) => {
    if (url === null) pictures.delete(id);
  });
  return reading;
}

/** Undefined while reading, null when there is no such picture. */
export function useAssetPicture(id: string): string | null | undefined {
  const [picture, setPicture] = useState<{ id: string; url: string | null } | null>(null);
  useEffect(() => {
    if (ownPicture(id)) return;
    let active = true;
    void loadAssetPicture(id).then((url) => {
      if (active) setPicture({ id, url });
    });
    return () => {
      active = false;
    };
  }, [id]);
  return ownPicture(id) ?? (picture?.id === id ? picture.url : undefined);
}
