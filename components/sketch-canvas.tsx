'use client';

import '@excalidraw/excalidraw/index.css';

import { Excalidraw } from '@excalidraw/excalidraw';
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { PanelTopClose, PanelTopOpen } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string;
  }
}

if (typeof window !== 'undefined') {
  window.EXCALIDRAW_ASSET_PATH = `${import.meta.env.BASE_URL}excalidraw-assets/`;
}

type Scene = {
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState>;
  files: BinaryFiles;
};

export default function SketchCanvas({
  scene,
  onChange,
  theme,
  name,
}: {
  scene: Scene;
  onChange: (elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) => void;
  theme: 'light' | 'dark';
  name: string;
}) {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const [toolsVisible, setToolsVisible] = useState(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem('sketchspace-shape-toolbar') !== 'hidden';
  });

  useEffect(() => {
    window.localStorage.setItem('sketchspace-shape-toolbar', toolsVisible ? 'visible' : 'hidden');
  }, [toolsVisible]);

  useEffect(() => {
    const handleArrowPan = (event: KeyboardEvent) => {
      if (!apiRef.current || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;

      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) return;

      const appState = apiRef.current.getAppState();
      if (
        appState.editingTextElement ||
        appState.openDialog ||
        appState.openMenu ||
        Object.keys(appState.selectedElementIds).length
      ) return;

      const distance = (event.shiftKey ? 150 : 48) / appState.zoom.value;
      let scrollX = appState.scrollX;
      let scrollY = appState.scrollY;
      if (event.key === 'ArrowLeft') scrollX += distance;
      if (event.key === 'ArrowRight') scrollX -= distance;
      if (event.key === 'ArrowUp') scrollY += distance;
      if (event.key === 'ArrowDown') scrollY -= distance;

      event.preventDefault();
      apiRef.current.updateScene({ appState: { scrollX, scrollY } });
    };

    window.addEventListener('keydown', handleArrowPan, { capture: true });
    return () => window.removeEventListener('keydown', handleArrowPan, { capture: true });
  }, []);

  return (
    <div className={`sketchspace-editor ${toolsVisible ? '' : 'sketchspace-editor--tools-hidden'}`}>
      <button
        type="button"
        className="sketchspace-editor__toolbar-toggle"
        aria-label={toolsVisible ? 'Hide shape toolbar' : 'Show shape toolbar'}
        title={toolsVisible ? 'Hide drawing tools' : 'Show drawing tools'}
        onClick={() => setToolsVisible((visible) => !visible)}
      >
        {toolsVisible ? <PanelTopClose aria-hidden="true" /> : <PanelTopOpen aria-hidden="true" />}
      </button>
      <Excalidraw
        excalidrawAPI={(api) => {
          apiRef.current = api;
        }}
        initialData={{
          elements: scene.elements,
          appState: {
            gridSize: 20,
            gridStep: 5,
            ...scene.appState,
            gridModeEnabled: true,
            theme,
          },
          files: scene.files,
        }}
        onChange={onChange}
        theme={theme}
        gridModeEnabled
        name={name}
        autoFocus
        handleKeyboardGlobally
        UIOptions={{
          canvasActions: {
            loadScene: false,
            saveToActiveFile: false,
            export: { saveFileToDisk: true },
          },
        }}
      />
    </div>
  );
}
