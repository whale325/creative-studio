import { describe, expect, it } from 'vitest';

import {
  createTimelineClipFromAsset,
  editRevisionInputFromTask,
  stepsToTimelineClips,
  timelineClipsToSteps,
  type EditStep,
} from './edit-timeline';

describe('edit timeline conversion', () => {
  it('splits pip overlays into clips and merges enabled edits back without losing config', () => {
    const steps: EditStep[] = [{
      module: 'pip_overlay',
      config: {
        overlays: [
          { video_path: 'a.mp4', start: 5, end: 11, position: 'top_right', width_ratio: 0.33, volume: 0, mask_mode: 'rect' },
          { video_path: 'b.mp4', start: 12, end: 15, position: 'bottom_left', width_ratio: 0.62, volume: 0.2, mask_mode: 'person_cutout' },
        ],
        crf: 18,
      },
    }];

    const clips = stepsToTimelineClips(steps);

    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({
      module: 'pip_overlay',
      track: 'overlay',
      start: 5,
      end: 11,
      sourceUrl: 'a.mp4',
      sourceLabel: 'a.mp4',
      nestedPath: 'overlays.0',
    });
    const edited = clips.map((clip, index) => (
      index === 0 ? { ...clip, start: 6, end: 10, sourceUrl: 'c.mp4', sourceLabel: 'c.mp4' } : { ...clip, enabled: false }
    ));

    expect(timelineClipsToSteps(edited)).toEqual([{
      module: 'pip_overlay',
      config: {
        overlays: [
          { video_path: 'c.mp4', start: 6, end: 10, position: 'top_right', width_ratio: 0.33, volume: 0, mask_mode: 'rect' },
        ],
        crf: 18,
      },
    }]);
  });

  it('maps audio mix bgm and sfx to audio clips and writes timing back', () => {
    const steps: EditStep[] = [{
      module: 'audio_mix',
      config: {
        bgm: { asset_path: 'bgm.mp3', start: 0, end: 20, volume: 0.16, loop: true },
        sfx: [{ asset_path: 'ding.wav', at: 3, volume: 0.55, duration: 1 }],
        original_volume: 1,
      },
    }];

    const clips = stepsToTimelineClips(steps);

    expect(clips.map((clip) => clip.nestedPath)).toEqual(['bgm', 'sfx.0']);
    expect(clips.every((clip) => clip.track === 'audio')).toBe(true);

    const finalSteps = timelineClipsToSteps(clips.map((clip) => (
      clip.nestedPath === 'sfx.0' ? { ...clip, start: 4, end: 5.5, volume: 0.8 } : clip
    )));

    expect(finalSteps[0].config).toMatchObject({
      bgm: { asset_path: 'bgm.mp3', start: 0, end: 20, volume: 0.16, loop: true },
      sfx: [{ asset_path: 'ding.wav', at: 4, volume: 0.8, duration: 1.5 }],
      original_volume: 1,
    });
  });

  it('creates renderable clips from dragged media assets', () => {
    const videoClip = createTimelineClipFromAsset({ url: 'pip.mp4', label: 'PIP', type: 'video' }, 'overlay', 0, 3);
    const imageClip = createTimelineClipFromAsset({ url: 'badge.png', label: 'Badge', type: 'image' }, 'overlay', 1, 4);
    const audioClip = createTimelineClipFromAsset({ url: 'bgm.mp3', label: 'BGM', type: 'audio' }, 'audio', 2, 0);

    expect(timelineClipsToSteps([videoClip])).toEqual([{
      module: 'pip_overlay',
      config: {
        overlays: [{ video_path: 'pip.mp4', start: 3, end: 9, position: 'top_right', width_ratio: 0.33, volume: 0, mask_mode: 'rect' }],
      },
    }]);
    expect(timelineClipsToSteps([imageClip])).toEqual([{
      module: 'sticker_overlay',
      config: {
        stickers: [{ asset_path: 'badge.png', start: 4, end: 8, grid_position: 'top_right', width_ratio: 0.33, height_ratio: 0.33, opacity: 1, label: 'Badge' }],
      },
    }]);
    expect(timelineClipsToSteps([audioClip])).toEqual([{
      module: 'audio_mix',
      config: {
        bgm: { asset_path: 'bgm.mp3', start: 0, end: null, volume: 0.16, loop: true, duck_against_original: true, label: 'BGM' },
      },
    }]);
  });

  it('keeps unknown modules on the global track and removes disabled global steps', () => {
    const steps: EditStep[] = [
      { module: 'color', config: { saturation: 1.2 } },
      { module: 'unknown_module', config: { custom: true } },
    ];
    const clips = stepsToTimelineClips(steps);

    expect(clips).toHaveLength(2);
    expect(clips.map((clip) => clip.track)).toEqual(['global', 'global']);
    expect(clips[0].lockedReason).toContain('全局');

    expect(timelineClipsToSteps([{ ...clips[0], enabled: false }, clips[1]])).toEqual([
      { module: 'unknown_module', config: { custom: true } },
    ]);
  });

  it('creates subtitle caption-window clips and writes windows back', () => {
    const steps: EditStep[] = [{
      module: 'subtitle',
      config: {
        style: 'highlight',
        caption_windows: [{ start: 0, end: 8 }, { start: 12, end: 18 }],
      },
    }];

    const clips = stepsToTimelineClips(steps);
    expect(clips.map((clip) => [clip.track, clip.start, clip.end])).toEqual([
      ['caption', 0, 8],
      ['caption', 12, 18],
    ]);

    const finalSteps = timelineClipsToSteps([{ ...clips[0], start: 1, end: 7 }, clips[1]]);
    expect(finalSteps[0].config).toEqual({
      style: 'highlight',
      caption_windows: [{ start: 1, end: 7 }, { start: 12, end: 18 }],
    });
  });

  it('maps sticker overlay clips back to sticker steps', () => {
    const steps: EditStep[] = [{
      module: 'sticker_overlay',
      config: {
        stickers: [{ asset_path: 'badge.png', start: 1, end: 5, grid_position: 'bottom_right', width_ratio: 0.22, label: 'Badge' }],
        crf: 20,
      },
    }];

    const clips = stepsToTimelineClips(steps);
    expect(clips[0]).toMatchObject({
      module: 'sticker_overlay',
      track: 'overlay',
      start: 1,
      end: 5,
      sourceUrl: 'badge.png',
      position: 'bottom_right',
    });

    expect(timelineClipsToSteps([{ ...clips[0], start: 2, end: 6, position: 'top_left' }])).toEqual([{
      module: 'sticker_overlay',
      config: {
        crf: 20,
        stickers: [{ asset_path: 'badge.png', start: 2, end: 6, grid_position: 'top_left', width_ratio: 0.22, label: 'Badge' }],
      },
    }]);
  });

  it('turns a full-video subtitle clip into a renderable caption window after timeline timing edits', () => {
    const steps: EditStep[] = [{
      module: 'subtitle',
      config: { style: 'highlight', position: 'four_fifths' },
    }];

    const clips = stepsToTimelineClips(steps, 15);
    expect(clips[0]).toMatchObject({ start: 0, end: 15, track: 'caption' });

    const finalSteps = timelineClipsToSteps([{ ...clips[0], start: 2, end: 9 }]);
    expect(finalSteps).toEqual([{
      module: 'subtitle',
      config: {
        style: 'highlight',
        position: 'four_fifths',
        caption_windows: [{ start: 2, end: 9 }],
      },
    }]);
  });

  it('writes subtitle style overrides from edited caption-window clips back to the step config', () => {
    const steps: EditStep[] = [{
      module: 'subtitle',
      config: {
        style: 'highlight',
        position: 'bottom',
        color: '#ffffff',
        caption_windows: [{ start: 0, end: 8 }],
      },
    }];

    const clips = stepsToTimelineClips(steps);
    const finalSteps = timelineClipsToSteps([{
      ...clips[0],
      start: 2,
      end: 9,
      config: {
        ...clips[0].config,
        position: 'center',
        color: '#ff5fa2',
      },
    }]);

    expect(finalSteps).toEqual([{
      module: 'subtitle',
      config: {
        style: 'highlight',
        position: 'center',
        color: '#ff5fa2',
        caption_windows: [{ start: 2, end: 9 }],
      },
    }]);
  });

  it('keeps generated POV overlay steps visible on the timeline and executable after saving', () => {
    const steps: EditStep[] = [
      { module: 'pov_generate', config: { language: 'en', start: 0, end: 3, count: 1 } },
      {
        module: 'pov_overlay',
        config: {
          source: 'generated',
          variant: 'white_card',
          font_size_ratio: 0.045,
          color: '#000000',
          crf: 18,
        },
      },
    ];

    const clips = stepsToTimelineClips(steps);
    const povClip = clips.find((clip) => clip.module === 'pov_overlay');

    expect(povClip).toMatchObject({
      module: 'pov_overlay',
      track: 'overlay',
      label: 'POV 自动生成',
      start: 0,
      end: 3,
      nestedPath: 'generated',
    });

    expect(timelineClipsToSteps(clips)).toEqual(steps);
  });

  it('creates manual POV clips with editable text, timing, position and style params', () => {
    const clip = stepsToTimelineClips([{
      module: 'pov_overlay',
      config: {
        source: 'config',
        variant: 'bubble',
        font_size_ratio: 0.05,
        color: '#111111',
        stroke_color: '#ffffff',
        povs: [{ text: 'POV: You found this too late', start: 0, end: 3, position: 'top', stickers: ['warning'] }],
      },
    }])[0];

    expect(clip).toMatchObject({
      module: 'pov_overlay',
      track: 'overlay',
      start: 0,
      end: 3,
      position: 'top',
    });

    expect(timelineClipsToSteps([{ ...clip, start: 1, end: 4, position: 'middle', config: { ...clip.config, text: 'POV: Updated' } }])).toEqual([{
      module: 'pov_overlay',
      config: {
        source: 'config',
        variant: 'bubble',
        font_size_ratio: 0.05,
        color: '#111111',
        stroke_color: '#ffffff',
        povs: [{ text: 'POV: Updated', start: 1, end: 4, position: 'middle', stickers: ['warning'] }],
      },
    }]);
  });

  it('builds revision input from completed edit task using the original source and executed steps', () => {
    const task = {
      _id: 'edit1',
      kind: 'video',
      mode: 'edit',
      status: 'completed',
      outputs: ['/uploads/rendered_edit.mp4'],
      edit_steps: [{ module: 'subtitle', config: { style: 'highlight' } }],
      edit_operation: {
        source: { task_id: 'source1', url: '/uploads/original.mp4', name: 'original' },
        confirmed_params: {
          steps: [{ module: 'subtitle', config: { style: 'outline_shadow' } }],
        },
      },
    };

    expect(editRevisionInputFromTask(task)).toEqual({
      sourceVideoUrl: '/uploads/original.mp4',
      sourceTaskId: 'source1',
      sourceName: 'original',
      previewUrl: '/uploads/rendered_edit.mp4',
      steps: [{ module: 'subtitle', config: { style: 'highlight' } }],
    });
  });
});
