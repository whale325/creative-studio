import { describe, expect, it } from 'vitest';
import { __testDirectEditRequest, __testHydrateEditSteps } from './agent';

describe('direct edit attachment routing', () => {
  it('keeps normal video attachments for PIP while routing dedicated CTA asset to landing page', () => {
    const req = __testDirectEditRequest(
      '加字幕；人像抠图画中画；结尾拼落地页',
      [
        { url: '/uploads/pip.mp4', label: 'pip.mp4', type: 'video' },
        { url: '/uploads/cta.mp4', label: 'cta.mp4', type: 'video', role: 'cta' },
      ],
    );

    expect(req).toContain('用这个做画中画 /uploads/pip.mp4');
    expect(req).toContain('结尾拼这个落地页 /uploads/cta.mp4');
    expect(req).not.toContain('结尾拼这个落地页 /uploads/pip.mp4');
  });

  it('hydrates CTA overlays from the dedicated CTA attachment instead of the PIP attachment', () => {
    const steps = __testHydrateEditSteps(
      [
        {
          module: 'pip_overlay',
          config: {
            overlays: [{ video_path: 'attachment', position: 'bottom_left' }],
          },
        },
        {
          module: 'cta_overlay',
          config: {
            tail_replace: { asset_path: '/uploads/pip.mp4', duration_s: 3, mode: 'append' },
          },
        },
      ],
      [
        { url: '/uploads/pip.mp4', label: 'pip.mp4', type: 'video', role: 'attachment' },
        { url: '/uploads/cta.mp4', label: 'cta.mp4', type: 'video', role: 'cta' },
      ],
    );

    expect((steps[0].config as any).overlays[0].video_path).toBe('/uploads/pip.mp4');
    expect(((steps[1].config as any).tail_replace as any).asset_path).toBe('/uploads/cta.mp4');
  });
});
