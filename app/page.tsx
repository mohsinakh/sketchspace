'use client';

import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Ellipsis,
  FileDown,
  FilePlus2,
  Folder,
  FolderOpen,
  Import,
  Menu,
  Moon,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Share2,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Button } from '@/components/ui/button';

if (typeof window !== 'undefined' && window.__SKETCHSPACE_NATIVE_DPR__ !== undefined) {
  Reflect.deleteProperty(window, 'devicePixelRatio');
  window.__SKETCHSPACE_NATIVE_DPR__ = undefined;
}

const SketchCanvas = dynamic(() => import('@/components/sketch-canvas'), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-sm text-[#85838e]">Loading drawing tools…</div>,
});

declare global {
  interface Window {
    __SKETCHSPACE_NATIVE_DPR__?: number;
    showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  }
}

type LocalDirectoryHandle = FileSystemDirectoryHandle & {
  queryPermission: (options: { mode: 'readwrite' }) => Promise<PermissionState>;
  requestPermission: (options: { mode: 'readwrite' }) => Promise<PermissionState>;
  entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
};

type Scene = {
  type: 'excalidraw';
  version: number;
  source: string;
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState>;
  files: BinaryFiles;
};

type Project = {
  id: string;
  name: string;
  color: string;
  createdAt: number;
  folderName?: string;
};

type Design = {
  id: string;
  projectId: string | null;
  name: string;
  fileName: string;
  updatedAt: number;
  scene: Scene;
};

type Workspace = {
  version: 1;
  projects: Project[];
  designs: Design[];
  activeProjectId: string | null;
  activeDesignId: string;
  theme: 'light' | 'dark';
  workspaceFolderConnected?: boolean;
};

type ModalState =
  | { type: 'new-project'; title: string; label: string; value: string }
  | { type: 'new-design'; title: string; label: string; value: string; projectId: string | null }
  | { type: 'import-design'; title: string; files: File[]; projectId: string | null }
  | { type: 'rename-project'; title: string; label: string; value: string; id: string }
  | { type: 'rename-design'; title: string; label: string; value: string; id: string }
  | null;

const DATABASE_NAME = 'sketchspace-local';
const WORKSPACE_STORE = 'workspace';
const HANDLE_STORE = 'handles';
const WORKSPACE_HANDLE_KEY = 'workspace-root';
const PROJECT_COLORS = ['#6965db', '#e85988', '#2f9e8f', '#e08a26', '#4c7be5', '#8e5ac7'];

const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const safeFileName = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'untitled';

const blankScene = (): Scene => ({
  type: 'excalidraw',
  version: 2,
  source: 'https://sketchspace.local',
  elements: [],
  appState: {
    viewBackgroundColor: '#fbfbfd',
    gridModeEnabled: true,
    gridSize: 20,
    gridStep: 5,
  },
  files: {},
});

function createDefaultWorkspace(): Workspace {
  const projectId = uid();
  const ideasId = uid();
  const designId = uid();
  return {
    version: 1,
    projects: [
      { id: projectId, name: 'My first project', color: PROJECT_COLORS[0], createdAt: Date.now(), folderName: `my-first-project--${projectId.slice(0, 8)}` },
      { id: ideasId, name: 'Quick ideas', color: PROJECT_COLORS[1], createdAt: Date.now(), folderName: `quick-ideas--${ideasId.slice(0, 8)}` },
    ],
    designs: [
      {
        id: designId,
        projectId,
        name: 'Welcome board',
        fileName: `welcome-board--${designId.slice(0, 8)}.excalidraw`,
        updatedAt: Date.now(),
        scene: blankScene(),
      },
    ],
    activeProjectId: projectId,
    activeDesignId: designId,
    theme: 'light',
  };
}

function normalizeWorkspace(stored: Workspace): Workspace {
  const projects = stored.projects.map((project) => ({
    ...project,
    folderName: project.folderName || `${safeFileName(project.name)}--${project.id.slice(0, 8)}`,
  }));
  const projectExists = stored.activeProjectId === null || projects.some((project) => project.id === stored.activeProjectId);
  const activeProjectId = projectExists ? stored.activeProjectId : projects[0]?.id ?? null;
  const activeDesignId = stored.designs.some((design) => design.id === stored.activeDesignId)
    ? stored.activeDesignId
    : stored.designs.find((design) => design.projectId === activeProjectId)?.id ?? '';
  return { ...stored, projects, activeProjectId, activeDesignId };
}

async function readPortableWorkspace(): Promise<Workspace | undefined> {
  const response = await fetch(`${import.meta.env.BASE_URL}sketchspace-workspace.backup.json`, { cache: 'no-store' });
  if (response.status === 404) return;
  if (!response.ok) throw new Error('Could not load the workspace backup.');
  const backup = await response.json() as Workspace | null;
  if (backup?.version !== 1 || !Array.isArray(backup.projects) || !Array.isArray(backup.designs)) {
    throw new Error('Invalid workspace backup.');
  }
  return normalizeWorkspace({ ...backup, workspaceFolderConnected: false });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(WORKSPACE_STORE)) {
        request.result.createObjectStore(WORKSPACE_STORE);
      }
      if (!request.result.objectStoreNames.contains(HANDLE_STORE)) {
        request.result.createObjectStore(HANDLE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readStored<T>(storeName: string, key: string): Promise<T | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName).objectStore(storeName).get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error);
  });
}

async function writeStored<T>(storeName: string, key: string, value: T): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).put(value, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

function downloadJson(value: unknown, fileName: string) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function compactAppState(appState: Partial<AppState>): Partial<AppState> {
  const persistentKeys = [
    'viewBackgroundColor',
    'currentItemStrokeColor',
    'currentItemBackgroundColor',
    'currentItemFillStyle',
    'currentItemStrokeWidth',
    'currentItemStrokeStyle',
    'currentItemRoughness',
    'currentItemOpacity',
    'currentItemFontFamily',
    'currentItemFontSize',
    'currentItemTextAlign',
    'currentItemRoundness',
    'currentItemStartArrowhead',
    'currentItemEndArrowhead',
    'currentItemArrowType',
    'scrollX',
    'scrollY',
    'zoom',
    'gridSize',
    'gridStep',
    'gridModeEnabled',
    'objectsSnapModeEnabled',
  ] as const;
  const source = appState as unknown as Record<string, unknown>;
  return Object.fromEntries(
    persistentKeys
      .filter((key) => source[key] !== undefined)
      .map((key) => [key, source[key]]),
  ) as Partial<AppState>;
}

function relativeTime(time: number) {
  const seconds = Math.max(1, Math.floor((Date.now() - time) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export default function Home() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const workspaceRef = useRef<Workspace | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [search, setSearch] = useState('');
  const [editorKey, setEditorKey] = useState(0);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'folder' | 'error'>('saved');
  const [modal, setModal] = useState<ModalState>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [projectMenuId, setProjectMenuId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const saveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const saveRevisions = useRef(new Map<string, number>());
  const lastQueuedScenes = useRef(new Map<string, string>());
  const designInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    const timers = saveTimers.current;
    readStored<Workspace>(WORKSPACE_STORE, 'current')
      .then(async (stored) => {
        const next = stored ? normalizeWorkspace(stored) : (await readPortableWorkspace()) ?? createDefaultWorkspace();
        if (!live) return;
        if (!stored) await writeStored(WORKSPACE_STORE, 'current', next);
        if (!live) return;
        workspaceRef.current = next;
        setWorkspace(next);
        document.documentElement.classList.toggle('dark', next.theme === 'dark');
      })
      .catch(() => {
        const next = createDefaultWorkspace();
        workspaceRef.current = next;
        setWorkspace(next);
        setToast('Using a temporary workspace because local storage is unavailable.');
      });
    return () => {
      live = false;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  const activeProject = workspace?.projects.find((project) => project.id === workspace.activeProjectId);
  const activeProjectName = activeProject?.name ?? 'Free designs';
  const activeDesign = workspace?.designs.find((design) => design.id === workspace.activeDesignId);
  const projectDesigns = useMemo(() => {
    if (!workspace) return [];
    const query = search.trim().toLowerCase();
    return workspace.designs
      .filter((design) => design.projectId === workspace.activeProjectId)
      .filter((design) => !query || design.name.toLowerCase().includes(query))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [search, workspace]);

  const persist = useCallback(async (next: Workspace) => {
    workspaceRef.current = next;
    setWorkspace(next);
    await writeStored(WORKSPACE_STORE, 'current', next);
  }, []);

  const showToast = (message: string) => setToast(message);

  const writeJsonFile = useCallback(async (directory: FileSystemDirectoryHandle, fileName: string, value: unknown) => {
    const fileHandle = await directory.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(value, null, 2));
    await writable.close();
  }, []);

  const readJsonFile = useCallback(async (directory: FileSystemDirectoryHandle, fileName: string) => {
    try {
      const fileHandle = await directory.getFileHandle(fileName);
      return JSON.parse(await (await fileHandle.getFile()).text()) as unknown;
    } catch {
      return undefined;
    }
  }, []);

  const syncWorkspaceFolder = useCallback(async (nextWorkspace?: Workspace) => {
    const current = nextWorkspace ?? workspaceRef.current;
    if (!current) return false;
    const root = await readStored<LocalDirectoryHandle>(HANDLE_STORE, WORKSPACE_HANDLE_KEY);
    if (!root) return false;
    let permission = await root.queryPermission({ mode: 'readwrite' });
    if (permission !== 'granted') permission = await root.requestPermission({ mode: 'readwrite' });
    if (permission !== 'granted') return false;

    const projectsDirectory = await root.getDirectoryHandle('Projects', { create: true });
    const freeDirectory = await root.getDirectoryHandle('Free Designs', { create: true });
    for (const project of current.projects) {
      const folderName = project.folderName || `${safeFileName(project.name)}--${project.id.slice(0, 8)}`;
      const directory = await projectsDirectory.getDirectoryHandle(folderName, { create: true });
      const designs = current.designs.filter((design) => design.projectId === project.id);
      for (const design of designs) await writeJsonFile(directory, design.fileName, design.scene);
      await writeJsonFile(directory, '_sketchspace-project.json', {
        kind: 'sketchspace-folder',
        version: 1,
        project: { id: project.id, name: project.name, color: project.color, folderName },
        updatedAt: Date.now(),
        designs: designs.map(({ id, name, fileName, updatedAt }) => ({ id, name, fileName, updatedAt })),
      });
    }

    const freeDesigns = current.designs.filter((design) => design.projectId === null);
    for (const design of freeDesigns) await writeJsonFile(freeDirectory, design.fileName, design.scene);
    await writeJsonFile(freeDirectory, '_sketchspace-free-designs.json', {
      kind: 'sketchspace-free-designs',
      version: 1,
      updatedAt: Date.now(),
      designs: freeDesigns.map(({ id, name, fileName, updatedAt }) => ({ id, name, fileName, updatedAt })),
    });
    await writeJsonFile(root, '_sketchspace-workspace.json', {
      kind: 'sketchspace-workspace',
      version: 1,
      updatedAt: Date.now(),
      projects: current.projects.map(({ id, name, color, folderName }) => ({ id, name, color, folderName })),
    });
    return true;
  }, [writeJsonFile]);

  const withWritableWorkspaceRoot = useCallback(async () => {
    const root = await readStored<LocalDirectoryHandle>(HANDLE_STORE, WORKSPACE_HANDLE_KEY);
    if (!root) return undefined;
    let permission = await root.queryPermission({ mode: 'readwrite' });
    if (permission !== 'granted') permission = await root.requestPermission({ mode: 'readwrite' });
    return permission === 'granted' ? root : undefined;
  }, []);

  const removeSyncedDesignFile = useCallback(async (design: Design, current: Workspace) => {
    const root = await withWritableWorkspaceRoot();
    if (!root) return;
    let directory: FileSystemDirectoryHandle;
    if (design.projectId === null) {
      directory = await root.getDirectoryHandle('Free Designs');
    } else {
      const project = current.projects.find((item) => item.id === design.projectId);
      if (!project?.folderName) return;
      directory = await (await root.getDirectoryHandle('Projects')).getDirectoryHandle(project.folderName);
    }
    await directory.removeEntry(design.fileName);
  }, [withWritableWorkspaceRoot]);

  const removeSyncedProjectFolder = useCallback(async (project: Project) => {
    const root = await withWritableWorkspaceRoot();
    if (!root || !project.folderName) return;
    const projectsDirectory = await root.getDirectoryHandle('Projects');
    await projectsDirectory.removeEntry(project.folderName, { recursive: true });
  }, [withWritableWorkspaceRoot]);

  const scheduleSceneSave = useCallback(
    (elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
      const current = workspaceRef.current;
      if (!current?.activeDesignId) return;
      const designId = current.activeDesignId;
      const serializedScene = JSON.stringify({
        type: 'excalidraw',
        version: 2,
        source: 'https://sketchspace.local',
        elements,
        appState: compactAppState(appState),
        files,
      });
      if (lastQueuedScenes.current.get(designId) === serializedScene) return;

      const storedDesign = current.designs.find((design) => design.id === designId);
      if (!storedDesign) return;
      if (JSON.stringify(storedDesign.scene) === serializedScene) {
        const pendingTimer = saveTimers.current.get(designId);
        if (pendingTimer) clearTimeout(pendingTimer);
        saveTimers.current.delete(designId);
        saveRevisions.current.delete(designId);
        lastQueuedScenes.current.set(designId, serializedScene);
        if (!saveRevisions.current.size) setSaveState(current.workspaceFolderConnected ? 'folder' : 'saved');
        return;
      }

      const scene = JSON.parse(serializedScene) as Scene;
      const revision = (saveRevisions.current.get(designId) || 0) + 1;
      saveRevisions.current.set(designId, revision);
      lastQueuedScenes.current.set(designId, serializedScene);
      const pendingTimer = saveTimers.current.get(designId);
      if (pendingTimer) clearTimeout(pendingTimer);
      setSaveState('saving');

      const timer = setTimeout(async () => {
        saveTimers.current.delete(designId);
        const latest = workspaceRef.current;
        if (!latest?.designs.some((design) => design.id === designId)) {
          saveRevisions.current.delete(designId);
          if (!saveRevisions.current.size) setSaveState(latest?.workspaceFolderConnected ? 'folder' : 'saved');
          return;
        }
        const next: Workspace = {
          ...latest,
          designs: latest.designs.map((design) =>
            design.id === designId ? { ...design, scene, updatedAt: Date.now() } : design,
          ),
        };
        try {
          await persist(next);
          if (saveRevisions.current.get(designId) === revision) {
            saveRevisions.current.delete(designId);
            if (!saveRevisions.current.size) setSaveState('saved');
          }
          const synced = await syncWorkspaceFolder(next).catch(() => false);
          if (synced && !saveRevisions.current.size) setSaveState('folder');
        } catch {
          if (saveRevisions.current.get(designId) === revision) {
            saveRevisions.current.delete(designId);
            lastQueuedScenes.current.delete(designId);
          }
          if (!saveRevisions.current.size) setSaveState('error');
          setToast('Could not save this change locally.');
        }
      }, 550);
      saveTimers.current.set(designId, timer);
    },
    [persist, syncWorkspaceFolder],
  );

  const switchProject = (projectId: string | null) => {
    if (!workspace) return;
    const firstDesign = workspace.designs
      .filter((design) => design.projectId === projectId)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const next = { ...workspace, activeProjectId: projectId, activeDesignId: firstDesign?.id ?? '' };
    void persist(next);
    setEditorKey((value) => value + 1);
    setProjectMenuId(null);
    if (window.innerWidth < 768) setSidebarOpen(false);
  };

  const switchDesign = (designId: string) => {
    if (!workspace || designId === workspace.activeDesignId) return;
    const next = { ...workspace, activeDesignId: designId };
    void persist(next);
    setEditorKey((value) => value + 1);
    if (window.innerWidth < 768) setSidebarOpen(false);
  };

  const createProject = async (name: string) => {
    if (!workspace || !name.trim()) return;
    const id = uid();
    const project: Project = {
      id,
      name: name.trim(),
      color: PROJECT_COLORS[workspace.projects.length % PROJECT_COLORS.length],
      createdAt: Date.now(),
      folderName: `${safeFileName(name)}--${id.slice(0, 8)}`,
    };
    const next = { ...workspace, projects: [...workspace.projects, project], activeProjectId: id, activeDesignId: '' };
    await persist(next);
    await syncWorkspaceFolder(next).catch(() => false);
    setEditorKey((value) => value + 1);
    setModal(null);
    showToast(`Created “${project.name}”.`);
  };

  const createDesign = async (name: string, projectId: string | null) => {
    if (!workspace || !name.trim()) return;
    const id = uid();
    const design: Design = {
      id,
      projectId,
      name: name.trim(),
      fileName: `${safeFileName(name)}--${id.slice(0, 8)}.excalidraw`,
      updatedAt: Date.now(),
      scene: blankScene(),
    };
    const next = { ...workspace, designs: [...workspace.designs, design], activeProjectId: projectId, activeDesignId: id };
    await persist(next);
    await syncWorkspaceFolder(next).catch(() => false);
    setEditorKey((value) => value + 1);
    setModal(null);
    showToast(`Created “${design.name}”.`);
  };

  const renameProject = async (id: string, name: string) => {
    if (!workspace || !name.trim()) return;
    const next = {
      ...workspace,
      projects: workspace.projects.map((project) => (project.id === id ? { ...project, name: name.trim() } : project)),
    };
    await persist(next);
    await syncWorkspaceFolder(next).catch(() => false);
    setModal(null);
  };

  const renameDesign = async (id: string, name: string) => {
    if (!workspace || !name.trim()) return;
    const next = {
      ...workspace,
      designs: workspace.designs.map((design) =>
        design.id === id ? { ...design, name: name.trim(), updatedAt: Date.now() } : design,
      ),
    };
    await persist(next);
    await syncWorkspaceFolder(next).catch(() => false);
    setModal(null);
  };

  const duplicateDesign = async (design: Design) => {
    if (!workspace) return;
    const id = uid();
    const copy: Design = {
      ...design,
      id,
      name: `${design.name} copy`,
      fileName: `${safeFileName(design.name)}-copy--${id.slice(0, 8)}.excalidraw`,
      updatedAt: Date.now(),
    };
    const next = { ...workspace, designs: [...workspace.designs, copy], activeProjectId: copy.projectId, activeDesignId: id };
    await persist(next);
    await syncWorkspaceFolder(next).catch(() => false);
    setEditorKey((value) => value + 1);
    showToast('Design duplicated.');
  };

  const removeDesign = async (design: Design) => {
    if (!workspace || !window.confirm(`Delete “${design.name}” from this device${workspace.workspaceFolderConnected ? ' and the connected workspace folder' : ''}?`)) return;
    const pendingTimer = saveTimers.current.get(design.id);
    if (pendingTimer) clearTimeout(pendingTimer);
    saveTimers.current.delete(design.id);
    saveRevisions.current.delete(design.id);
    lastQueuedScenes.current.delete(design.id);
    if (!saveRevisions.current.size) setSaveState(workspace.workspaceFolderConnected ? 'folder' : 'saved');
    try {
      await removeSyncedDesignFile(design, workspace);
    } catch {
      showToast('The design could not be removed from the connected folder.');
      return;
    }
    const remaining = workspace.designs.filter((item) => item.id !== design.id);
    const nextActive = remaining.find((item) => item.projectId === design.projectId)?.id ?? '';
    const next = { ...workspace, designs: remaining, activeDesignId: nextActive };
    await persist(next);
    await syncWorkspaceFolder(next).catch(() => false);
    setEditorKey((value) => value + 1);
  };

  const removeProject = async (project: Project) => {
    if (!workspace) return;
    if (!window.confirm(`Delete “${project.name}” and all of its designs from this device${workspace.workspaceFolderConnected ? ' and the connected workspace folder' : ''}?`)) return;
    for (const design of workspace.designs.filter((item) => item.projectId === project.id)) {
      const pendingTimer = saveTimers.current.get(design.id);
      if (pendingTimer) clearTimeout(pendingTimer);
      saveTimers.current.delete(design.id);
      saveRevisions.current.delete(design.id);
      lastQueuedScenes.current.delete(design.id);
    }
    if (!saveRevisions.current.size) setSaveState(workspace.workspaceFolderConnected ? 'folder' : 'saved');
    try {
      await removeSyncedProjectFolder(project);
    } catch {
      showToast('The project could not be removed from the connected folder.');
      return;
    }
    const projects = workspace.projects.filter((item) => item.id !== project.id);
    const designs = workspace.designs.filter((design) => design.projectId !== project.id);
    const activeProjectId = workspace.activeProjectId === project.id ? projects[0]?.id ?? null : workspace.activeProjectId;
    const activeDesignId = designs.some((design) => design.id === workspace.activeDesignId)
      ? workspace.activeDesignId
      : designs.find((design) => design.projectId === activeProjectId)?.id ?? '';
    const next = { ...workspace, projects, designs, activeProjectId, activeDesignId };
    await persist(next);
    await syncWorkspaceFolder(next).catch(() => false);
    setEditorKey((value) => value + 1);
    setProjectMenuId(null);
  };

  const connectFolder = async () => {
    if (!workspace) return;
    if (!window.showDirectoryPicker) {
      showToast('Folder sync is available in Chrome and Edge. You can still import and export files.');
      return;
    }
    try {
      let root = workspace.workspaceFolderConnected
        ? await readStored<LocalDirectoryHandle>(HANDLE_STORE, WORKSPACE_HANDLE_KEY)
        : undefined;
      if (root) {
        let permission = await root.queryPermission({ mode: 'readwrite' });
        if (permission !== 'granted') permission = await root.requestPermission({ mode: 'readwrite' });
        if (permission !== 'granted') root = undefined;
      }
      if (!root) root = (await window.showDirectoryPicker({ mode: 'readwrite' })) as LocalDirectoryHandle;
      await writeStored(HANDLE_STORE, WORKSPACE_HANDLE_KEY, root);
      const projectsDirectory = await root.getDirectoryHandle('Projects', { create: true }) as LocalDirectoryHandle;
      const freeDirectory = await root.getDirectoryHandle('Free Designs', { create: true }) as LocalDirectoryHandle;
      const projects = [...workspace.projects];
      const designs = [...workspace.designs];

      const importDirectoryDesigns = async (directory: LocalDirectoryHandle, projectId: string | null, manifestName: string) => {
        const manifest = await readJsonFile(directory, manifestName) as {
          designs?: Array<{ id?: string; name?: string; fileName?: string; updatedAt?: number }>;
        } | undefined;
        const metadata = new Map((manifest?.designs || []).map((design) => [design.fileName, design]));
        for await (const [fileName, entry] of directory.entries()) {
          if (entry.kind !== 'file' || !/\.excalidraw$/i.test(fileName)) continue;
          try {
            const file = await (entry as FileSystemFileHandle).getFile();
            const parsed = JSON.parse(await file.text()) as Scene;
            if (parsed.type !== 'excalidraw' || !Array.isArray(parsed.elements)) continue;
            const meta = metadata.get(fileName);
            const existingIndex = designs.findIndex((design) => design.projectId === projectId && design.fileName === fileName);
            const scene: Scene = { ...parsed, files: parsed.files || {}, appState: parsed.appState || {} };
            if (existingIndex >= 0) {
              designs[existingIndex] = {
                ...designs[existingIndex],
                name: meta?.name || designs[existingIndex].name,
                updatedAt: Math.max(meta?.updatedAt || 0, file.lastModified),
                scene,
              };
            } else {
              const id = meta?.id && !designs.some((design) => design.id === meta.id) ? meta.id : uid();
              designs.push({
                id,
                projectId,
                name: meta?.name || fileName.replace(/--[a-z0-9-]{8}\.excalidraw$/i, '').replace(/\.excalidraw$/i, '').replace(/-/g, ' '),
                fileName,
                updatedAt: meta?.updatedAt || file.lastModified || Date.now(),
                scene,
              });
            }
          } catch {
            // Keep scanning when a folder contains an unrelated or invalid JSON file.
          }
        }
      };

      for await (const [folderName, entry] of projectsDirectory.entries()) {
        if (entry.kind !== 'directory') continue;
        const directory = entry as LocalDirectoryHandle;
        const manifest = await readJsonFile(directory, '_sketchspace-project.json') as {
          project?: string | { id?: string; name?: string; color?: string; folderName?: string };
        } | undefined;
        const projectMeta = typeof manifest?.project === 'object' ? manifest.project : undefined;
        const existingIndex = projects.findIndex((project) =>
          (projectMeta?.id && project.id === projectMeta.id) || project.folderName === folderName,
        );
        let projectId: string;
        if (existingIndex >= 0) {
          projectId = projects[existingIndex].id;
          projects[existingIndex] = {
            ...projects[existingIndex],
            name: projectMeta?.name || (typeof manifest?.project === 'string' ? manifest.project : projects[existingIndex].name),
            color: projectMeta?.color || projects[existingIndex].color,
            folderName,
          };
        } else {
          projectId = uid();
          projects.push({
            id: projectId,
            name: projectMeta?.name || (typeof manifest?.project === 'string' ? manifest.project : folderName.replace(/--[a-z0-9-]{8}$/i, '').replace(/-/g, ' ')),
            color: projectMeta?.color || PROJECT_COLORS[projects.length % PROJECT_COLORS.length],
            createdAt: Date.now(),
            folderName,
          });
        }
        await importDirectoryDesigns(directory, projectId, '_sketchspace-project.json');
      }
      await importDirectoryDesigns(freeDirectory, null, '_sketchspace-free-designs.json');

      const activeDesignId = designs.some((design) => design.id === workspace.activeDesignId)
        ? workspace.activeDesignId
        : designs.find((design) => design.projectId === workspace.activeProjectId)?.id ?? '';
      const next: Workspace = { ...workspace, projects, designs, activeDesignId, workspaceFolderConnected: true };
      await persist(next);
      await syncWorkspaceFolder(next);
      setSaveState('folder');
      showToast(`Connected “${root.name}”. Projects and free designs now sync to separate folders.`);
    } catch (error) {
      if ((error as DOMException).name !== 'AbortError') showToast('The folder could not be connected.');
    }
  };

  const exportProject = (project: Project | null = activeProject ?? null) => {
    if (!workspace) return;
    const projectId = project?.id ?? null;
    const projectName = project?.name ?? 'Free designs';
    const payload = {
      kind: 'sketchspace-project',
      version: 1,
      exportedAt: new Date().toISOString(),
      project: { name: projectName, color: project?.color ?? PROJECT_COLORS[0] },
      designs: workspace.designs.filter((design) => design.projectId === projectId),
    };
    downloadJson(payload, `${safeFileName(projectName)}.sketchspace.json`);
    showToast(`${projectName} exported as a portable file.`);
    setShareOpen(false);
  };

  const exportDesign = () => {
    if (!activeDesign) return;
    downloadJson(activeDesign.scene, activeDesign.fileName);
    showToast('Design exported as an Excalidraw file.');
    setShareOpen(false);
  };

  const copyDesign = async () => {
    if (!activeDesign) return;
    await navigator.clipboard.writeText(JSON.stringify(activeDesign.scene));
    showToast('Portable design JSON copied.');
    setShareOpen(false);
  };

  const importFiles = async (files: File[], destinationProjectId: string | null, projectBundleOnly = false) => {
    if (!files.length || !workspace) return;
    let next = workspace;
    let lastDesignId = next.activeDesignId;
    let importedCount = 0;
    for (const file of files) {
      try {
        const parsed = JSON.parse(await file.text()) as Scene & {
          kind?: string;
          project?: { name?: string; color?: string };
          designs?: Design[];
        };
        if (parsed.kind === 'sketchspace-project' && Array.isArray(parsed.designs)) {
          if (!projectBundleOnly) throw new Error('Choose Import project backup for this file');
          const projectId = uid();
          const project: Project = {
            id: projectId,
            name: parsed.project?.name || file.name.replace(/\.sketchspace\.json$/i, ''),
            color: parsed.project?.color || PROJECT_COLORS[next.projects.length % PROJECT_COLORS.length],
            createdAt: Date.now(),
            folderName: `${safeFileName(parsed.project?.name || file.name.replace(/\.sketchspace\.json$/i, ''))}--${projectId.slice(0, 8)}`,
          };
          const designs = parsed.designs.map((design) => {
            const id = uid();
            return {
              ...design,
              id,
              projectId,
              fileName: `${safeFileName(design.name)}--${id.slice(0, 8)}.excalidraw`,
              updatedAt: Date.now(),
            };
          });
          next = {
            ...next,
            projects: [...next.projects, project],
            designs: [...next.designs, ...designs],
            activeProjectId: projectId,
            activeDesignId: designs[0]?.id ?? '',
          };
          lastDesignId = designs[0]?.id ?? '';
          importedCount += designs.length;
        } else if (parsed.type === 'excalidraw' && Array.isArray(parsed.elements)) {
          if (projectBundleOnly) throw new Error('Not a project backup');
          const id = uid();
          const name = file.name.replace(/\.(excalidraw|json)$/i, '') || 'Imported design';
          const design: Design = {
            id,
            projectId: destinationProjectId,
            name,
            fileName: `${safeFileName(name)}--${id.slice(0, 8)}.excalidraw`,
            updatedAt: Date.now(),
            scene: {
              type: 'excalidraw',
              version: parsed.version || 2,
              source: 'https://sketchspace.local',
              elements: parsed.elements,
              appState: parsed.appState || {},
              files: parsed.files || {},
            },
          };
          next = { ...next, designs: [...next.designs, design], activeProjectId: destinationProjectId, activeDesignId: id };
          lastDesignId = id;
          importedCount += 1;
        } else {
          throw new Error('Unsupported file');
        }
      } catch {
        showToast(`Could not import ${file.name}.`);
      }
    }
    if (next !== workspace) {
      next = { ...next, activeDesignId: lastDesignId };
      await persist(next);
      await syncWorkspaceFolder(next).catch(() => false);
      setEditorKey((value) => value + 1);
      showToast(`${importedCount} design${importedCount === 1 ? '' : 's'} imported.`);
    }
    if (designInputRef.current) designInputRef.current.value = '';
    if (projectInputRef.current) projectInputRef.current.value = '';
    setModal(null);
    setImportOpen(false);
  };

  const toggleTheme = async () => {
    if (!workspace) return;
    const theme = workspace.theme === 'light' ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark', theme === 'dark');
    await persist({ ...workspace, theme });
  };

  const submitModal = async () => {
    if (!modal) return;
    if (modal.type === 'new-project') await createProject(modal.value);
    if (modal.type === 'new-design') await createDesign(modal.value, modal.projectId);
    if (modal.type === 'import-design') await importFiles(modal.files, modal.projectId);
    if (modal.type === 'rename-project') await renameProject(modal.id, modal.value);
    if (modal.type === 'rename-design') await renameDesign(modal.id, modal.value);
  };

  if (!workspace) {
    return (
      <main className="grid h-screen place-items-center bg-[#f9f9fc] text-[#2b2936]">
        <div className="flex items-center gap-3 text-sm font-medium"><span className="size-2 animate-pulse rounded-full bg-[#6965db]" /> Opening your local workspace…</div>
      </main>
    );
  }

  return (
    <main className="h-screen overflow-hidden bg-[#f8f8fb] text-[#1f1e27] dark:bg-[#17171d] dark:text-[#f4f3f8]">
      <header className="relative z-50 flex h-14 items-center justify-between border-b border-[#e6e5ed] bg-white px-2.5 dark:border-[#303039] dark:bg-[#202027]">
        <div className="flex min-w-0 items-center gap-1.5">
          <Button variant="ghost" size="icon" aria-label="Toggle project sidebar" onClick={() => setSidebarOpen((value) => !value)}><Menu /></Button>
          <div className="grid size-8 shrink-0 place-items-center rounded-[11px] bg-[#6965db] text-sm font-bold text-white shadow-sm">S</div>
          <span className="hidden font-semibold tracking-[-0.025em] sm:inline">Sketchspace</span>
          <ChevronRight className="mx-1 hidden size-3.5 text-[#aaa8b2] sm:block" />
          <span className="hidden max-w-[150px] truncate text-sm font-medium text-[#65636e] sm:inline dark:text-[#b8b6c1]">{activeProjectName}</span>
          {activeDesign && (
            <>
              <ChevronRight className="mx-1 hidden size-3.5 text-[#aaa8b2] lg:block" />
              <button
                className="hidden max-w-[190px] truncate rounded-md px-1.5 py-1 text-sm font-medium hover:bg-[#f3f2f7] lg:block dark:hover:bg-[#2d2d35]"
                onClick={() => setModal({ type: 'rename-design', title: 'Rename design', label: 'Design name', value: activeDesign.name, id: activeDesign.id })}
              >
                {activeDesign.name}
              </button>
            </>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <div className="mr-1 hidden items-center gap-1.5 text-xs text-[#777580] sm:flex dark:text-[#aaa8b3]">
            {saveState === 'saving'
              ? <span className="size-2 animate-pulse rounded-full bg-[#e09b31]" />
              : saveState === 'error'
                ? <X className="size-3.5 text-[#d04444]" />
                : <Check className="size-3.5 text-[#2f9e67]" />}
            {saveState === 'saving' ? 'Saving…' : saveState === 'folder' ? 'Saved to folder' : saveState === 'error' ? 'Save failed' : 'Saved locally'}
          </div>
          <Button variant="ghost" size="icon" aria-label="Toggle theme" onClick={toggleTheme}>{workspace.theme === 'light' ? <Moon /> : <Sun />}</Button>
          <div className="relative">
            <Button variant="outline" size="sm" onClick={() => setShareOpen((value) => !value)}><Share2 /> <span className="hidden sm:inline">Share</span><ChevronDown className="size-3" /></Button>
            {shareOpen && (
              <div className="absolute right-0 top-10 z-[80] w-64 rounded-xl border border-[#dfdee8] bg-white p-1.5 shadow-[0_18px_50px_rgba(25,23,38,0.16)] dark:border-[#393843] dark:bg-[#26262e]">
                <p className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.09em] text-[#9694a0]">Portable sharing</p>
                <MenuAction icon={<FileDown />} title="Download design" note="Excalidraw file" onClick={exportDesign} disabled={!activeDesign} />
                <MenuAction icon={<Download />} title="Export project" note="All designs in one file" onClick={() => exportProject()} />
                <MenuAction icon={<Download />} title="Export workspace backup" note="All projects and free designs" onClick={() => {
                  if (saveState === 'saving' || saveState === 'error') {
                    setToast('Wait until the workspace is saved before exporting.');
                    return;
                  }
                  downloadJson({ ...workspace, workspaceFolderConnected: false }, 'sketchspace-workspace.backup.json');
                  setShareOpen(false);
                }} />
                <MenuAction icon={<Copy />} title="Copy design JSON" note="Paste into a message or file" onClick={copyDesign} disabled={!activeDesign} />
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="relative flex h-[calc(100vh-3.5rem)]">
        <aside
          className={`absolute inset-y-0 left-0 z-40 flex shrink-0 flex-col overflow-hidden border-r border-[#e6e5ed] bg-white transition-[width,transform] duration-200 ease-out md:relative dark:border-[#303039] dark:bg-[#202027] ${sidebarOpen ? 'w-[264px] translate-x-0' : 'w-0 -translate-x-full md:translate-x-0'}`}
        >
          <div className={`flex min-h-0 w-[264px] flex-1 flex-col overflow-hidden p-3 ${sidebarOpen ? 'opacity-100' : 'opacity-0'}`}>
            <div className="grid grid-cols-[1fr_38px] gap-2">
              <Button className="justify-start bg-[#6965db] text-white hover:bg-[#5c58ca]" onClick={() => setModal({ type: 'new-design', title: 'New design', label: 'Design name', value: 'Untitled design', projectId: workspace.activeProjectId })}><Plus /> New design</Button>
              <div className="relative">
                <Button variant="outline" size="icon" aria-label="Import options" onClick={() => setImportOpen((value) => !value)}><Import /></Button>
                {importOpen && (
                  <div className="absolute right-0 top-10 z-[80] w-60 rounded-xl border border-[#dfdee8] bg-white p-1.5 shadow-[0_18px_50px_rgba(25,23,38,0.16)] dark:border-[#393843] dark:bg-[#26262e]">
                    <MenuAction icon={<FileDown />} title="Import designs" note="Choose destination next" onClick={() => designInputRef.current?.click()} />
                    <MenuAction icon={<Folder />} title="Import project backup" note="Creates a project" onClick={() => projectInputRef.current?.click()} />
                    <MenuAction icon={<FolderOpen />} title="Connect workspace folder" note="Import and keep folders synced" onClick={() => void connectFolder()} />
                  </div>
                )}
              </div>
            </div>
            <input ref={designInputRef} className="hidden" type="file" multiple accept=".excalidraw,.json" onChange={(event) => { const files = Array.from(event.target.files || []); if (files.length) setModal({ type: 'import-design', title: 'Import designs', files, projectId: workspace.activeProjectId }); }} />
            <input ref={projectInputRef} className="hidden" type="file" accept=".json,.sketchspace" onChange={(event) => { const files = Array.from(event.target.files || []); if (files.length) void importFiles(files, null, true); }} />
            <label className="mt-2.5 flex h-9 items-center gap-2 rounded-lg bg-[#f3f3f7] px-3 text-[#7f7d88] focus-within:ring-2 focus-within:ring-[#6965db]/25 dark:bg-[#2b2b33]">
              <Search className="size-4 shrink-0" />
              <input className="min-w-0 flex-1 bg-transparent text-sm text-[#282730] outline-none placeholder:text-[#96949e] dark:text-white" placeholder="Search designs" value={search} onChange={(event) => setSearch(event.target.value)} />
              {search && <button aria-label="Clear search" onClick={() => setSearch('')}><X className="size-3.5" /></button>}
            </label>

            <div className="mt-5 flex items-center justify-between px-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#9694a0]">Projects</span>
              <button className="rounded-md p-1 text-[#777580] hover:bg-[#f1f0f5] dark:hover:bg-[#303038]" aria-label="Create project" onClick={() => setModal({ type: 'new-project', title: 'New project', label: 'Project name', value: 'New project' })}><Plus className="size-3.5" /></button>
            </div>
            <div className="mt-1 space-y-0.5">
              <button
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors ${workspace.activeProjectId === null ? 'bg-[#eeeefe] font-medium text-[#504cb8] dark:bg-[#373451] dark:text-[#d4d1ff]' : 'text-[#55535e] hover:bg-[#f5f4f8] dark:text-[#c4c2ca] dark:hover:bg-[#2b2b33]'}`}
                onClick={() => switchProject(null)}
              >
                <span className="grid size-5 place-items-center rounded-md bg-[#eef0f5] text-[#777b89] dark:bg-[#34353e]"><FilePlus2 className="size-3.5" /></span>
                <span className="min-w-0 flex-1 truncate">Free designs</span>
                <span className={`text-[11px] ${workspace.activeProjectId === null ? 'text-[#7773c9]' : 'text-[#aaa8b1]'}`}>{workspace.designs.filter((design) => design.projectId === null).length}</span>
              </button>
              {workspace.projects.map((project) => {
                const selected = project.id === workspace.activeProjectId;
                const count = workspace.designs.filter((design) => design.projectId === project.id).length;
                return (
                  <div key={project.id} className="group relative">
                    <button
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors ${selected ? 'bg-[#eeeefe] font-medium text-[#504cb8] dark:bg-[#373451] dark:text-[#d4d1ff]' : 'text-[#55535e] hover:bg-[#f5f4f8] dark:text-[#c4c2ca] dark:hover:bg-[#2b2b33]'}`}
                      onClick={() => switchProject(project.id)}
                    >
                      <span className="grid size-5 place-items-center rounded-md" style={{ backgroundColor: `${project.color}18`, color: project.color }}><Folder className="size-3.5" fill="currentColor" /></span>
                      <span className="min-w-0 flex-1 truncate">{project.name}</span>
                      <span className={`text-[11px] ${selected ? 'text-[#7773c9]' : 'text-[#aaa8b1]'}`}>{count}</span>
                    </button>
                    <button className="absolute right-7 top-1.5 hidden rounded-md bg-inherit p-1.5 text-[#777580] hover:bg-white group-hover:block dark:hover:bg-[#393942]" aria-label={`More actions for ${project.name}`} onClick={(event) => { event.stopPropagation(); setProjectMenuId(projectMenuId === project.id ? null : project.id); }}><MoreHorizontal className="size-3.5" /></button>
                    {projectMenuId === project.id && (
                      <div className="absolute right-1 top-9 z-50 w-44 rounded-lg border border-[#e0dfe7] bg-white p-1 shadow-xl dark:border-[#3c3b45] dark:bg-[#292931]">
                        <SmallAction icon={<Pencil />} label="Rename" onClick={() => { setModal({ type: 'rename-project', title: 'Rename project', label: 'Project name', value: project.name, id: project.id }); setProjectMenuId(null); }} />
                        <SmallAction icon={<Download />} label="Export project" onClick={() => { exportProject(project); setProjectMenuId(null); }} />
                        <SmallAction icon={<Trash2 />} label="Delete project" danger onClick={() => void removeProject(project)} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-5 flex min-h-0 flex-1 flex-col">
              <div className="flex items-center justify-between px-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#9694a0]">Designs</span>
                <span className="text-[10px] text-[#aaa8b1]">{projectDesigns.length}</span>
              </div>
              <div className="mt-1.5 min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
                {projectDesigns.length ? projectDesigns.map((design) => {
                  const selected = design.id === workspace.activeDesignId;
                  return (
                    <div key={design.id} className={`group relative rounded-lg border transition ${selected ? 'border-[#d8d5ff] bg-[#f6f5ff] dark:border-[#4f4a70] dark:bg-[#302e43]' : 'border-transparent hover:border-[#e6e4eb] hover:bg-[#faf9fc] dark:hover:border-[#373640] dark:hover:bg-[#292931]'}`}>
                      <button className="w-full px-2.5 py-2.5 text-left" onClick={() => switchDesign(design.id)}>
                        <span className="block truncate pr-5 text-sm font-medium">{design.name}</span>
                        <span className="mt-0.5 block text-[11px] text-[#96949f]">Edited {relativeTime(design.updatedAt)}</span>
                      </button>
                      <button className="absolute right-1.5 top-2 hidden rounded-md p-1 text-[#777580] hover:bg-white group-hover:block dark:hover:bg-[#41404a]" aria-label={`Actions for ${design.name}`} onClick={() => setModal({ type: 'rename-design', title: 'Rename design', label: 'Design name', value: design.name, id: design.id })}><Ellipsis className="size-4" /></button>
                      <div className="absolute bottom-1.5 right-1 hidden items-center gap-0.5 group-hover:flex">
                        <button className="rounded p-1 text-[#8a8892] hover:bg-white hover:text-[#4f4cb8] dark:hover:bg-[#41404a]" title="Duplicate" onClick={() => void duplicateDesign(design)}><Copy className="size-3" /></button>
                        <button className="rounded p-1 text-[#8a8892] hover:bg-white hover:text-[#d44242] dark:hover:bg-[#41404a]" title="Delete" onClick={() => void removeDesign(design)}><Trash2 className="size-3" /></button>
                      </div>
                    </div>
                  );
                }) : (
                  <div className="rounded-xl border border-dashed border-[#dedce6] px-4 py-6 text-center dark:border-[#3b3a44]">
                    <FilePlus2 className="mx-auto size-5 text-[#aaa7b4]" />
                    <p className="mt-2 text-xs font-medium">No designs here yet</p>
                    <button className="mt-1 text-xs text-[#5c58c8] hover:underline" onClick={() => setModal({ type: 'new-design', title: 'New design', label: 'Design name', value: 'Untitled design', projectId: workspace.activeProjectId })}>Create the first one</button>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-3 border-t border-[#eceaf0] pt-3 dark:border-[#33323b]">
              <button className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[#66646f] hover:bg-[#f4f3f7] dark:text-[#b9b7c1] dark:hover:bg-[#2c2c34]" onClick={() => void connectFolder()}>
                <FolderOpen className="size-4" />
                <span className="flex-1">{workspace.workspaceFolderConnected ? 'Sync workspace folder' : 'Connect workspace folder'}</span>
                {workspace.workspaceFolderConnected && <span className="size-1.5 rounded-full bg-[#2f9e67]" />}
              </button>
              <p className="px-2.5 pt-1 text-[10px] leading-4 text-[#9b99a4]">Your drawings stay on this device and work without internet.</p>
              <p className="px-2.5 pt-0.5 text-[10px] leading-4 text-[#9b99a4]">Arrow keys pan the board · hold Shift to move faster.</p>
            </div>
          </div>
        </aside>

        {sidebarOpen && <button aria-label="Close sidebar" className="absolute inset-0 z-30 bg-black/15 backdrop-blur-[1px] md:hidden" onClick={() => setSidebarOpen(false)} />}

        <section className="relative min-w-0 flex-1 overflow-hidden bg-[#fbfbfd] dark:bg-[#16161c]">
          {sidebarOpen && (
            <button className="absolute -left-3 top-1/2 z-50 hidden size-6 -translate-y-1/2 items-center justify-center rounded-full border border-[#dedde5] bg-white text-[#777580] shadow-sm hover:text-[#504cb8] md:flex dark:border-[#3b3a44] dark:bg-[#292931]" aria-label="Collapse sidebar" onClick={() => setSidebarOpen(false)}><ChevronLeft className="size-3.5" /></button>
          )}
          {!sidebarOpen && (
            <button className="absolute left-2 top-2 z-50 hidden size-8 items-center justify-center rounded-lg border border-[#dedde5] bg-white text-[#777580] shadow-sm md:flex dark:border-[#3b3a44] dark:bg-[#292931]" aria-label="Open sidebar" onClick={() => setSidebarOpen(true)}><ChevronRight className="size-4" /></button>
          )}
          {activeDesign ? (
            <div className="sketchspace-canvas h-full w-full" key={`${activeDesign.id}-${editorKey}`}>
              <SketchCanvas
                scene={activeDesign.scene}
                onChange={scheduleSceneSave}
                theme={workspace.theme}
                name={activeDesign.name}
              />
            </div>
          ) : (
            <div className="grid h-full place-items-center bg-[#fbfbfd] p-6 dark:bg-[#18181e]">
              <div className="max-w-sm text-center">
                <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-[#efeffe] text-[#625ed0] dark:bg-[#34314c] dark:text-[#cbc8ff]"><Pencil className="size-5" /></div>
                <h1 className="mt-4 text-xl font-semibold tracking-[-0.03em]">A fresh canvas is one click away</h1>
                <p className="mt-2 text-sm leading-6 text-[#777580] dark:text-[#aaa8b2]">Create a design in {activeProjectName}, or import an existing Excalidraw file.</p>
                <div className="mt-5 flex justify-center gap-2">
                  <Button className="bg-[#6965db] text-white hover:bg-[#5c58ca]" onClick={() => setModal({ type: 'new-design', title: 'New design', label: 'Design name', value: 'Untitled design', projectId: workspace.activeProjectId })}><Plus /> New design</Button>
                  <Button variant="outline" onClick={() => designInputRef.current?.click()}><Import /> Import</Button>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {modal && (
        <div className="fixed inset-0 z-[100] grid place-items-center bg-[#17161f]/30 p-4 backdrop-blur-[2px]" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(null); }}>
          <form className="w-full max-w-sm rounded-2xl border border-white/50 bg-white p-5 shadow-[0_24px_80px_rgba(19,17,31,0.24)] dark:border-[#41404a] dark:bg-[#26262e]" onSubmit={(event) => { event.preventDefault(); void submitModal(); }}>
            <div className="flex items-start justify-between">
              <div><h2 className="text-lg font-semibold tracking-[-0.025em]">{modal.title}</h2><p className="mt-1 text-xs text-[#85838e]">Saved privately in your offline workspace.</p></div>
              <button type="button" className="rounded-lg p-1.5 text-[#777580] hover:bg-[#f2f1f5] dark:hover:bg-[#34343d]" aria-label="Close" onClick={() => setModal(null)}><X className="size-4" /></button>
            </div>
            {modal.type === 'import-design' ? (
              <div className="mt-5 rounded-lg border border-[#e2e1e9] bg-[#f8f7fb] px-3 py-2.5 text-xs text-[#66646f] dark:border-[#3d3c46] dark:bg-[#202027] dark:text-[#c3c1ca]">
                {modal.files.length} file{modal.files.length === 1 ? '' : 's'} ready to import
              </div>
            ) : (
              <label className="mt-5 block text-xs font-medium text-[#5f5d68] dark:text-[#c3c1ca]">{modal.label}
                <input className="mt-2 h-10 w-full rounded-lg border border-[#dcdbe3] bg-white px-3 text-sm outline-none transition focus:border-[#7772db] focus:ring-3 focus:ring-[#6965db]/15 dark:border-[#464550] dark:bg-[#1f1f26]" value={modal.value} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setModal({ ...modal, value: event.target.value })} />
              </label>
            )}
            {(modal.type === 'new-design' || modal.type === 'import-design') && (
              <label className="mt-4 block text-xs font-medium text-[#5f5d68] dark:text-[#c3c1ca]">
                Save in
                <select
                  className="mt-2 h-10 w-full rounded-lg border border-[#dcdbe3] bg-white px-3 text-sm outline-none transition focus:border-[#7772db] focus:ring-3 focus:ring-[#6965db]/15 dark:border-[#464550] dark:bg-[#1f1f26]"
                  value={modal.projectId ?? '__free__'}
                  onChange={(event) => setModal({ ...modal, projectId: event.target.value === '__free__' ? null : event.target.value })}
                >
                  <option value="__free__">Free designs (unassociated)</option>
                  {workspace.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                </select>
              </label>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setModal(null)}>Cancel</Button>
              <Button type="submit" className="bg-[#6965db] text-white hover:bg-[#5c58ca]" disabled={modal.type !== 'import-design' && !modal.value.trim()}>{modal.type === 'import-design' ? 'Import' : 'Save'}</Button>
            </div>
          </form>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 z-[120] flex -translate-x-1/2 items-center gap-2 rounded-xl bg-[#272630] px-3.5 py-2.5 text-sm text-white shadow-2xl dark:bg-white dark:text-[#272630]">
          <Check className="size-4 text-[#72d49b] dark:text-[#278355]" /> {toast}
        </div>
      )}
    </main>
  );
}

function MenuAction({ icon, title, note, onClick, disabled }: { icon: React.ReactNode; title: string; note: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button disabled={disabled} className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-[#f3f2f7] disabled:opacity-40 dark:hover:bg-[#34343d]" onClick={onClick}>
      <span className="grid size-8 place-items-center rounded-lg bg-[#efeffa] text-[#5b57c5] dark:bg-[#39364f] dark:text-[#cbc8ff]">{icon}</span>
      <span className="min-w-0"><span className="block text-sm font-medium">{title}</span><span className="block text-[11px] text-[#96949f]">{note}</span></span>
    </button>
  );
}

function SmallAction({ icon, label, onClick, danger }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return <button className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-[#f3f2f6] dark:hover:bg-[#373740] ${danger ? 'text-[#d04444]' : ''}`} onClick={onClick}>{icon}<span>{label}</span></button>;
}
