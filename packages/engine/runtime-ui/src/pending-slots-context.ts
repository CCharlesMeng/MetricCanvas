import type { PendingSectionSlot } from '../../runtime/src/internal';

export const PENDING_SECTION_SLOTS = Symbol('metriccanvas.pendingSectionSlots');

export type PendingSectionSlotsReader = (
  sectionId: string,
) => readonly PendingSectionSlot[] | undefined;
