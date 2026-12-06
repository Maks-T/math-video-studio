import { useEffect, useRef, useState } from 'react';
import type { Timeline, VideoProject } from '../types/algebra';
import {
  buildProjectFromTemplate,
  computeTimeline,
  getResolutionDimensions,
} from '../math/projectBuilder';
import { renderFrame } from '../canvas/renderFrame';

export interface RenderMeta {
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  durationSec: number;
  steps: Array<{ id: string; startSec: number; endSec: number; title: string }>;
}

export interface WindowRenderApi {
  loadProject: (projectJson: VideoProject | string, assets?: Record<string, string>) => Promise<RenderMeta>;
  getMeta: () => RenderMeta;
  renderFrame: (frameIndex: number) => Promise<boolean>;
  getFrameBlob: (frameIndex: number, format?: 'png' | 'jpeg', quality?: number) => Promise<string>;
}

declare global {
  interface Window {
    __render?: WindowRenderApi;
    __renderReady?: boolean;
  }
}

/**
 * Headless deterministic render mode activated via `index.html?render=1`.
 * Renders ONLY a single exact-resolution HTML Canvas with zero UI chrome,
 * zero requestAnimationFrame loops, and exposes `window.__render` + `window.__renderReady`.
 */
export function RenderModeApp() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const projectRef = useRef<VideoProject>(
    buildProjectFromTemplate({
      topicTitle: 'Минус перед скобкой',
      template: 'single',
      expressions: ['5 - (3x - 2)'],
    })
  );
  const timelineRef = useRef<Timeline>(computeTimeline(projectRef.current));
  const [dims, setDims] = useState<{ width: number; height: number }>(() =>
    getResolutionDimensions(projectRef.current)
  );

  useEffect(() => {
    let mounted = true;
    window.__renderReady = false;

    const buildMeta = (): RenderMeta => {
      const proj = projectRef.current;
      const tl = timelineRef.current;
      const d = getResolutionDimensions(proj);
      return {
        width: d.width,
        height: d.height,
        fps: tl.fps,
        totalFrames: tl.totalFrames,
        durationSec: tl.totalDurationSec,
        steps: tl.entries.map((e) => ({
          id: e.stepId,
          startSec: e.startSec,
          endSec: e.endSec,
          title: e.title,
        })),
      };
    };

    const fontsReady = (async () => {
      await Promise.all([
        document.fonts.load('500 32px Manrope'),
        document.fonts.load('600 32px Manrope'),
        document.fonts.load('700 32px Manrope'),
        document.fonts.load('800 32px Manrope'),
        document.fonts.load('italic 700 32px Manrope'),
        document.fonts.load('italic 800 32px Manrope'),
        document.fonts.load('500 24px "JetBrains Mono"'),
        document.fonts.load('700 24px "JetBrains Mono"'),
      ]);
      // Cyrillic is a separate unicode-range in Fontsource. Load it before frame zero.
      await Promise.all(['500', '600', '700', '800'].map(weight =>
        document.fonts.load(weight + ' 32px Manrope', 'Пример ё − ×')));
      await document.fonts.load('700 24px "JetBrains Mono"', 'Пример');
      await document.fonts.ready;
    })();

    const drawExactFrame = async (frameIndex: number): Promise<boolean> => {
      await fontsReady;
      const canvas = canvasRef.current;
      if (!canvas) return false;
      const d = getResolutionDimensions(projectRef.current);
      if (canvas.width !== d.width || canvas.height !== d.height) {
        canvas.width = d.width;
        canvas.height = d.height;
      }
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return false;

      const tl = timelineRef.current;
      const clampedIdx = Math.max(0, Math.min(frameIndex, tl.totalFrames - 1));
      const tSec = clampedIdx / tl.fps;
      renderFrame(ctx, projectRef.current, tl, tSec);
      return true;
    };

    const api: WindowRenderApi = {
      async loadProject(projectJson: VideoProject | string) {
        const parsed: VideoProject =
          typeof projectJson === 'string' ? (JSON.parse(projectJson) as VideoProject) : projectJson;
        projectRef.current = parsed;
        timelineRef.current = computeTimeline(parsed);
        const d = getResolutionDimensions(parsed);
        setDims(d);
        if (canvasRef.current) {
          canvasRef.current.width = d.width;
          canvasRef.current.height = d.height;
        }
        await fontsReady;
        await drawExactFrame(0);
        return buildMeta();
      },
      getMeta() {
        return buildMeta();
      },
      async renderFrame(frameIndex: number) {
        return drawExactFrame(frameIndex);
      },
      async getFrameBlob(frameIndex: number, format: 'png' | 'jpeg' = 'png', quality = 0.92) {
        await drawExactFrame(frameIndex);
        const canvas = canvasRef.current;
        if (!canvas) return '';
        const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
        const dataUrl = canvas.toDataURL(mime, quality);
        return dataUrl.split(',')[1] ?? '';
      },
    };

    window.__render = api;

    fontsReady.then(async () => {
      if (!mounted) return;
      await drawExactFrame(0);
      window.__renderReady = true;
    });

    return () => {
      mounted = false;
      window.__renderReady = false;
    };
  }, []);

  return (
    <div
      data-testid="render-mode-root"
      style={{
        margin: 0,
        padding: 0,
        width: `${dims.width}px`,
        height: `${dims.height}px`,
        overflow: 'hidden',
        background: '#000',
      }}
    >
      <canvas
        ref={canvasRef}
        data-testid="render-canvas"
        width={dims.width}
        height={dims.height}
        style={{ display: 'block', width: `${dims.width}px`, height: `${dims.height}px` }}
      />
    </div>
  );
}
