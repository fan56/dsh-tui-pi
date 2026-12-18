/**
 * Transcript rendering for user-message image attachments (pi-tui Image).
 *
 * dsh records attached images in user content as `ImageBlock`s whose
 * attachment is a REFERENCE (attachmentId/mediaType/bytes/width/height),
 * never inline bytes. The reference is content-addressed: the attachmentId
 * embeds the sha256 of the stored bytes, and the durable store lives at
 * `$DSH_HOME/attachments/v1/objects/<aa>/<sha256>` (dsh-attachment-local).
 * The TUI renders a muted placeholder the moment the event arrives, then
 * loads the bytes out of band and swaps the placeholder for a pi-tui
 * `Image` component — kitty/iterm2 terminals paint the real bitmap,
 * everything else falls back to the component's text placeholder
 * (shortened path-style name + OSC 8 file:// link). A failed load (missing
 * object, corrupt digest, metadata mismatch) degrades to a muted
 * "unavailable" note; the transcript never blocks or throws on images.
 *
 * Session replay covers this automatically: resume feeds historical
 * `user/message` events through the same TranscriptRenderer.applyEvent
 * path, so past images render (and re-load) like live ones.
 *
 * Budget: alt-screen image surfaces cost real rows and (under kitty)
 * placements, so a message renders at most {@link MAX_IMAGES_PER_MESSAGE}
 * bitmaps; the rest collapse into a single "+N more" line.
 */

import { Container, Image, Spacer, Text } from '@earendil-works/pi-tui'
import { readImageFile } from '@deepseek-ai/dsh-attachment-local'
import { join } from 'node:path'
import { dshHome } from './append-system.ts'
import { ansiFg, RESET, type TuiTheme } from './theme/index.ts'
import { t } from './i18n/index.ts'

/** Bitmaps rendered per message; extra image blocks collapse to a "+N more" line. */
export const MAX_IMAGES_PER_MESSAGE = 8

/** The versioned attachment storage root (`$DSH_HOME/attachments/v1`). */
export function attachmentsRoot(home: string = dshHome()): string {
  return join(home, 'attachments', 'v1')
}

/**
 * The image attachment reference shape dsh carries in user-message content
 * (structural). The guard only proves `attachment` is a non-null object, so
 * fields stay `unknown` until the render path validates them.
 */
export interface ImageAttachmentLike {
  attachmentId?: unknown
  mediaType?: unknown
  bytes?: unknown
  width?: unknown
  height?: unknown
  name?: unknown
}

/** The image block shape dsh carries in user-message content (structural). */
export interface ImageBlockLike {
  type: 'image'
  attachment: ImageAttachmentLike
}

/** The subset of a reference that is worth handing to the byte reader. */
interface LoadableAttachment extends ImageAttachmentLike {
  attachmentId: string
  mediaType: string
}

export function isImageBlock(block: unknown): block is ImageBlockLike {
  if (typeof block !== 'object' || block === null) return false
  const candidate = block as { type?: unknown; attachment?: unknown }
  return (
    candidate.type === 'image'
    && typeof candidate.attachment === 'object'
    && candidate.attachment !== null
    && !Array.isArray(candidate.attachment)
  )
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** Non-empty display name, else the id, else the localized generic label. */
function attachmentDisplayName(attachment: UnknownObject | undefined): string {
  return nonEmptyString(attachment?.name)
    ?? nonEmptyString(attachment?.attachmentId)
    ?? t('misc.attachment.unnamed')
}

type UnknownObject = Record<string, unknown>

function asObject(value: unknown): UnknownObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as UnknownObject
    : undefined
}

/**
 * Whether a reference is worth handing to the reader. `readImageFile` needs
 * a non-empty `attachmentId` for the object path and a non-empty `mediaType`
 * for the Image component; anything else can only fail later.
 */
function isLoadableAttachment(attachment: UnknownObject): attachment is UnknownObject & LoadableAttachment {
  return nonEmptyString(attachment.attachmentId) !== undefined
    && nonEmptyString(attachment.mediaType) !== undefined
}

function finiteDimension(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** Verified stored bytes — the slice of dsh-attachment-local's result we use. */
interface StoredImage {
  data: Uint8Array
}

/**
 * Test seam for the byte loader: TranscriptRenderer calls the render path
 * without deps, so tests swap the loader here instead of faking a dsh
 * attachment store. `undefined` restores the real verified reader.
 */
let testReader: AttachmentReader | undefined
export function __setImageReaderForTest(reader: AttachmentReader | undefined): void {
  testReader = reader
}

/**
 * The byte-loading seam. Structural twin of dsh-attachment-local's
 * `readImageFile(root, ref, signal)` (its branded `ImageAttachmentRef` is
 * the same shape; the cast lives at the default-deps site below).
 */
export type AttachmentReader = (
  root: string,
  ref: ImageBlockLike['attachment'],
  signal?: AbortSignal,
) => Promise<StoredImage>

export interface ImageRenderDeps {
  /** Attachment storage root; defaults to {@link attachmentsRoot}. */
  root?: string
  /** Byte loader; defaults to dsh-attachment-local's verified reader. */
  read?: AttachmentReader
  /** Repaint hook fired when an async load settles; defaults to a no-op. */
  requestRender?: () => void
}

/**
 * Render a message's image blocks into the transcript doc: one slot per
 * image (placeholder → loaded bitmap / unavailable note), then a trailing
 * Spacer. Never throws — a bad attachment degrades to a note.
 */
export function renderImageAttachments(
  doc: Container,
  blocks: readonly ImageBlockLike[],
  theme: TuiTheme,
  deps: ImageRenderDeps = {},
): void {
  if (blocks.length === 0) return
  const read = deps.read ?? testReader ?? (readImageFile as unknown as AttachmentReader)
  const root = deps.root ?? attachmentsRoot()
  const requestRender = deps.requestRender ?? (() => {})
  const muted = (text: string) => new Text(ansiFg(theme.palette.fgMuted) + text + RESET, 1, 0)
  // The component's own text fallback (unsupported terminal) carries the
  // same muted paint as our loading/unavailable notes.
  const imageTheme = { fallbackColor: (str: string) => ansiFg(theme.palette.fgMuted) + str + RESET }
  const shown = blocks.slice(0, MAX_IMAGES_PER_MESSAGE)
  for (const block of shown) {
    const slot = new Container()
    const attachment = asObject((block as { attachment?: unknown } | null)?.attachment)
    const name = attachmentDisplayName(attachment)
    if (attachment === undefined || !isLoadableAttachment(attachment)) {
      // Contract: never throw. A block whose attachment is missing/null/non-object
      // or lacks the fields the reader needs degrades straight to the unavailable
      // note — no loading placeholder, no unvalidated template values.
      slot.addChild(muted(t('misc.attachment.unavailable', { name, code: '' })))
      doc.addChild(slot)
      continue
    }
    const width = finiteDimension(attachment.width)
    const height = finiteDimension(attachment.height)
    const placeholder = muted(
      width !== undefined && height !== undefined
        ? t('misc.attachment.loading', { name, width, height })
        : t('misc.attachment.loadingNoSize', { name }),
    )
    slot.addChild(placeholder)
    doc.addChild(slot)
    void loadImageSlot(slot, placeholder, {
      ref: attachment,
      name,
      filename: nonEmptyString(attachment.name),
    }, { read, root, requestRender, muted, imageTheme })
  }
  if (blocks.length > shown.length) {
    doc.addChild(muted(t('misc.attachment.more', { n: blocks.length - shown.length })))
  }
  doc.addChild(new Spacer(1))
}

/**
 * Settle one slot: swap the placeholder for the loaded Image (the
 * component itself decides bitmap vs text fallback by terminal capability)
 * or, on failure, for a muted "unavailable" note carrying the attachment
 * error code. Fire-and-forget by contract — every rejection is caught.
 */
async function loadImageSlot(
  slot: Container,
  placeholder: Text,
  image: { ref: LoadableAttachment; name: string; filename: string | undefined },
  deps: {
    read: AttachmentReader
    root: string
    requestRender: () => void
    muted: (text: string) => Text
    imageTheme: { fallbackColor: (str: string) => string }
  },
): Promise<void> {
  let component: Image
  try {
    const loaded = await deps.read(deps.root, image.ref)
    if (typeof loaded !== 'object' || loaded === null || !(loaded.data instanceof Uint8Array)) {
      throw new TypeError('Malformed attachment read result.')
    }
    // Everything after the await (base64 + Image construction) stays inside
    // the try so a malformed result degrades instead of rejecting unhandled.
    const base64 = Buffer.from(loaded.data).toString('base64')
    component = new Image(base64, image.ref.mediaType, deps.imageTheme, { filename: image.filename })
  } catch (error) {
    const code = (error as { code?: string } | undefined)?.code
      ?? (error as { detailCode?: string } | undefined)?.detailCode
    slot.removeChild(placeholder)
    slot.addChild(deps.muted(t('misc.attachment.unavailable', { name: image.name, code: code ? ` (${code})` : '' })))
    try { deps.requestRender() } catch { /* TUI already disposed */ }
    return
  }
  slot.removeChild(placeholder)
  slot.addChild(component)
  try { deps.requestRender() } catch { /* TUI already disposed */ }
}
