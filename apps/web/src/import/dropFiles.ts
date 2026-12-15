/** Drag type for dragging a Project panel asset onto the timeline or composition. */
export const ASSET_DRAG_TYPE = 'application/x-overshoot-asset';

const PROJECT_FILE_RE = /\.(xml|amproj|absproj|zip)$/i;
const MEDIA_FILE_RE =
  /\.(png|jpe?g|webp|gif|bmp|avif|svg|mp4|webm|mov|m4v|mkv|ogv|3gp|mp3|wav|ogg|m4a|aac|flac|opus|weba)$/i;

interface FileLike {
  name: string;
  type: string;
}

export interface MissingMediaLike {
  uri: string;
  status: string;
  fileName?: string;
  meta?: { filename?: string; title?: string };
}

function basename(uri: string): string {
  const last = uri.split(/[\\/]/).pop() ?? uri;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** Lower-cased names of the project's media that still need a file (missing or placeholder). */
export function unlinkedMediaNames(assets: readonly MissingMediaLike[]): Set<string> {
  const names = new Set<string>();
  for (const asset of assets) {
    if (asset.status === 'linked') continue;
    for (const name of [asset.fileName, asset.meta?.filename, asset.meta?.title, basename(asset.uri)]) {
      const key = name?.trim().toLowerCase();
      if (key) names.add(key);
    }
  }
  return names;
}

/**
 * Sorts dropped files: project files open as a project, media whose name matches an unlinked asset
 * relinks it, other media becomes new layers, anything else is ignored. A media file whose name
 * matches an asset that is already linked is imported again (a second layer), not relinked.
 */
export function sortDroppedFiles<F extends FileLike>(
  files: readonly F[],
  unlinkedNames: ReadonlySet<string>,
): { project: F | null; relink: F[]; importAsLayers: F[]; ignored: F[] } {
  let project: F | null = null;
  const relink: F[] = [];
  const importAsLayers: F[] = [];
  const ignored: F[] = [];
  for (const file of files) {
    const isMedia = /^(image|video|audio)\//.test(file.type) || MEDIA_FILE_RE.test(file.name);
    if (!isMedia && (PROJECT_FILE_RE.test(file.name) || /xml/.test(file.type))) {
      if (!project) project = file;
      else ignored.push(file);
    } else if (!isMedia) {
      ignored.push(file);
    } else if (unlinkedNames.has(file.name.trim().toLowerCase())) {
      relink.push(file);
    } else {
      importAsLayers.push(file);
    }
  }
  return { project, relink, importAsLayers, ignored };
}
