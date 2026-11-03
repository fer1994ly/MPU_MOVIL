import type { FrameCodec, WireData } from '../ports';
import { InvalidFrameError, validatePoseFrame, type PoseFrame } from '../protocol';

/** Human-readable codec: one JSON object per frame. */
export class JsonCodec implements FrameCodec {
  private readonly decoder = new TextDecoder('utf-8', { fatal: true });

  encode(frame: PoseFrame): string {
    return JSON.stringify(validatePoseFrame(frame));
  }

  decode(data: WireData): PoseFrame {
    let parsed: unknown;
    try {
      const text = typeof data === 'string' ? data : this.decoder.decode(data);
      parsed = JSON.parse(text);
    } catch {
      throw new InvalidFrameError('Invalid frame: payload is not valid UTF-8 JSON');
    }
    return validatePoseFrame(parsed);
  }
}
