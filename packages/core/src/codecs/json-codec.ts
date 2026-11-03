import type { FrameCodec, WireData } from '../ports';
import { InvalidFrameError, validatePoseFrame, type PoseFrame } from '../protocol';

/** Human-readable codec: one JSON object per frame. */
export class JsonCodec implements FrameCodec {
  encode(frame: PoseFrame): string {
    return JSON.stringify(validatePoseFrame(frame));
  }

  decode(data: WireData): PoseFrame {
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new InvalidFrameError('Invalid frame: payload is not valid JSON');
    }
    return validatePoseFrame(parsed);
  }
}
