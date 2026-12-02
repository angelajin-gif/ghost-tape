// Ghost (broadcast message) validation (R28.1, R28.2): the modem's own rules, with the modem's
// reason mapped to a Plain-language message. Pure.
import { serializeWithinCap } from '../../modem/tape';
import { capBytes, carrierProfile } from '../carriers';
import { messageForReason } from './messages';

export type GhostCheck = { readonly ok: true } | { readonly ok: false; readonly text: string };

export function validateGhost(message: string): GhostCheck {
  const result = serializeWithinCap({ kind: 'ghost', message }, capBytes('broadcast'), carrierProfile('broadcast'));
  if (result.ok) return { ok: true };
  return { ok: false, text: messageForReason(result.reason).text };
}
