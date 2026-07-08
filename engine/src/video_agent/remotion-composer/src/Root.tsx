import { Composition, CalculateMetadataFunction } from "remotion";
import { CatComposition, CatCompositionProps } from "./CatComposition";
import { CaptionComposition, CaptionCompositionProps } from "./CaptionComposition";
import { EffectsComposition, EffectsCompositionProps } from "./EffectsComposition";
import { PovComposition, PovCompositionProps } from "./PovComposition";
import { TransitionComposition, TransitionCompositionProps } from "./TransitionComposition";
import { UiOverlayComposition, UiOverlayCompositionProps } from "./UiOverlayComposition";

// Video geometry/duration are driven entirely by props so the composition
// matches the source clip 1:1 (set by the Python side from ffprobe).
const calculateMetadata: CalculateMetadataFunction<CaptionCompositionProps> = async ({
  props,
}) => ({
  width: (props.width as number) || 1080,
  height: (props.height as number) || 1920,
  fps: (props.fps as number) || 30,
  durationInFrames: (props.durationInFrames as number) || 300,
});

// Same shape; kept separate so future divergence (e.g. effects-specific
// duration math) doesn't tangle the caption path.
const calculateEffectsMetadata: CalculateMetadataFunction<EffectsCompositionProps> = async ({
  props,
}) => ({
  width: (props.width as number) || 1080,
  height: (props.height as number) || 1920,
  fps: (props.fps as number) || 30,
  durationInFrames: (props.durationInFrames as number) || 300,
});

const calculateCatMetadata: CalculateMetadataFunction<CatCompositionProps> = async ({
  props,
}) => ({
  width: (props.width as number) || 1080,
  height: (props.height as number) || 1920,
  fps: (props.fps as number) || 30,
  durationInFrames: (props.durationInFrames as number) || 300,
});

const calculateTransitionMetadata: CalculateMetadataFunction<TransitionCompositionProps> = async ({
  props,
}) => ({
  width: (props.width as number) || 1080,
  height: (props.height as number) || 1920,
  fps: (props.fps as number) || 30,
  durationInFrames: (props.durationInFrames as number) || 300,
});

const calculatePovMetadata: CalculateMetadataFunction<PovCompositionProps> = async ({
  props,
}) => ({
  width: (props.width as number) || 1080,
  height: (props.height as number) || 1920,
  fps: (props.fps as number) || 30,
  durationInFrames: (props.durationInFrames as number) || 300,
});

const calculateUiOverlayMetadata: CalculateMetadataFunction<UiOverlayCompositionProps> = async ({
  props,
}) => ({
  width: (props.width as number) || 1080,
  height: (props.height as number) || 1920,
  fps: (props.fps as number) || 30,
  durationInFrames: (props.durationInFrames as number) || 300,
});

export const Root: React.FC = () => {
  return (
    <>
      <Composition
        id="CaptionComposition"
        component={CaptionComposition}
        durationInFrames={300}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={
          {
            videoSrc: "",
            words: [],
            style: "highlight",
            fontSize: 52,
            color: "#FFFFFF",
            highlightColor: "#22D3EE",
            wordsPerPage: 4,
            povText: null,
          } as CaptionCompositionProps
        }
        calculateMetadata={calculateMetadata}
      />
      <Composition
        id="EffectsComposition"
        component={EffectsComposition}
        durationInFrames={300}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={
          {
            videoSrc: "",
            events: [],
          } as EffectsCompositionProps
        }
        calculateMetadata={calculateEffectsMetadata}
      />
      <Composition
        id="CatComposition"
        component={CatComposition}
        durationInFrames={300}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={
          {
            videoSrc: "",
            events: [],
          } as CatCompositionProps
        }
        calculateMetadata={calculateCatMetadata}
      />
      <Composition
        id="TransitionComposition"
        component={TransitionComposition}
        durationInFrames={300}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={
          {
            videoSrc: "",
            events: [],
          } as TransitionCompositionProps
        }
        calculateMetadata={calculateTransitionMetadata}
      />
      <Composition
        id="PovComposition"
        component={PovComposition}
        durationInFrames={300}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={
          {
            videoSrc: "",
            events: [],
          } as PovCompositionProps
        }
        calculateMetadata={calculatePovMetadata}
      />
      <Composition
        id="UiOverlayComposition"
        component={UiOverlayComposition}
        durationInFrames={300}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={
          {
            videoSrc: "",
            events: [],
          } as UiOverlayCompositionProps
        }
        calculateMetadata={calculateUiOverlayMetadata}
      />
    </>
  );
};
