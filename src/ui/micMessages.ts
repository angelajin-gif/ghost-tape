// Pieces of the microphone flow shared by the home and receive pages (R3): the message for each
// failure, the supported sample-rate range, and the "explanation already read" flag.
import type { MicFailure } from './audioPort';
import * as copy from './copy';

/** Lowest and highest sample rate (Hz) the decoder supports [R3.8]. */
const MIN_RATE_HZ = 16000;
const MAX_RATE_HZ = 48000;

export const rateSupported = (rateHz: number): boolean => rateHz >= MIN_RATE_HZ && rateHz <= MAX_RATE_HZ;

export const MIC_MESSAGE: Readonly<Record<MicFailure, string>> = {
  denied: copy.micErrors.denied,
  'no-microphone': copy.micErrors.noMicrophone,
  'insecure-context': copy.micErrors.insecureContext,
  'rate-unsupported': copy.micErrors.unsupportedRate,
  failed: copy.errors.generic,
};

/** What survives a visit to another route: the visitor has already read the explanation [R3.1]. */
export interface PermissionSession {
  permissionConfirmed: boolean;
}

/** The one flag the real routes share, so confirming on Home also covers Receive. */
export const sharedPermission: PermissionSession = { permissionConfirmed: false };
