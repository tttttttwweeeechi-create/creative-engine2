import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, auth, invitesClient } from './lib/appdeployClient';
import {
  AudioLines,
  Captions,
  Sun,
  Moon,
  Palette,
  LockKeyhole,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clapperboard,
  Crop,
  Download,
  Film,
  FolderOpen,
  ImagePlus,
  Layers3,
  Maximize2,
  Music2,
  Pause,
  Play,
  Plus,
  Scissors,
  Settings2,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Split,
  Undo2,
  Redo2,
  Type,
  Upload,
  Volume2,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
  Trash2,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  CheckCircle2,
  Loader2,
  Video,
  Clock3,
  Search,
  Bell,
  UserRound,
  LayoutGrid,
  Cloud,
  ListFilter,
  Image as ImageIcon,
  RefreshCw,
  PlugZap,
  Users,
} from 'lucide-react';
import { ChevronUp } from 'lucide-react';

type ClipTransition = { type: 'crossfade'; duration: number; fromClipId: string; originalTimelineStart: number };
type AutoEditPlan = {
  title: string;
  summary: string;
  filter: string;
  speed: number;
  clips: Array<{ id: string; sourceStart: number; sourceEnd: number; timelineStart: number }>;
  warnings: string[];
  analysedClipCount?: number;
  visualNotes?: Array<{ id: string; note: string }>;
};
function triggerHaptic(pattern: number | number[] = 10) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
}
const TIMELINE_PIXELS_PER_SECOND = 50;
function soundEffectEnvelope(effect: { duration: number; fadeIn?: number; fadeOut?: number }, offset: number) {
  const fadeIn = Math.max(0, effect.fadeIn || 0);
  const fadeOut = Math.max(0, effect.fadeOut || 0);
  const fadeInLevel = fadeIn > 0 ? Math.min(1, Math.max(0, offset / fadeIn)) : 1;
  const fadeOutLevel = fadeOut > 0 ? Math.min(1, Math.max(0, (effect.duration - offset) / fadeOut)) : 1;
  return Math.min(fadeInLevel, fadeOutLevel);
}

function snapTimelineStart(proposedStart: number, duration: number, movingId: string, clips: Clip[], photos: PhotoClip[], playhead: number, scale: number) {
  const targets = [playhead, ...clips.filter(item => item.id !== movingId).flatMap(item => [item.timelineStart || 0, (item.timelineStart || 0) + item.end - item.start]), ...photos.filter(item => item.id !== movingId).flatMap(item => [item.timelineStart, item.timelineStart + item.duration])];
  let bestDelta = 0;
  let bestTarget: number | null = null;
  let bestDistance = Infinity;
  const threshold = Math.max(0.08, 10 / (TIMELINE_PIXELS_PER_SECOND * scale));
  for (const edge of [proposedStart, proposedStart + duration]) for (const target of targets) {
    const delta = target - edge;
    if (Math.abs(delta) <= threshold && Math.abs(delta) < bestDistance) { bestDelta = delta; bestTarget = target; bestDistance = Math.abs(delta); }
  }
  return bestTarget === null ? { start: Math.max(0, proposedStart), guide: null as number | null } : { start: Math.max(0, Math.round((proposedStart + bestDelta) * 100) / 100), guide: bestTarget };
}
type Clip = {
  id: string;
  file: File;
  url: string;
  name: string;
  duration: number;
  start: number;
  end: number;
  timelineStart?: number;
  trackId?: string;
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  opacity?: number;
  volume?: number;
  keyframes?: AnimationKeyframe[];
  transition?: ClipTransition;
};
type PhotoClip = { id: string; file: File; url: string; name: string; timelineStart: number; duration: number; x?: number; y?: number; scale?: number; rotation?: number; opacity?: number; keyframes?: AnimationKeyframe[]; };
type ToolTab = 'media' | 'audio' | 'text' | 'effects' | 'templates';
type SoundEffect = {
  id: string;
  name: string;
  url: string;
  duration: number;
  start: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
};
type AnimationPose = {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
};
type AnimationKeyframe = AnimationPose & { time: number };
type CaptionClip = { id: string; text: string; start: number; end: number };
function parseSrtTimestamp(value: string): number {
  const match = value.trim().replace('.', ',').match(/^(\d{2}):(\d{2}):(\d{2}),(\d{1,3})$/);
  if (!match) return Number.NaN;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4].padEnd(3, '0')) / 1000;
}
async function captureVideoFrame(file: File, seconds: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const canvas = document.createElement('canvas');
    const objectUrl = URL.createObjectURL(file);
    let settled = false;
    const finish = (error?: Error, dataUrl?: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
      if (error) reject(error);
      else resolve(dataUrl || '');
    };
    const timeout = window.setTimeout(() => finish(new Error('A video frame took too long to decode. Try a different clip or a shorter project.')), 12000);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadedmetadata = () => {
      const target = Math.max(0, Math.min(Math.max(0, video.duration - 0.08), seconds));
      try { video.currentTime = target; }
      catch { finish(new Error('This video could not seek to a frame for visual analysis.')); }
    };
    video.onseeked = () => {
      const width = video.videoWidth || 640;
      const height = video.videoHeight || 360;
      const scale = Math.min(1, 640 / width, 360 / height);
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      if (!context) { finish(new Error('The browser could not prepare a video frame for analysis.')); return; }
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(undefined, canvas.toDataURL('image/jpeg', 0.72));
      } catch {
        finish(new Error('The browser could not read a frame from this video.'));
      }
    };
    video.onerror = () => finish(new Error('This video format could not be decoded for visual analysis.'));
    video.src = objectUrl;
    video.load();
  });
}

function parseSrtCaptions(source: string): Array<{ text: string; start: number; end: number }> {
  return source.replace(/^\uFEFF/, '').split(/\r?\n\s*\r?\n/).flatMap(block => {
    const lines = block.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const timingIndex = lines.findIndex(line => line.includes('-->'));
    if (timingIndex < 0) return [];
    const timing = lines[timingIndex].split('-->');
    if (timing.length !== 2) return [];
    const start = parseSrtTimestamp(timing[0]);
    const end = parseSrtTimestamp(timing[1].trim().split(/\s+/)[0]);
    const text = lines.slice(timingIndex + 1).join(' ').replace(/<[^>]*>/g, '').trim();
    return Number.isFinite(start) && Number.isFinite(end) && end > start && text ? [{ text, start, end }] : [];
  });
}
type HistorySnapshot = {
  projectName: string;
  clips: Array<Omit<Clip, 'url'>>;
  selected: number;
  playhead: number;
  title: string;
  titleEnabled: boolean;
  titleSize: number;
  titleColor: string;
  titleFont?: string;
  titleOutline?: number;
  titleShadow?: boolean;
  titleBackground?: boolean;
  animationKeys: AnimationKeyframe[];
  animationPose: AnimationPose;
  music: File | null;
  photoClips: Array<Omit<PhotoClip, 'url'>>;
  captionClips: CaptionClip[];
  titleStart: number;
  titleDuration: number;
  soundEffects: Array<{ id: string; name: string; start: number; volume: number; fadeIn?: number; fadeOut?: number }>;
  musicVolume: number;
  visualFilter: string;
  clipVolume: number;
  speed: number;
  zoom: number;
  timelineScale: number;
};

type SavedProject = {
  projectName: string;
  clips: Array<Omit<Clip, 'url'>>;
  selected: number;
  title: string;
  titleEnabled: boolean;
  titleSize: number;
  titleColor: string;
  titleFont?: string;
  titleOutline?: number;
  titleShadow?: boolean;
  titleBackground?: boolean;
  animationKeys: AnimationKeyframe[];
  animationPose: AnimationPose;
  music: File | null;
  imageOverlay?: File | null;
  photoClips?: Array<Omit<PhotoClip, 'url'>>;
  captionClips?: CaptionClip[];
  titleStart?: number;
  titleDuration?: number;
  soundEffects: Array<{ id: string; name: string; start: number; volume: number; fadeIn?: number; fadeOut?: number }>;
  musicVolume: number;
  visualFilter: string;
  clipVolume: number;
  speed: number;
  zoom: number;
  timelineScale: number;
};

type PortableFile = { name: string; type: string; lastModified: number; dataUrl: string };
type PortableProject = {
  format: 'creative-engine-project';
  version: 1;
  project: Omit<SavedProject, 'clips' | 'music' | 'photoClips' | 'imageOverlay'> & {
    clips: Array<Omit<Clip, 'url' | 'file'> & { file: PortableFile }>;
    music: PortableFile | null;
    photoClips: Array<Omit<PhotoClip, 'url' | 'file'> & { file: PortableFile }>;
  };
};

function fileToPortable(file: File | null): Promise<PortableFile | null> {
  if (!file) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, type: file.type, lastModified: file.lastModified, dataUrl: String(reader.result) });
    reader.onerror = () => reject(new Error('Could not package ' + file.name));
    reader.readAsDataURL(file);
  });
}

async function portableToFile(asset: PortableFile): Promise<File> {
  if (!asset || typeof asset.dataUrl !== 'string' || !asset.dataUrl.startsWith('data:')) throw new Error('Project media data is invalid.');
  const response = await fetch(asset.dataUrl);
  const blob = await response.blob();
  return new File([blob], asset.name || 'project-media', { type: asset.type || blob.type, lastModified: asset.lastModified || Date.now() });
}

function openProjectDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('Local project storage is unavailable'));
      return;
    }
    const request = indexedDB.open('creative-engine-projects', 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('projects'))
        request.result.createObjectStore('projects');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(
        request.error || new Error('Could not open local project storage')
      );
  });
}

async function readSavedProject(): Promise<SavedProject | null> {
  const db = await openProjectDatabase();
  return new Promise((resolve, reject) => {
    const request = db
      .transaction('projects', 'readonly')
      .objectStore('projects')
      .get('active');
    request.onsuccess = () => {
      db.close();
      resolve((request.result as SavedProject) || null);
    };
    request.onerror = () => {
      db.close();
      reject(request.error || new Error('Could not read saved project'));
    };
  });
}

async function writeSavedProject(project: SavedProject): Promise<void> {
  const db = await openProjectDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('projects', 'readwrite');
    transaction.objectStore('projects').put(project, 'active');
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
    transaction.onerror = () => {
      db.close();
      reject(transaction.error || new Error('Could not save project'));
    };
    transaction.onabort = () => {
      db.close();
      reject(transaction.error || new Error('Project save was interrupted'));
    };
  });
}

const REST_POSE: AnimationPose = {
  x: 0,
  y: 0,
  scale: 1,
  rotation: 0,
  opacity: 1,
};

function poseAt(
  keys: AnimationKeyframe[],
  time: number,
  fallback: AnimationPose
): AnimationPose {
  if (!keys.length) return fallback;
  const sorted = [...keys].sort((a, b) => a.time - b.time);
  if (time <= sorted[0].time) return sorted[0];
  if (time >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1];
  const rightIndex = sorted.findIndex(key => key.time >= time);
  const left = sorted[rightIndex - 1];
  const right = sorted[rightIndex];
  const amount = (time - left.time) / Math.max(0.001, right.time - left.time);
  const eased = amount * amount * (3 - 2 * amount);
  return {
    x: left.x + (right.x - left.x) * eased,
    y: left.y + (right.y - left.y) * eased,
    scale: left.scale + (right.scale - left.scale) * eased,
    rotation: left.rotation + (right.rotation - left.rotation) * eased,
    opacity: left.opacity + (right.opacity - left.opacity) * eased,
  };
}

function videoPoseAt(clip: Clip, timelineTime: number): AnimationPose {
  const fallback: AnimationPose = { x: clip.x ?? 0, y: clip.y ?? 0, scale: clip.scale ?? 1, rotation: clip.rotation ?? 0, opacity: clip.opacity ?? 1 };
  return poseAt(clip.keyframes || [], Math.max(0, timelineTime - (clip.timelineStart || 0)), fallback);
}

function clipTransitionOpacity(clip: Clip, timelineTime: number, clips: Clip[]): number {
  let opacity = 1;
  if (clip.transition) {
    const elapsed = timelineTime - (clip.timelineStart || 0);
    if (elapsed >= 0 && elapsed < clip.transition.duration) opacity = Math.min(opacity, Math.max(0, elapsed / clip.transition.duration));
  }
  const outgoing = clips.find(item => item.transition?.fromClipId === clip.id);
  if (outgoing?.transition) {
    const elapsed = timelineTime - (outgoing.timelineStart || 0);
    if (elapsed >= 0 && elapsed < outgoing.transition.duration) opacity = Math.min(opacity, Math.max(0, 1 - elapsed / outgoing.transition.duration));
  }
  return opacity;
}

function photoPoseAt(photo: PhotoClip, timelineTime: number): AnimationPose {
  const fallback: AnimationPose = {
    x: photo.x ?? 0,
    y: photo.y ?? 0,
    scale: photo.scale ?? 1,
    rotation: photo.rotation ?? 0,
    opacity: photo.opacity ?? 1,
  };
  return poseAt(photo.keyframes || [], Math.max(0, timelineTime - photo.timelineStart), fallback);
}

function createEffectAudio(name: string) {
  const sampleRate = 22050;
  const duration = ['Whoosh', 'Riser', 'Bass Hit', 'Swoosh'].includes(name) ? 1.2 : name === 'Sparkle' ? 0.8 : 0.48;
  const samples = new Float32Array(Math.floor(sampleRate * duration));
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    const progress = t / duration;
    const envelope =
      name === 'Whoosh' || name === 'Swoosh'
        ? Math.sin(Math.PI * progress) * 0.72
        : name === 'Riser'
          ? progress * 0.5
          : Math.exp(-t * (name === 'Chime' || name === 'Sparkle' ? 4 : name === 'Bass Hit' ? 5 : 12));
    let sample = 0;
    if (name === 'Click' || name === 'Tap') sample = (Math.random() * 2 - 1) * envelope * (name === 'Tap' ? 0.24 : 0.42);
    else if (name === 'Whoosh' || name === 'Swoosh') sample = (Math.random() * 2 - 1) * envelope;
    else if (name === 'Pop')
      sample = Math.sin(2 * Math.PI * (190 - 110 * progress) * t) * envelope;
    else if (name === 'Chime' || name === 'Sparkle')
      sample = (Math.sin(2 * Math.PI * 880 * t) + 0.45 * Math.sin(2 * Math.PI * 1320 * t) + (name === 'Sparkle' ? 0.25 * Math.sin(2 * Math.PI * 1760 * t) : 0)) * envelope * 0.35;
    else if (name === 'Bass Hit') sample = Math.sin(2 * Math.PI * 58 * t) * envelope * 0.9;
    else if (name === 'Digital Beep') sample = Math.sin(2 * Math.PI * 660 * t) * envelope * 0.45;
    else sample = Math.sin(2 * Math.PI * (130 + 680 * progress) * t) * envelope;
    samples[i] = Math.max(-1, Math.min(1, sample));
  }
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const write = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++)
      view.setUint8(offset + i, value.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++)
    view.setInt16(44 + i * 2, samples[i] * 32767, true);
  return {
    url: URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' })),
    duration,
  };
}

function getFiniteMediaDuration(media: HTMLMediaElement): number {
  const candidates = [media.duration];
  for (const ranges of [media.seekable, media.buffered]) {
    try {
      for (let index = 0; index < ranges.length; index++) candidates.push(ranges.end(index));
    } catch { /* Some browser media ranges can be unavailable during metadata loading. */ }
  }
  return candidates.reduce((maximum, value) => Number.isFinite(value) && value > maximum ? value : maximum, 0);
}

const fmt = (s: number) => {
  if (!Number.isFinite(s)) return '00:00';
  const m = Math.floor(Math.max(0, s) / 60);
  const sec = Math.floor(Math.max(0, s) % 60);
  return String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
};

function detectDeviceMode(): 'phone' | 'desktop' {
  if (typeof window === 'undefined') return 'desktop';
  return window.matchMedia('(max-width: 850px), (pointer: coarse) and (max-width: 1100px)').matches ? 'phone' : 'desktop';
}

export default function App() {
  const [deviceMode, setDeviceMode] = useState<'phone' | 'desktop'>(detectDeviceMode);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 850px), (pointer: coarse) and (max-width: 1100px)');
    const updateDeviceMode = () => setDeviceMode(query.matches ? 'phone' : 'desktop');
    updateDeviceMode();
    query.addEventListener('change', updateDeviceMode);
    return () => query.removeEventListener('change', updateDeviceMode);
  }, []);

  const [themeMode, setThemeMode] = useState<'dark' | 'light'>(() => {
    try { return localStorage.getItem('ce-theme-mode') === 'light' ? 'light' : 'dark'; }
    catch { return 'dark'; }
  });
  useEffect(() => {
    try { localStorage.setItem('ce-theme-mode', themeMode); } catch { /* Storage may be unavailable. */ }
  }, [themeMode]);
  const toggleTheme = () => setThemeMode(current => current === 'dark' ? 'light' : 'dark');



  const [accountUser, setAccountUser] = useState<{ userId: string; email?: string; name?: string; emailVerified?: boolean } | null>(null);
  const [accountLoading, setAccountLoading] = useState(true);
  const [accountError, setAccountError] = useState('');
  const [accountAuthOpen, setAccountAuthOpen] = useState(false);
  const [accountAuthMode, setAccountAuthMode] = useState<'login' | 'register' | 'forgot' | 'reset'>('login');
  const [accountAuthToken, setAccountAuthToken] = useState('');
  const [accountAuthConfirm, setAccountAuthConfirm] = useState('');
  const [accountAuthEmail, setAccountAuthEmail] = useState('');
  const [accountAuthPassword, setAccountAuthPassword] = useState('');
  const [accountAuthName, setAccountAuthName] = useState('');
  const [accountAuthBusy, setAccountAuthBusy] = useState(false);
  const [emailVerificationBusy, setEmailVerificationBusy] = useState(false);
  const [emailVerificationMessage, setEmailVerificationMessage] = useState('');
  const [cloudAssetItems, setCloudAssetItems] = useState<Array<{id:string;name:string;mimeType:string;sizeBytes:number;fileUrl:string;createdAt:string}>>([]);
  const [cloudAssetsLoading, setCloudAssetsLoading] = useState(false);
  const [cloudAssetsBusy, setCloudAssetsBusy] = useState(false);
  const [cloudAssetsError, setCloudAssetsError] = useState('');
  const [cloudProjects, setCloudProjects] = useState<Array<{ id: string; name: string; updatedAt: string; sizeBytes: number }>>([]);
  const [cloudProjectsLoading, setCloudProjectsLoading] = useState(false);
  const [cloudProjectBusy, setCloudProjectBusy] = useState(false);
  const [cloudProjectError, setCloudProjectError] = useState('');
  const [cloudSaveRetryAvailable, setCloudSaveRetryAvailable] = useState(false);
  const [cloudHistoryWarning, setCloudHistoryWarning] = useState(false);
  const [cloudCleanupWarning, setCloudCleanupWarning] = useState(false);
  const [activeCloudProjectId, setActiveCloudProjectId] = useState('');
  const [activeCloudProjectUpdatedAt, setActiveCloudProjectUpdatedAt] = useState('');
  const [cloudProjectConflictId, setCloudProjectConflictId] = useState('');
  const [cloudProjectHistory, setCloudProjectHistory] = useState<Record<string, Array<{ id: string; name: string; createdAt: string; sizeBytes: number; reason: string; available?: boolean }>>>({});
  const [cloudProjectHistoryOpen, setCloudProjectHistoryOpen] = useState('');
  const [cloudProjectHistoryLoading, setCloudProjectHistoryLoading] = useState('');
  const [homeScreen, setHomeScreen] = useState(true);
  const [homeTab, setHomeTab] = useState<
    'edit' | 'projects' | 'ai' | 'plans' | 'team' | 'settings'
  >('edit');
  const [searchOpen, setSearchOpen] = useState(false);
  const [homeSearch, setHomeSearch] = useState('');
  const [teamData, setTeamData] = useState<{
    role: { role: string; scopes: string[]; source: string } | null;
    members: Array<{ userId: string; name: string | null; email: string | null; role: string; scopes: string[] }>;
    projects: Array<{ id: string; name: string; description: string; status: string; createdAt: string; updatedAt: string }>;
  } | null>(null);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamError, setTeamError] = useState('');
  const [teamInviteEmail, setTeamInviteEmail] = useState('');
  const [teamInviteFeedback, setTeamInviteFeedback] = useState('');
  const [teamInviteUrl, setTeamInviteUrl] = useState('');
  const [teamProjectName, setTeamProjectName] = useState('');
  const [teamProjectDescription, setTeamProjectDescription] = useState('');
  const [pendingInviteCode, setPendingInviteCode] = useState('');
  const [completedExports, setCompletedExports] = useState(0);
  const [billingStatus, setBillingStatus] = useState<{ testKeysConfigured: boolean; livePaymentsEnabled: boolean; plans: Array<{ id: string; name: string; amountKobo: number }> } | null>(null);
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingMessage, setBillingMessage] = useState('');
  const [billingAccount, setBillingAccount] = useState<{
    plan: { id: string; status: string; validUntil: string | null };
    credits: { balance: number; held: number; configured: boolean };
    payments: Array<{ reference: string; planId: string; amountKobo: number; currency: string; status: string; createdAt: string }>;
  } | null>(null);
  const [creditLedger, setCreditLedger] = useState<Array<{ id: string; kind: string; status: string; amount: number; description: string; createdAt: string }>>([]);


  useEffect(() => {
    if (homeTab !== 'plans' || !accountUser) return;
    let active = true;
    setBillingBusy(true);
    Promise.all([
      api.get('/api/billing/status'),
      api.get('/api/billing/me'),
      api.get('/api/credits/me'),
    ])
      .then(([status, account, wallet]) => {
        if (!active) return;
        setBillingStatus(status.data);
        setBillingAccount(account.data);
        setCreditLedger(Array.isArray(wallet.data?.entries) ? wallet.data.entries : []);
      })
      .catch(() => {
        if (active) setBillingMessage('Could not load billing and wallet information. Refresh to try again.');
      })
      .finally(() => { if (active) setBillingBusy(false); });
    return () => { active = false; };
  }, [homeTab, accountUser?.userId]);

  useEffect(() => {
    if (!accountUser) return;
    const callbackUrl = new URL(window.location.href);
    const reference = callbackUrl.searchParams.get('reference') || callbackUrl.searchParams.get('trxref');
    if (!reference) return;

    let active = true;
    setHomeTab('plans');
    setBillingBusy(true);
    setBillingMessage('Verifying your Paystack test payment…');

    api.post('/api/billing/verify', { reference })
      .then(async () => {
        const [status, account, wallet] = await Promise.all([
          api.get('/api/billing/status'),
          api.get('/api/billing/me'),
          api.get('/api/credits/me'),
        ]);
        if (!active) return;
        setBillingStatus(status.data);
        setBillingAccount(account.data);
        setCreditLedger(Array.isArray(wallet.data?.entries) ? wallet.data.entries : []);
        setBillingMessage('Payment verified. Your plan access is now active.');
        callbackUrl.searchParams.delete('reference');
        callbackUrl.searchParams.delete('trxref');
        callbackUrl.searchParams.delete('payment');
        window.history.replaceState({}, '', callbackUrl.pathname + callbackUrl.search + callbackUrl.hash);
      })
      .catch(err => {
        if (active) setBillingMessage(err instanceof Error ? err.message : 'Payment verification could not be completed. Refresh this page to retry verification.');
      })
      .finally(() => { if (active) setBillingBusy(false); });

    return () => { active = false; };
  }, [accountUser?.userId]);

  const startPlanCheckout = async (planId: 'basic' | 'creator' | 'studio') => {
    if (!accountUser) {
      setBillingMessage('Sign in before starting checkout.');
      return;
    }
    setBillingBusy(true);
    setBillingMessage('');
    try {
      const response = await api.post('/api/billing/initialize', { planId });
      const data = response.data as { authorizationUrl?: string; mode?: string };
      if (data.mode !== 'test' || !data.authorizationUrl) throw new Error('A valid test checkout link was not returned.');
      window.location.assign(data.authorizationUrl);
    } catch (err) {
      setBillingMessage(err instanceof Error ? err.message : 'Could not start checkout.');
      setBillingBusy(false);
    }
  };

  useEffect(() => {
    const code = invitesClient.getPendingCode();
    if (code) {
      setPendingInviteCode(code);
      setHomeTab('team');
    }
  }, []);

  const refreshTeamWorkspace = async () => {
    if (!accountUser) return;
    setTeamLoading(true);
    setTeamError('');
    try {
      const response = await api.get('/api/team');
      const data = response.data as {
        role?: { role: string; scopes: string[]; source: string } | null;
        members?: Array<{ userId: string; name: string | null; email: string | null; role: string; scopes: string[] }>;
        projects?: Array<{ id: string; name: string; description: string; status: string; createdAt: string; updatedAt: string }>;
      };
      setTeamData({ role: data.role || null, members: data.members || [], projects: data.projects || [] });
    } catch (err) {
      setTeamData(null);
      setTeamError(err instanceof Error ? err.message : 'Your account does not have team workspace access yet.');
    } finally {
      setTeamLoading(false);
    }
  };

  const inviteTeamMember = async () => {
    const email = teamInviteEmail.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      setTeamError('Enter a valid email address for the teammate.');
      return;
    }
    setTeamBusy(true);
    setTeamError('');
    setTeamInviteFeedback('');
    setTeamInviteUrl('');
    try {
      const response = await api.post('/api/team/invites', { email });
      const data = response.data as { emailed?: boolean; joinUrl?: string | null };
      setTeamInviteEmail('');
      setTeamInviteFeedback(data.emailed ? 'Invitation email sent. The teammate can sign in and accept it from the invite link.' : 'Automatic email delivery is unavailable. Share this secure invitation link with your teammate.');
      setTeamInviteUrl(data.joinUrl || '');
    } catch (err) {
      setTeamError(err instanceof Error ? err.message : 'Could not invite this teammate.');
    } finally {
      setTeamBusy(false);
    }
  };

  const createTeamProject = async () => {
    const name = teamProjectName.trim();
    if (!name) {
      setTeamError('Give the shared project a name first.');
      return;
    }
    setTeamBusy(true);
    setTeamError('');
    try {
      await api.post('/api/team/projects', { name, description: teamProjectDescription.trim() });
      setTeamProjectName('');
      setTeamProjectDescription('');
      await refreshTeamWorkspace();
    } catch (err) {
      setTeamError(err instanceof Error ? err.message : 'Could not create the shared project.');
    } finally {
      setTeamBusy(false);
    }
  };

  const updateTeamProjectStatus = async (id: string, status: string, expectedUpdatedAt: string) => {
    setTeamBusy(true);
    setTeamError('');
    try {
      await api.put('/api/team/projects/' + encodeURIComponent(id), { status, expectedUpdatedAt });
      await refreshTeamWorkspace();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update the shared project.';
      if (/409|another teammate updated|project changed/i.test(message)) {
        await refreshTeamWorkspace();
        setTeamError('Another teammate changed this project first. The latest status has been loaded; review it before trying again.');
      } else {
        setTeamError(message);
      }
    } finally {
      setTeamBusy(false);
    }
  };

  const joinTeamInvite = async () => {
    if (!pendingInviteCode || !accountUser) return;
    setTeamBusy(true);
    setTeamError('');
    try {
      await api.post('/api/team/join', { code: pendingInviteCode });
      invitesClient.clearPendingCode();
      setPendingInviteCode('');
      setTeamInviteFeedback('You joined the Creative Engine team workspace.');
      await refreshTeamWorkspace();
    } catch (err) {
      setTeamError(err instanceof Error ? err.message : 'This invitation could not be accepted.');
    } finally {
      setTeamBusy(false);
    }
  };

  useEffect(() => {
    if (homeScreen && homeTab === 'team' && accountUser) void refreshTeamWorkspace();
  }, [accountUser?.userId, homeScreen, homeTab]);

  useEffect(() => {
    let active = true;
    if (!accountUser) {
      let guestCount = 0;
      try {
        guestCount = Math.max(0, Number(localStorage.getItem('ce-export-count:guest') || localStorage.getItem('ce-export-count') || 0));
      } catch { /* Local storage may be unavailable. */ }
      setCompletedExports(guestCount);
      return () => { active = false; };
    }
    const accountCountKey = 'ce-export-count:' + accountUser.userId;
    const pendingKey = 'ce-export-pending:' + accountUser.userId;
    let localCount = 0;
    try { localCount = Math.max(0, Number(localStorage.getItem(accountCountKey) || 0)); }
    catch { /* Local storage may be unavailable. */ }
    const reconcileUsage = async () => {
      try {
        let pendingId = '';
        try { pendingId = localStorage.getItem(pendingKey) || ''; } catch { /* Storage may be unavailable. */ }
        if (pendingId) {
          try {
            await api.post('/api/exports/complete', { exportId: pendingId });
            try { localStorage.removeItem(pendingKey); } catch { /* The server receipt makes a later retry harmless. */ }
          } catch { /* Keep the receipt ID and retry on the next visit. */ }
        }
        const response = await api.post('/api/exports/sync', { count: localCount });
        const count = Math.max(0, Number((response.data as { count?: number }).count || 0));
        if (active) {
          setCompletedExports(count);
          try { localStorage.setItem(accountCountKey, String(count)); } catch { /* Local storage may be unavailable. */ }
        }
      } catch { /* Keep the last known export count if the account service is unavailable. */ }
    };
    void reconcileUsage();
    return () => { active = false; };
  }, [accountUser?.userId]);

  useEffect(() => {
    let active = true;
    auth.getUser()
      .then(user => { if (active) setAccountUser(user ? { userId: user.userId, email: user.email, name: user.name, emailVerified: user.emailVerified } : null); })
      .catch(err => { if (active) setAccountError(err instanceof Error ? err.message : 'Account session could not be restored.'); })
      .finally(() => { if (active) setAccountLoading(false); });
    return () => { active = false; };
  }, []);

  const startAccountSignIn = async () => {
    setAccountError('');
    setAccountAuthMode('login');
    setAccountAuthOpen(true);
  };

  useEffect(() => {
    const url = new URL(window.location.href);
    const resetToken = url.searchParams.get('reset');
    const verifyToken = url.searchParams.get('verify');
    const authError = url.searchParams.get('authError');
    if (resetToken) {
      setAccountAuthToken(resetToken);
      setAccountAuthMode('reset');
      setAccountAuthOpen(true);
      setAccountError('');
    }
    if (verifyToken) {
      setAccountAuthMode('login');
      setAccountAuthOpen(true);
      api.post('/api/auth/email-verification/confirm', { token: verifyToken })
        .then(() => { setAccountError('Email verified successfully. You can now sign in.'); setAccountUser(current => current ? { ...current, emailVerified:true } : current); })
        .catch(error => setAccountError(error instanceof Error ? error.message : 'Email verification failed.'));
    }
    if (authError) {
      setAccountAuthMode('login');
      setAccountAuthOpen(true);
      setAccountError(authError === 'google_not_configured' ? 'Google sign-in has not been configured by the server administrator yet.' : 'Google sign-in could not be completed. Please try again.');
    }
    if (resetToken || verifyToken || authError) {
      url.searchParams.delete('reset');
      url.searchParams.delete('verify');
      url.searchParams.delete('authError');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
  }, []);

  const submitAccountAuth = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (accountAuthBusy) return;
    setAccountAuthBusy(true);
    setAccountError('');
    try {
      if (accountAuthMode === 'forgot') {
        const response = await api.post<{message:string}>('/api/auth/password-reset/request', { email: accountAuthEmail.trim() });
        setAccountError(response.data.message || 'If an account exists, a reset link will be sent.');
        return;
      }
      if (accountAuthMode === 'reset') {
        if (accountAuthPassword !== accountAuthConfirm) {
          setAccountError('The two passwords do not match.');
          return;
        }
        const response = await api.post<{message:string}>('/api/auth/password-reset/confirm', { token: accountAuthToken, password: accountAuthPassword });
        setAccountAuthPassword('');
        setAccountAuthConfirm('');
        setAccountAuthToken('');
        setAccountAuthMode('login');
        setAccountError(response.data.message || 'Password updated. Sign in with your new password.');
        return;
      }
      const endpoint = accountAuthMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const response = await api.post<{ user: { id: string; email: string; displayName: string; emailVerified?: boolean }; emailVerificationSent?: boolean }>(endpoint, {
        email: accountAuthEmail.trim(), password: accountAuthPassword,
        ...(accountAuthMode === 'register' ? { displayName: accountAuthName.trim() } : {}),
      });
      const user = response.data.user;
      setAccountUser({ userId: user.id, email: user.email, name: user.displayName, emailVerified: Boolean(user.emailVerified) });
      setAccountAuthOpen(false);
      setAccountAuthPassword('');
      setAccountError('');
      if (accountAuthMode === 'register') {
        notify(response.data.emailVerificationSent ? 'Account created. Check your email to verify your address.' : 'Account created. Email verification is available when email delivery is configured.');
      }
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Account access failed. Please try again.');
    } finally {
      setAccountAuthBusy(false);
    }
  };

  const resendEmailVerification = async () => {
    if (emailVerificationBusy) return;
    setEmailVerificationBusy(true);
    setEmailVerificationMessage('');
    try {
      const response = await api.post<{message:string}>('/api/auth/email-verification/request');
      setEmailVerificationMessage(response.data.message || 'Verification email sent.');
      if (response.data.message?.includes('already verified')) setAccountUser(current => current ? { ...current, emailVerified:true } : current);
    } catch (error) {
      setEmailVerificationMessage(error instanceof Error ? error.message : 'Could not send the verification email.');
    } finally {
      setEmailVerificationBusy(false);
    }
  };

  const renderAccountAuthDialog = () => accountAuthOpen ? (
    <div className="restore-project-backdrop" role="dialog" aria-modal="true" aria-labelledby="account-auth-title">
      <section className="restore-project-card">
        <span className="restore-project-icon"><LockKeyhole size={25} /></span>
        <h2 id="account-auth-title">{accountAuthMode === 'register' ? 'Create your Creative Engine account' : accountAuthMode === 'forgot' ? 'Reset your password' : accountAuthMode === 'reset' ? 'Choose a new password' : 'Sign in to Creative Engine'}</h2>
        <p>{accountAuthMode === 'forgot' ? 'Enter your account email. If it exists and email delivery is configured, we will send a reset link.' : accountAuthMode === 'reset' ? 'Choose a new password for your Creative Engine account.' : 'Your account and saved projects will be hosted by Creative Engine’s independent backend.'}</p>
        <form onSubmit={submitAccountAuth} className="account-auth-form">
          {accountAuthMode === 'register' && <label>Your name<input value={accountAuthName} onChange={event => setAccountAuthName(event.target.value)} autoComplete="name" maxLength={80} placeholder="Display name" /></label>}
          {accountAuthMode !== 'reset' && <label>Email address<input type="email" value={accountAuthEmail} onChange={event => setAccountAuthEmail(event.target.value)} autoComplete="email" required placeholder="you@example.com" /></label>}
          {accountAuthMode !== 'forgot' && <label>{accountAuthMode === 'reset' ? 'New password' : 'Password'}<input type="password" value={accountAuthPassword} onChange={event => setAccountAuthPassword(event.target.value)} autoComplete={accountAuthMode === 'register' || accountAuthMode === 'reset' ? 'new-password' : 'current-password'} minLength={accountAuthMode === 'register' || accountAuthMode === 'reset' ? 10 : 1} required placeholder={accountAuthMode === 'register' || accountAuthMode === 'reset' ? 'At least 10 characters' : 'Your password'} /></label>}
          {accountAuthMode === 'reset' && <label>Confirm new password<input type="password" value={accountAuthConfirm} onChange={event => setAccountAuthConfirm(event.target.value)} autoComplete="new-password" minLength={10} required placeholder="Enter the new password again" /></label>}
          {accountError && <div className="ai-lab-error" role="alert">{accountError}</div>}
          <div className="restore-project-actions">
            <button type="button" onClick={() => { setAccountAuthOpen(false); setAccountError(''); setAccountAuthMode('login'); }}>Cancel</button>
            <button type="submit" disabled={accountAuthBusy}>{accountAuthBusy ? 'Please wait…' : accountAuthMode === 'register' ? 'Create account' : accountAuthMode === 'forgot' ? 'Send reset link' : accountAuthMode === 'reset' ? 'Update password' : 'Sign in'}</button>
          </div>
        </form>
        {accountAuthMode === 'login' && <button className="provider-learn-button" type="button" onClick={() => { setAccountAuthMode('forgot'); setAccountError(''); }}>Forgot password?</button>}
        {(accountAuthMode === 'login' || accountAuthMode === 'register') && <button className="provider-learn-button" type="button" onClick={() => window.location.assign('/api/auth/google')}>Continue with Google</button>}
        {accountAuthMode === 'login' || accountAuthMode === 'register' ? <button className="provider-learn-button" type="button" onClick={() => { setAccountAuthMode(mode => mode === 'login' ? 'register' : 'login'); setAccountError(''); }}>{accountAuthMode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}</button> : <button className="provider-learn-button" type="button" onClick={() => { setAccountAuthMode('login'); setAccountError(''); }}>Back to sign in</button>}
      </section>
    </div>
  ) : null;

  const signOutAccount = async () => {
    try {
      await auth.signOut();
      setAccountUser(null);
      setCloudProjects([]);
      setActiveCloudProjectId('');
      setActiveCloudProjectUpdatedAt('');
      setCloudProjectConflictId('');
      setCloudSaveRetryAvailable(false);
      setCloudHistoryWarning(false);
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Could not sign out.');
    }
  };

  const refreshCloudProjects = async () => {
    if (!accountUser) return;
    setCloudProjectsLoading(true);
    setCloudProjectError('');
    try {      const response = await api.get('/api/projects');
      const data = response.data as { items?: Array<{ id: string; name: string; updatedAt: string; sizeBytes: number }> };
      setCloudProjects(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setCloudProjectError(err instanceof Error ? err.message : 'Could not load cloud projects.');
    } finally {
      setCloudProjectsLoading(false);
    }
  };

  const refreshCloudAssets = async () => {
    if (!accountUser) return;
    setCloudAssetsLoading(true);
    setCloudAssetsError('');
    try {
      const response = await api.get('/api/assets');
      const data = response.data as { items?: Array<{id:string;name:string;mimeType:string;sizeBytes:number;createdAt:string}> };
      setCloudAssetItems((data.items || []).map(item => ({...item,fileUrl:'/api/assets/'+item.id+'/file'})));
    } catch (err) {
      setCloudAssetsError(err instanceof Error ? err.message : 'Could not load your cloud media.');
    } finally {
      setCloudAssetsLoading(false);
    }
  };

  const uploadCloudAssets = async (files: FileList | File[] | null) => {
    if (!files?.length) return;
    if (!accountUser) { setAccountAuthMode('login'); setAccountAuthOpen(true); return; }
    setCloudAssetsBusy(true);
    setCloudAssetsError('');
    try {
      for (const file of Array.from(files)) {
        if (file.size > 8 * 1024 * 1024) throw new Error(file.name + ' is larger than the 8 MB cloud-library limit.');
        const dataUrl = await new Promise<string>((resolve,reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Could not read '+file.name+'.'));
          reader.readAsDataURL(file);
        });
        const dataBase64 = dataUrl.split(',')[1] || '';
        await api.post('/api/assets',{name:file.name,mimeType:file.type,dataBase64});
      }
      await refreshCloudAssets();
      notify('Media saved to your private cloud library.');
    } catch (err) {
      setCloudAssetsError(err instanceof Error ? err.message : 'Cloud media upload failed.');
    } finally {
      setCloudAssetsBusy(false);
      if (cloudAssetInputRef.current) cloudAssetInputRef.current.value = '';
    }
  };

  const [tab, setTab] = useState<ToolTab>('media');

  const addCloudAssetToProject = async (asset: {id:string;name:string;mimeType:string;fileUrl:string}) => {
    try {
      const response = await fetch(asset.fileUrl,{credentials:'include'});
      if (!response.ok) throw new Error('Could not download this private media asset.');
      const file = new File([await response.blob()],asset.name,{type:asset.mimeType,lastModified:Date.now()});
      if (asset.mimeType.startsWith('video/')) { setHomeScreen(false); addFiles([file]); }
      else if (asset.mimeType.startsWith('image/')) { setHomeScreen(false); addPhotoOverlay([file]); }
      else if (asset.mimeType.startsWith('audio/')) { setHomeScreen(false); addMusic(file); setTab('audio'); }
      else throw new Error('This media type cannot be added to the editor.');
      notify(asset.name+' added to the project.');
    } catch (err) {
      setCloudAssetsError(err instanceof Error ? err.message : 'Could not add this asset.');
    }
  };

  const deleteCloudAsset = async (id:string) => {
    try {
      await api.delete('/api/assets/'+encodeURIComponent(id));
      setCloudAssetItems(items=>items.filter(item=>item.id!==id));
      notify('Cloud media deleted.');
    } catch (err) {
      setCloudAssetsError(err instanceof Error ? err.message : 'Could not delete this media.');
    }
  };

  useEffect(() => {
    if (!accountUser || homeScreen || tab !== 'media') return;
    void refreshCloudAssets();
  }, [accountUser?.userId, homeScreen, tab]);

  useEffect(() => {
    if (!accountUser || !homeScreen || homeTab !== 'projects') return;
    void refreshCloudProjects();
  }, [accountUser?.userId, homeScreen, homeTab]);

  useEffect(() => {
    if (!accountUser || !homeScreen || homeTab !== 'projects') return;
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshCloudProjects();
    };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [accountUser?.userId, homeScreen, homeTab]);

  const [clips, setClips] = useState<Clip[]>([]);
  const [photoClips, setPhotoClips] = useState<PhotoClip[]>([]);
  const [captionClips, setCaptionClips] = useState<CaptionClip[]>([]);
  const [selectedCaptionId, setSelectedCaptionId] = useState('');
  const [selectedPhotoId, setSelectedPhotoId] = useState('');
  const [titleStart, setTitleStart] = useState(0);
  const [titleDuration, setTitleDuration] = useState(10);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState<'recent' | 'videos' | 'photos'>('recent');
  const [exportSettingsOpen, setExportSettingsOpen] = useState(false);
  const [exportResolution, setExportResolution] = useState('720p');
  const [exportFps, setExportFps] = useState(30);
  const [exportBitrate, setExportBitrate] = useState(8);
  const [exportFormat, setExportFormat] = useState<'auto' | 'mp4' | 'webm'>('auto');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBrief, setAiBrief] = useState('');
  const [aiOpen, setAiOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiLabMode, setAiLabMode] = useState<'image' | 'plan' | 'storyboard' | 'captions' | 'scene' | 'video' | 'voice' | 'audio' | 'autoedit'>('image');
  const [aiLabPrompt, setAiLabPrompt] = useState('');
  const [aiLabBusy, setAiLabBusy] = useState(false);
  const [captionBusy, setCaptionBusy] = useState(false);
  const [aiLabError, setAiLabError] = useState('');
  const [aiLabResult, setAiLabResult] = useState<{ kind: 'image'; imageUrl: string; mimeType: string; jobId: string } | { kind: 'text'; title: string; answer: string; jobId: string } | null>(null);
  const [autoEditPlan, setAutoEditPlan] = useState<AutoEditPlan | null>(null);
  const [providerStatus, setProviderStatus] = useState<{ runway: boolean; elevenlabs: boolean } | null>(null);
  const [providerStatusLoading, setProviderStatusLoading] = useState(false);
  const [providerStatusError, setProviderStatusError] = useState('');
  const [providerHealth, setProviderHealth] = useState<{ runway: { status: string; message: string }; elevenlabs: { status: string; message: string } } | null>(null);
  const [providerHealthBusy, setProviderHealthBusy] = useState(false);
  const [providerHealthError, setProviderHealthError] = useState('');
  const [providerGroups, setProviderGroups] = useState<Array<{ category: string; providers: Array<{ id: string; name: string; role: string; configured: boolean; adapterReady: boolean }> }>>([]);
  const providerKeyStatusLabel = (configured: boolean | undefined) => {
    if (providerStatusLoading) return 'Checking…';
    if (providerStatusError) {
      const message = providerStatusError.toLowerCase();
      return message.includes('401') || message.includes('unauthorized') ? 'Sign in to check' : 'Status unavailable';
    }
    if (configured === true) return 'Key saved · not checked';
    if (configured === false) return 'Key missing';
    return 'Status unavailable';
  };
  const [recentAiJobs, setRecentAiJobs] = useState<Array<{ id: string; kind: string; status: string; createdAt: string; provider?: string; requestedProvider?: string; fallbackUsed?: boolean; assetSaved?: boolean }>>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobsError, setJobsError] = useState('');
  const [learnerProvider, setLearnerProvider] = useState('Runway');
  const [learnerUrl, setLearnerUrl] = useState('https://docs.dev.runwayml.com/api/');
  const [learnerBusy, setLearnerBusy] = useState(false);
  const [learnerError, setLearnerError] = useState('');
  const [learnerResult, setLearnerResult] = useState('');
  const [providerVoices, setProviderVoices] = useState<Array<{ voice_id: string; name: string }>>([]);
  const [providerVoiceId, setProviderVoiceId] = useState('');
  const [providerVoiceLoading, setProviderVoiceLoading] = useState(false);
  const [providerMediaBusy, setProviderMediaBusy] = useState(false);
  const [providerMediaError, setProviderMediaError] = useState('');
  const [providerTaskId, setProviderTaskId] = useState('');
  const [providerTaskStatus, setProviderTaskStatus] = useState('');
  const [providerMediaUrl, setProviderMediaUrl] = useState('');
  const [providerMediaName, setProviderMediaName] = useState('');
  const [providerMediaType, setProviderMediaType] = useState<'video' | 'audio' | null>(null);
  const [providerDuration, setProviderDuration] = useState(5);
  const [runwayVideoMode, setRunwayVideoMode] = useState<'text' | 'image'>('text');
  const [runwayImageFile, setRunwayImageFile] = useState<File | null>(null);
  const [providerAudioMode, setProviderAudioMode] = useState<'sfx' | 'music'>('sfx');
  const [musicDurationSeconds, setMusicDurationSeconds] = useState(30);
  const [musicInstrumental, setMusicInstrumental] = useState(true);
  const testProviderConnections = async () => {
    if (providerHealthBusy) return;
    setProviderHealthBusy(true);
    setProviderHealthError('');
    try {
      const response = await api.get('/api/providers/health');
      const data = response.data as { ok?: boolean; providers?: { runway: { status: string; message: string }; elevenlabs: { status: string; message: string } } };
      if (!data.ok || !data.providers) throw new Error('The provider check did not return a result.');
      setProviderHealth(data.providers);
    } catch (err) {
      setProviderHealthError(err instanceof Error ? err.message : 'Could not check provider connections.');
    } finally {
      setProviderHealthBusy(false);
    }
  };

  useEffect(() => {
    if (!homeScreen || homeTab !== 'settings') return;
    let active = true;
    setProviderStatusLoading(true);
    setProviderStatusError('');
    api.get('/api/providers/status')
      .then(response => {
        if (!active) return;
        const data = response.data as { ok?: boolean; providers?: { runway?: boolean; elevenlabs?: boolean }; groups?: Array<{ category: string; providers: Array<{ id: string; name: string; role: string; configured: boolean; adapterReady: boolean; adapterImplemented?: boolean }> }> };
        if (!data.ok || !data.providers) throw new Error('Provider status could not be loaded.');
        setProviderStatus({ runway: Boolean(data.providers.runway), elevenlabs: Boolean(data.providers.elevenlabs) });
        setProviderGroups(data.groups || []);
      })
      .catch(err => {
        if (active) setProviderStatusError(err instanceof Error ? err.message : 'Could not load provider status.');
      })
      .finally(() => {
        if (active) setProviderStatusLoading(false);
      });
    return () => { active = false; };
  }, [homeScreen, homeTab]);

  useEffect(() => {
    if (!homeScreen || homeTab !== 'settings') return;
    let active = true;
    setJobsLoading(true);
    setJobsError('');
    api.get('/api/jobs')
      .then(response => {
        if (!active) return;
        const data = response.data as { items?: Array<{ id: string; kind: string; status: string; createdAt: string; provider?: string; requestedProvider?: string; fallbackUsed?: boolean; assetSaved?: boolean }> };
        setRecentAiJobs(Array.isArray(data.items) ? data.items : []);
      })
      .catch(err => {
        if (active) setJobsError(err instanceof Error ? err.message : 'Could not load AI job history.');
      })
      .finally(() => { if (active) setJobsLoading(false); });
    return () => { active = false; };
  }, [homeScreen, homeTab]);

  const refreshAiJobs = async () => {
    setJobsLoading(true);
    setJobsError('');
    try {
      const response = await api.get('/api/jobs');
      const data = response.data as { items?: Array<{ id: string; kind: string; status: string; createdAt: string; provider?: string; requestedProvider?: string; fallbackUsed?: boolean; assetSaved?: boolean }> };
      setRecentAiJobs(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setJobsError(err instanceof Error ? err.message : 'Could not load AI job history.');
    } finally {
      setJobsLoading(false);
    }
  };

  const [aiMessages, setAiMessages] = useState<Array<{ role: 'assistant' | 'user'; text: string }>>([
    { role: 'assistant', text: 'I can help plan edits. Local timeline tools work without an AI provider; AI-generated suggestions need a configured provider.' },
  ]);
  const [selected, setSelected] = useState(0);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);

  const [title, setTitle] = useState('Your title goes here');
  const [titleEnabled, setTitleEnabled] = useState(false);
  const [titleSize, setTitleSize] = useState(46);
  const [titleColor, setTitleColor] = useState('#ffffff');
  const [titleFont, setTitleFont] = useState('Arial');
  const [titleOutline, setTitleOutline] = useState(5);
  const [titleShadow, setTitleShadow] = useState(true);
  const [titleBackground, setTitleBackground] = useState(false);
  const [animationKeys, setAnimationKeys] = useState<AnimationKeyframe[]>([]);
  const [animationPose, setAnimationPose] = useState<AnimationPose>(REST_POSE);
  const previewPose = poseAt(animationKeys, playhead, animationPose);
  const [music, setMusic] = useState<File | null>(null);
  const [musicUrl, setMusicUrl] = useState('');
  const [musicVolume, setMusicVolume] = useState(0.55);
  const [soundEffects, setSoundEffects] = useState<SoundEffect[]>([]);
  const soundRefs = useRef<Map<string, HTMLAudioElement>>(new Map());
  const [visualFilter, setVisualFilter] = useState('none');
  const [clipVolume, setClipVolume] = useState(1);
  const [speed, setSpeed] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportMessage, setExportMessage] = useState('');
  const [projectName, setProjectName] = useState('Untitled project');
  const projectFileInputRef = useRef<HTMLInputElement>(null);
  const historyRef = useRef<{ past: HistorySnapshot[]; future: HistorySnapshot[] }>({ past: [], future: [] });
  const previousHistorySnapshot = useRef<HistorySnapshot | null>(null);
  const historyTimer = useRef<number | null>(null);
  const restoringHistory = useRef(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [timelineScale, setTimelineScale] = useState(1);
  const [snapGuide, setSnapGuide] = useState<number | null>(null);
  const [toast, setToast] = useState('');
  const [overlay, setOverlay] = useState<'settings' | 'help' | null>(null);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [workspaceCompact, setWorkspaceCompact] = useState(false);

  const bringWorkspaceIntoView = (target: 'preview' | 'media' | 'timeline' | 'tools') => {
    const selectors = { preview: '.preview-area', media: '.asset-panel', timeline: '.timeline-panel', tools: '.inspector' };
    document.querySelector(selectors[target])?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setWorkspaceMenuOpen(false);
  };
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayVideoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const audioRef = useRef<HTMLAudioElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cloudAssetInputRef = useRef<HTMLInputElement>(null);
  const photoFileRef = useRef<HTMLInputElement>(null);
  const photoSourceRefs = useRef<Map<string, HTMLImageElement>>(new Map());
  const photoTimelineDragRef = useRef<{ id: string; pointerId: number; originX: number; originStart: number; moved: boolean } | null>(null);
  const captionTimelineDragRef = useRef<{ id: string; pointerId: number; originX: number; originStart: number; moved: boolean } | null>(null);
  const audioFileRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const clipsRef = useRef<Clip[]>([]);
  const exportStopRef = useRef(false);
  const exportInFlightRef = useRef(false);
  const exportCancelWaitRef = useRef<(() => void) | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioGraphRef = useRef(
    new WeakMap<
      HTMLMediaElement,
      { source: MediaElementAudioSourceNode; gain: GainNode }
    >()
  );
  const [projectLoaded, setProjectLoaded] = useState(false);
  const [saveState, setSaveState] = useState('Loading project…');
  const [pendingSavedProject, setPendingSavedProject] = useState<SavedProject | null>(null);
  const timelineDragRef = useRef<{ id: string; pointerId: number; originX: number; originStart: number; originEnd: number; originTimelineStart: number; mode: 'move' | 'trim-start' | 'trim-end'; moved: boolean } | null>(null);
  const soundEffectDragRef = useRef<{ id: string; pointerId: number; originX: number; originStart: number; moved: boolean } | null>(null);
  const videoTrackIds = ['video-1', 'video-2', 'video-3'];
  const mp4Mime = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1.4D401E,mp4a.40.2', 'video/mp4'].find(type => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type));
  const webmMime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(type => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type));

  useEffect(() => {
    clipsRef.current = clips;
  }, [clips]);

  const exportProjectPackage = async () => {
    try {
      setSaveState('Preparing project package…');
      const snapshot: SavedProject = {
        projectName, clips: clips.map(({ url, ...clip }) => clip), selected, title, titleEnabled, titleSize, titleColor, titleFont, titleOutline, titleShadow, titleBackground,
        animationKeys, animationPose, music, photoClips: photoClips.map(({ url, ...photo }) => photo), captionClips, titleStart, titleDuration,
        soundEffects: soundEffects.map(({ id, name, start, volume, fadeIn, fadeOut }) => ({ id, name, start, volume, fadeIn, fadeOut })), musicVolume, visualFilter, clipVolume, speed, zoom, timelineScale,
      };
      const portable: PortableProject = {
        format: 'creative-engine-project', version: 1,
        project: {
          ...snapshot,
          clips: await Promise.all(snapshot.clips.map(async clip => ({ ...clip, file: (await fileToPortable(clip.file))! }))),
          music: await fileToPortable(snapshot.music),
          photoClips: await Promise.all((snapshot.photoClips || []).map(async photo => ({ ...photo, file: (await fileToPortable(photo.file))! }))),
        },
      };
      const blob = new Blob([JSON.stringify(portable)], { type: 'application/vnd.creative-engine.project+json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = (projectName.trim() || 'creative-engine-project').replace(/[^a-z0-9-_ ]/gi, '') + '.ceproject';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 15000);
      setSaveState('Project package exported');
      notify('Editable project package downloaded.');
    } catch (error) {
      setSaveState('Project export failed');
      notify(error instanceof Error ? error.message : 'Could not export project package.');
    }
  };

  const saveCloudProject = async () => {
    if (!accountUser) { await startAccountSignIn(); return; }
    if (cloudProjectBusy) return;
    setCloudProjectBusy(true);
    setCloudProjectError('');
    try {
      const snapshot: SavedProject = {
        projectName, clips: clips.map(({ url, ...clip }) => clip), selected, title, titleEnabled, titleSize, titleColor, titleFont, titleOutline, titleShadow, titleBackground,
        animationKeys, animationPose, music, photoClips: photoClips.map(({ url, ...photo }) => photo), captionClips, titleStart, titleDuration,
        soundEffects: soundEffects.map(({ id, name, start, volume, fadeIn, fadeOut }) => ({ id, name, start, volume, fadeIn, fadeOut })), musicVolume, visualFilter, clipVolume, speed, zoom, timelineScale,
      };
      const portable: PortableProject = {
        format: 'creative-engine-project', version: 1,
        project: {
          ...snapshot,
          clips: await Promise.all(snapshot.clips.map(async clip => ({ ...clip, file: (await fileToPortable(clip.file))! }))),
          music: await fileToPortable(snapshot.music),
          photoClips: await Promise.all((snapshot.photoClips || []).map(async photo => ({ ...photo, file: (await fileToPortable(photo.file))! }))),
        },
      };
      const projectData = JSON.stringify(portable);
      if (projectData.length > 4500000) throw new Error('This project is too large for the current cloud-save limit (4.5 MB). Export a portable project package to keep the full media.');
      if (activeCloudProjectId && !activeCloudProjectUpdatedAt) throw new Error('Reopen this cloud project before updating it, so the latest saved version can be checked.');
      const response = await api.post('/api/projects', {
        name: projectName,
        projectId: activeCloudProjectId || undefined,
        expectedUpdatedAt: activeCloudProjectId ? activeCloudProjectUpdatedAt : undefined,
        projectData,
      });
      const data = response.data as { ok?: boolean; id?: string; name?: string; updatedAt?: string; sizeBytes?: number; historySaved?: boolean; cleanupPending?: boolean };
      if (!data.ok || !data.id || !data.updatedAt) throw new Error('Cloud save did not return the latest project version.');
      setCloudSaveRetryAvailable(false);
      setCloudHistoryWarning(data.historySaved === false);
      setCloudCleanupWarning(data.cleanupPending === true);
      setActiveCloudProjectId(data.id);
      setActiveCloudProjectUpdatedAt(data.updatedAt);
      setCloudProjectConflictId('');
      setSaveState('Saved to your account');
      notify(data.historySaved === false
        ? 'Project saved, but its recovery snapshot could not be created. Save again when the connection is stable.'
        : data.cleanupPending
          ? 'Project saved. Cleanup of an older cloud revision is still pending.'
          : 'Project saved securely to your Creative Engine account.');
      await refreshCloudProjects();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Cloud project save failed.';
      const conflict = /409|newer save|reopen the latest/i.test(message);
      setCloudProjectError(message);
      setCloudSaveRetryAvailable(Boolean(activeCloudProjectId) && !conflict &&
        !/automatic file recovery failed|recovery also failed/i.test(message) &&
        /temporarily unavailable|network|fetch|timeout|could not be saved|previous project file was restored/i.test(message));
      if (conflict) setCloudProjectConflictId(activeCloudProjectId);
    } finally {
      setCloudProjectBusy(false);
    }
  };

  const openCloudProject = async (id: string, force = false) => {
    if (cloudProjectBusy && !force) return;
    setCloudProjectBusy(true);
    setCloudProjectError('');
    try {
      const response = await api.get('/api/projects/' + encodeURIComponent(id));
      const data = response.data as { id: string; name: string; updatedAt?: string; projectData: string };
      const parsed = JSON.parse(data.projectData) as PortableProject;
      if (parsed.format !== 'creative-engine-project' || parsed.version !== 1 || !parsed.project || !Array.isArray(parsed.project.clips) || !Array.isArray(parsed.project.photoClips)) throw new Error('This cloud project package is not supported.');
      if (!force && !window.confirm('Opening this cloud project will replace the current editor project. Continue?')) return;
      const source = parsed.project;
      const restored: SavedProject = {
        ...source,
        clips: await Promise.all(source.clips.map(async clip => ({ ...clip, file: await portableToFile(clip.file) }))),
        music: source.music ? await portableToFile(source.music) : null,
        photoClips: await Promise.all(source.photoClips.map(async photo => ({ ...photo, file: await portableToFile(photo.file) }))),
      };
      historyRef.current = { past: [], future: [] };
      restoreSavedProject(restored);
      setActiveCloudProjectId(id);
      setActiveCloudProjectUpdatedAt(data.updatedAt || '');
      setCloudProjectConflictId('');
      setCloudSaveRetryAvailable(false);
      setHomeScreen(false);
      notify('Cloud project restored. Check the preview and timeline.');
    } catch (err) {
      setCloudProjectError(err instanceof Error ? err.message : 'Could not open cloud project.');
    } finally {
      setCloudProjectBusy(false);
    }
  };

  const loadCloudProjectHistory = async (id: string) => {
    if (!accountUser) return;
    setCloudProjectHistoryLoading(id);
    setCloudProjectError('');
    try {
      const response = await api.get('/api/projects/' + encodeURIComponent(id) + '/versions');
      const data = response.data as { items?: Array<{ id: string; name: string; createdAt: string; sizeBytes: number; reason: string; available?: boolean }> };
      setCloudProjectHistory(current => ({ ...current, [id]: Array.isArray(data.items) ? data.items : [] }));
      setCloudProjectHistoryOpen(id);
    } catch (err) {
      setCloudProjectError(err instanceof Error ? err.message : 'Could not load project history.');
    } finally {
      setCloudProjectHistoryLoading('');
    }
  };

  const restoreCloudProjectVersion = async (projectId: string, versionId: string) => {
    if (cloudProjectBusy || !window.confirm('Restore this earlier version? The current cloud project will be replaced, but a new recovery snapshot will be kept.')) return;
    setCloudProjectBusy(true);
    setCloudProjectError('');
    try {
      const restoreResponse = await api.post('/api/projects/' + encodeURIComponent(projectId) + '/versions/' + encodeURIComponent(versionId) + '/restore', {});
      const restoreData = restoreResponse.data as { historySaved?: boolean; cleanupPending?: boolean };
      setCloudHistoryWarning(restoreData.historySaved === false);
      setCloudCleanupWarning(restoreData.cleanupPending === true);
      await openCloudProject(projectId, true);
      await loadCloudProjectHistory(projectId);
      await refreshCloudProjects();
      notify(restoreData.historySaved === false
        ? 'Earlier version restored, but a new recovery snapshot could not be created.'
        : restoreData.cleanupPending
          ? 'Earlier version restored. Cleanup of the previous cloud revision is still pending.'
          : 'Earlier project version restored.');
    } catch (err) {
      setCloudProjectError(err instanceof Error ? err.message : 'Could not restore this project version.');
    } finally {
      setCloudProjectBusy(false);
    }
  };

  const deleteCloudProject = async (id: string) => {
    if (cloudProjectBusy || !window.confirm('Delete this cloud project from your account? This cannot be undone.')) return;
    setCloudProjectBusy(true);
    setCloudProjectError('');
    try {
      await api.delete('/api/projects/' + encodeURIComponent(id));
      setCloudProjects(items => items.filter(item => item.id !== id));
      if (activeCloudProjectId === id) {
        setActiveCloudProjectId('');
        setActiveCloudProjectUpdatedAt('');
      }
    } catch (err) {
      setCloudProjectError(err instanceof Error ? err.message : 'Could not delete cloud project.');
    } finally {
      setCloudProjectBusy(false);
    }
  };

  const importProjectPackage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (!window.confirm('Importing this project will replace the current editor project. Continue?')) return;
    try {
      const parsed = JSON.parse(await file.text()) as PortableProject;
      if (parsed.format !== 'creative-engine-project' || parsed.version !== 1 || !parsed.project || !Array.isArray(parsed.project.clips) || !Array.isArray(parsed.project.photoClips)) {
        throw new Error('This is not a supported Creative Engine project package.');
      }
      const source = parsed.project;
      const restored: SavedProject = {
        ...source,
        clips: await Promise.all(source.clips.map(async clip => ({ ...clip, file: await portableToFile(clip.file) }))),
        music: source.music ? await portableToFile(source.music) : null,
        photoClips: await Promise.all(source.photoClips.map(async photo => ({ ...photo, file: await portableToFile(photo.file) }))),
      };
      historyRef.current = { past: [], future: [] };
      restoreSavedProject(restored);
      setSaveState('Imported project');
      notify('Project imported. Check the timeline and preview.');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Project import failed.');
    }
  };

  const restoreSavedProject = (saved: SavedProject) => {
    const restoredClips = (saved.clips || [])
      .filter(clip => clip.file instanceof Blob)
      .map(clip => ({ ...clip, url: URL.createObjectURL(clip.file) }));
    setProjectName(saved.projectName || 'Untitled project');
    setClips(restoredClips);
    setSelected(Math.max(0, Math.min(saved.selected || 0, Math.max(0, restoredClips.length - 1))));
    setTitle(saved.title || 'Your title goes here');
    setTitleEnabled(!!saved.titleEnabled);
    setTitleSize(saved.titleSize || 46);
    setTitleColor(saved.titleColor || '#ffffff');
    setTitleFont(saved.titleFont || 'Arial');
    setTitleOutline(saved.titleOutline ?? 5);
    setTitleShadow(saved.titleShadow ?? true);
    setTitleBackground(saved.titleBackground ?? false);
    setAnimationKeys(saved.animationKeys || []);
    setAnimationPose(saved.animationPose || REST_POSE);
    setMusic(saved.music || null);
    if (saved.music) setMusicUrl(URL.createObjectURL(saved.music));
    const restoredPhotos = (saved.photoClips || []).filter(photo => photo.file instanceof Blob).map(photo => ({ ...photo, url: URL.createObjectURL(photo.file) }));
    if (!restoredPhotos.length && saved.imageOverlay instanceof Blob) restoredPhotos.push({ id: 'legacy-photo-' + Date.now(), file: saved.imageOverlay, url: URL.createObjectURL(saved.imageOverlay), name: saved.imageOverlay.name || 'Photo overlay', timelineStart: 0, duration: 5 });
    setPhotoClips(restoredPhotos);
    setCaptionClips(saved.captionClips || []);
    setSelectedCaptionId((saved.captionClips || [])[0]?.id || '');
    setSelectedPhotoId(restoredPhotos[0]?.id || '');
    setTitleStart(saved.titleStart ?? 0);
    setTitleDuration(saved.titleDuration ?? 10);
    setSoundEffects((saved.soundEffects || []).map(effect => ({ ...effect, volume: effect.volume ?? 0.8, fadeIn: effect.fadeIn ?? 0, fadeOut: effect.fadeOut ?? 0, ...createEffectAudio(effect.name) })));
    setMusicVolume(saved.musicVolume ?? 0.55);
    setVisualFilter(saved.visualFilter || 'none');
    setClipVolume(saved.clipVolume ?? 1);
    setSpeed(saved.speed ?? 1);
    setZoom(saved.zoom ?? 1);
    setTimelineScale(saved.timelineScale ?? 1);
    setPendingSavedProject(null);
    setSaveState('Project restored');
  };

  const startFreshProject = () => {
    videoRef.current?.pause();
    videoRef.current?.removeAttribute('src');
    videoRef.current?.load();
    audioRef.current?.pause();
    clips.forEach(clip => URL.revokeObjectURL(clip.url));
    if (musicUrl) URL.revokeObjectURL(musicUrl);
    photoClips.forEach(photo => URL.revokeObjectURL(photo.url));
    setPendingSavedProject(null);
    setClips([]);
    setSelected(0);
    setPlayhead(0);
    setPlaying(false);
    setProjectName('Untitled project');
    setTitle('Your title goes here');
    setTitleEnabled(false);
    setAnimationKeys([]);
    setAnimationPose(REST_POSE);
    setMusic(null);
    setMusicUrl('');
    setPhotoClips([]);
    setCaptionClips([]);
    setSelectedCaptionId('');
    setSelectedPhotoId('');
    setTitleStart(0);
    setTitleDuration(10);
    setSoundEffects([]);
    setVisualFilter('none');
    setClipVolume(1);
    setMusicVolume(0.55);
    setSpeed(1);
    setZoom(1);
    setSaveState('New project');
  };

  useEffect(() => {
    let active = true;
    readSavedProject()
      .then(saved => {
        if (!active) return;
        if (saved && ((saved.clips || []).length || saved.music || saved.imageOverlay || (saved.photoClips || []).length || (saved.captionClips || []).length || saved.titleEnabled)) {
          setPendingSavedProject(saved);
          setSaveState('Previous project found');
        } else {
          setSaveState('New project');
        }
        setProjectLoaded(true);
      })
      .catch(() => {
        if (active) {
          setProjectLoaded(true);
          setSaveState('Local save unavailable');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const makeHistorySnapshot = (): HistorySnapshot => ({
    projectName,
    clips: clips.map(({ url, ...clip }) => clip),
    selected,
    playhead,
    title,
    titleEnabled,
    titleSize,
    titleColor,
    titleFont,
    titleOutline,
    titleShadow,
    titleBackground,
    animationKeys,
    animationPose,
    music,
    photoClips: photoClips.map(({ url, ...photo }) => photo),
    captionClips,
    titleStart,
    titleDuration,
    soundEffects: soundEffects.map(({ id, name, start, volume, fadeIn, fadeOut }) => ({ id, name, start, volume, fadeIn, fadeOut })),
    musicVolume,
    visualFilter,
    clipVolume,
    speed,
    zoom,
    timelineScale,
  });

  const applyHistorySnapshot = (snapshot: HistorySnapshot) => {
    restoringHistory.current = true;
    if (historyTimer.current !== null) window.clearTimeout(historyTimer.current);
    const restoredClips = snapshot.clips.map(clip => ({ ...clip, url: URL.createObjectURL(clip.file) }));
    const restoredPhotos = snapshot.photoClips.map(photo => ({ ...photo, url: URL.createObjectURL(photo.file) }));
    const restoredMusicUrl = snapshot.music ? URL.createObjectURL(snapshot.music) : '';
    setProjectName(snapshot.projectName);
    setClips(restoredClips);
    setSelected(Math.max(0, Math.min(snapshot.selected, Math.max(0, restoredClips.length - 1))));
    setPlayhead(snapshot.playhead);
    setTitle(snapshot.title);
    setTitleEnabled(snapshot.titleEnabled);
    setTitleSize(snapshot.titleSize);
    setTitleColor(snapshot.titleColor);
    setTitleFont(snapshot.titleFont || 'Arial');
    setTitleOutline(snapshot.titleOutline ?? 5);
    setTitleShadow(snapshot.titleShadow ?? true);
    setTitleBackground(snapshot.titleBackground ?? false);
    setAnimationKeys(snapshot.animationKeys);
    setAnimationPose(snapshot.animationPose);
    setMusic(snapshot.music);
    setMusicUrl(restoredMusicUrl);
    setPhotoClips(restoredPhotos);
    setCaptionClips(snapshot.captionClips || []);
    setSelectedCaptionId((snapshot.captionClips || [])[0]?.id || '');
    setSelectedPhotoId(restoredPhotos[0]?.id || '');
    setTitleStart(snapshot.titleStart);
    setTitleDuration(snapshot.titleDuration);
    setSoundEffects(snapshot.soundEffects.map(effect => ({ ...effect, volume: effect.volume ?? 0.8, fadeIn: effect.fadeIn ?? 0, fadeOut: effect.fadeOut ?? 0, ...createEffectAudio(effect.name) })));
    setMusicVolume(snapshot.musicVolume);
    setVisualFilter(snapshot.visualFilter);
    setClipVolume(snapshot.clipVolume);
    setSpeed(snapshot.speed);
    setZoom(snapshot.zoom);
    setTimelineScale(snapshot.timelineScale);
    clipsRef.current = restoredClips;
    previousHistorySnapshot.current = snapshot;
    setHistoryVersion(value => value + 1);
    window.setTimeout(() => { restoringHistory.current = false; }, 0);
  };

  const undoEdit = () => {
    if (!historyRef.current.past.length) return;
    const currentSnapshot = makeHistorySnapshot();
    const previous = historyRef.current.past.pop()!;
    historyRef.current.future.push(currentSnapshot);
    applyHistorySnapshot(previous);
    notify('Undo complete');
  };

  const redoEdit = () => {
    if (!historyRef.current.future.length) return;
    const currentSnapshot = makeHistorySnapshot();
    const next = historyRef.current.future.pop()!;
    historyRef.current.past.push(currentSnapshot);
    applyHistorySnapshot(next);
    notify('Redo complete');
  };

  useEffect(() => {
    if (!projectLoaded || pendingSavedProject) return;
    const currentSnapshot = makeHistorySnapshot();
    if (restoringHistory.current) {
      previousHistorySnapshot.current = currentSnapshot;
      return;
    }
    if (!previousHistorySnapshot.current) {
      previousHistorySnapshot.current = currentSnapshot;
      return;
    }
    const signature = (value: HistorySnapshot) => JSON.stringify({
      ...value,
      clips: value.clips.map(({ file, ...clip }) => ({ ...clip, file: [file.name, file.size, file.lastModified, file.type] })),
      photoClips: value.photoClips.map(({ file, ...photo }) => ({ ...photo, file: [file.name, file.size, file.lastModified, file.type] })),
      music: value.music ? [value.music.name, value.music.size, value.music.lastModified, value.music.type] : null,
    });
    if (signature(currentSnapshot) === signature(previousHistorySnapshot.current)) return;
    if (historyTimer.current !== null) window.clearTimeout(historyTimer.current);
    historyTimer.current = window.setTimeout(() => {
      if (previousHistorySnapshot.current) {
        historyRef.current.past.push(previousHistorySnapshot.current);
        if (historyRef.current.past.length > 50) historyRef.current.past.shift();
        historyRef.current.future = [];
        setHistoryVersion(value => value + 1);
      }
      previousHistorySnapshot.current = currentSnapshot;
    }, 450);
    return () => { if (historyTimer.current !== null) window.clearTimeout(historyTimer.current); };
  }, [projectLoaded, pendingSavedProject, projectName, clips, selected, playhead, title, titleEnabled, titleSize, titleColor, titleFont, titleOutline, titleShadow, titleBackground, animationKeys, animationPose, music, photoClips, captionClips, titleStart, titleDuration, soundEffects, musicVolume, visualFilter, clipVolume, speed, zoom, timelineScale]);

  useEffect(() => {
    if (!projectLoaded || pendingSavedProject) return;
    const snapshot: SavedProject = {
      projectName,
      clips: clips.map(({ url, ...clip }) => clip),
      selected,
      title,
      titleEnabled,
      titleSize,
      titleColor,
      titleFont,
      titleOutline,
      titleShadow,
      titleBackground,
      animationKeys,
      animationPose,
      music,
      photoClips: photoClips.map(({ url, ...photo }) => photo),
      captionClips,
      titleStart,
      titleDuration,
      soundEffects: soundEffects.map(({ id, name, start }) => ({
        id,
        name,
        start,
      })),
      musicVolume,
      visualFilter,
      clipVolume,
      speed,
      zoom,
      timelineScale,
    };
    setSaveState('Saving…');
    const timer = window.setTimeout(() => {
      writeSavedProject(snapshot)
        .then(() => setSaveState('Saved locally'))
        .catch(() => setSaveState('Save failed · storage full or unavailable'));
    }, 650);
    return () => window.clearTimeout(timer);
  }, [
    projectLoaded,
    pendingSavedProject,
    projectName,
    clips,
    selected,
    title,
    titleEnabled,
    titleSize,
    titleColor,
    titleFont,
    titleOutline,
    titleShadow,
    titleBackground,
    animationKeys,
    animationPose,
    music,
    photoClips,
    captionClips,
    titleStart,
    titleDuration,
    soundEffects,
    musicVolume,
    visualFilter,
    clipVolume,
    speed,
    zoom,
    timelineScale,
  ]);

  useEffect(() => {
    if (animationKeys.length)
      setAnimationPose(poseAt(animationKeys, playhead, animationPose));
  }, [playhead, animationKeys]);

  const current = clips[selected];
  const previewTimelineTime = current ? (current.timelineStart || 0) + Math.max(0, playhead - current.start) : 0;
  const timelinePlayhead = previewTimelineTime;
  const activeOverlayClips = current ? clips.filter(clip => {
    const clipStart = clip.timelineStart || 0;
    const clipEnd = clipStart + Math.max(0, clip.end - clip.start);
    return clip.id !== current.id && previewTimelineTime >= clipStart && previewTimelineTime < clipEnd;
  }) : [];
  const activeOverlayKey = activeOverlayClips.map(clip => clip.id).join('|');
  const currentVideoPose = current ? videoPoseAt(current, previewTimelineTime) : REST_POSE;
  const previousTrackClip = current ? clips.filter(clip => clip.id !== current.id && (clip.trackId || 'video-1') === (current.trackId || 'video-1') && (clip.timelineStart || 0) + (clip.end - clip.start) <= (current.timelineStart || 0) + 0.25).sort((a, b) => ((b.timelineStart || 0) + b.end - b.start) - ((a.timelineStart || 0) + a.end - a.start))[0] : undefined;

  useEffect(() => {
    activeOverlayClips.forEach(clip => {
      const element = overlayVideoRefs.current.get(clip.id);
      if (!element) return;
      if (element.src !== clip.url) {
        element.src = clip.url;
        element.load();
      }
      const targetTime = Math.min(clip.end, clip.start + Math.max(0, previewTimelineTime - (clip.timelineStart || 0)));
      if (element.readyState >= 1 && Math.abs(element.currentTime - targetTime) > 0.12) {
        try { element.currentTime = targetTime; } catch {}
      }
      element.playbackRate = speed;
      if (playing) element.play().catch(() => {});
      else element.pause();
    });
    overlayVideoRefs.current.forEach((element, id) => {
      if (!activeOverlayClips.some(clip => clip.id === id)) element.pause();
    });
  }, [activeOverlayKey, playhead, playing, speed]);

  useEffect(() => {
    if (!current || !videoRef.current) return;
    const v = videoRef.current;
    if (v.src !== current.url) {
      v.pause();
      v.src = current.url;
      v.load();
    }
    const seek = () => {
      try {
        v.currentTime = current.start;
        setPlayhead(current.start);
      } catch {}
    };
    if (v.readyState >= 1) seek();
    else v.addEventListener('loadedmetadata', seek, { once: true });
    v.playbackRate = speed;
    const graph = audioGraphRef.current.get(v);
    const activeVolume = current.volume ?? clipVolume;
    v.volume = graph ? 1 : activeVolume;
    if (graph) graph.gain.gain.value = activeVolume;
  }, [current?.id, current?.volume, clipVolume]);
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
      const graph = audioGraphRef.current.get(videoRef.current);
      const activeVolume = current?.volume ?? clipVolume;
      videoRef.current.volume = graph ? 1 : activeVolume;
      if (graph) graph.gain.gain.value = activeVolume;
    }
  }, [speed, clipVolume, current?.volume]);

  useEffect(() => {
    if (!audioRef.current) return;
    const graph = audioGraphRef.current.get(audioRef.current);
    audioRef.current.volume = graph ? 1 : musicVolume;
    if (graph) graph.gain.gain.value = musicVolume;
    if (playing && music) audioRef.current.play().catch(() => {});
    else audioRef.current.pause();
  }, [playing, music, musicVolume]);

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 2400);
  };

    const runAiEdit = async () => {
    const command = aiPrompt.trim();
    if (!command || aiBusy) return;
    setAiPrompt('');
    setAiBusy(true);
    setAiMessages(old => [...old, { role: 'user', text: command }]);
    try {
      const response = await api.post('/api/intelligence/editor-command', {
        instruction: command,
        context: {
          projectName,
          selectedClip: current ? { name: current.name, duration: current.duration, start: current.start, end: current.end } : null,
          clips: clips.map(clip => ({ name: clip.name, duration: clip.duration, start: clip.start, end: clip.end })),
          selectedIndex: selected,
          playheadSeconds: Number((videoRef.current?.currentTime ?? playhead).toFixed(2)),
          hasPhotoOverlay: photoClips.length > 0,
          hasMusic: !!music,
          clipVolumePercent: Math.round(clipVolume * 100),
          musicVolumePercent: Math.round(musicVolume * 100),
          playbackSpeed: speed,
          title,
          titleEnabled,
          filter: visualFilter,
        },
      });
      const payload = response.data as { ok?: boolean; actions?: Array<{ action: string; value?: string | number }>; reply?: string };
      if (!payload.ok) throw new Error('The AI editor returned an incomplete response.');
      let applied = 0;
      for (const item of payload.actions || []) {
        const value = item.value;
        switch (item.action) {
          case 'split_clip': if (current) { splitClip(); applied++; } break;
          case 'delete_clip': if (current) { deleteClip(); applied++; } break;
          case 'remove_photo_overlay': if (photoClips.length) { removePhotoOverlay(); applied++; } break;
          case 'set_title': if (typeof value === 'string') { setTitle(value.slice(0, 180)); setTitleEnabled(true); setTab('text'); applied++; } break;
          case 'enable_title': setTitleEnabled(true); setTab('text'); applied++; break;
          case 'set_clip_volume': if (typeof value === 'number') { setClipVolume(Math.max(0, Math.min(100, value)) / 100); setTab('effects'); applied++; } break;
          case 'set_music_volume': if (typeof value === 'number') { setMusicVolume(Math.max(0, Math.min(100, value)) / 100); setTab('audio'); applied++; } break;
          case 'set_speed': if (typeof value === 'number') { setSpeed(Math.max(0.25, Math.min(2, value))); setTab('effects'); applied++; } break;
          case 'set_filter': if (typeof value === 'string') { const filters: Record<string, string> = { original: 'none', cinematic: 'contrast(1.12) saturate(1.12)', mono: 'grayscale(1)', vintage: 'sepia(.35) contrast(1.05)', dream: 'saturate(1.2) brightness(1.08)' }; if (filters[value]) { setVisualFilter(filters[value]); setTab('effects'); applied++; } } break;
          case 'add_sound_effect': if (typeof value === 'string' && ['Whoosh', 'Pop', 'Click', 'Chime', 'Riser'].includes(value)) { addSoundEffect(value); setTab('audio'); applied++; } break;
          case 'move_clip': if (typeof value === 'number' && (value === -1 || value === 1)) { moveClip(value); applied++; } break;
          case 'trim_start': if (typeof value === 'number' && current) { trimStart(value); applied++; } break;
          case 'trim_end': if (typeof value === 'number' && current) { trimEnd(value); applied++; } break;
        }
      }
      const reply = payload.reply || (applied ? 'I applied ' + applied + ' edit(s) to your timeline.' : 'I could not apply an edit. Tell me which clip or value you mean.');
      setAiMessages(old => [...old, { role: 'assistant', text: reply + (applied ? ' (' + applied + ' edit(s) applied.)' : '') }]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI editor request failed.';
      setAiMessages(old => [...old, { role: 'assistant', text: message }]);
    } finally {
      setAiBusy(false);
    }
  };

  const runProviderLearner = async () => {
    const docsUrl = learnerUrl.trim();
    if (!docsUrl || learnerBusy) return;
    setLearnerBusy(true);
    setLearnerError('');
    setLearnerResult('');
    try {
      const response = await api.post('/api/providers/learn', { providerName: learnerProvider, docsUrl });
      const payload = response.data as { ok?: boolean; profile?: string; jobId?: string };
      if (!payload.ok || !payload.profile) throw new Error('The API learner did not return a capability profile.');
      setLearnerResult(payload.profile);
    } catch (err) {
      setLearnerError(err instanceof Error ? err.message : 'Could not study this API documentation.');
    } finally {
      setLearnerBusy(false);
    }
  };

  const applyAutoEditPlan = () => {
    if (!autoEditPlan || !autoEditPlan.clips.length) return;
    let cursor = 0;
    const ordered = autoEditPlan.clips.map((edit, index) => {
      const source = clips.find(clip => clip.id === edit.id);
      if (!source) return null;
      const duration = Math.max(0.25, edit.sourceEnd - edit.sourceStart);
      const fade = index > 0 ? Math.min(0.45, duration * 0.2) : 0;
      const originalStart = cursor;
      const previousId = index > 0 ? autoEditPlan.clips[index - 1].id : '';
      cursor += duration - fade;
      return {
        ...source,
        start: edit.sourceStart,
        end: edit.sourceEnd,
        timelineStart: Math.max(0, originalStart - fade),
        trackId: 'video-1',
        transition: fade && previousId ? { type: 'crossfade' as const, duration: fade, fromClipId: previousId, originalTimelineStart: originalStart } : undefined,
      };
    }).filter((clip): clip is Clip => Boolean(clip));
    if (ordered.length !== autoEditPlan.clips.length) {
      setAiLabError('One of the source clips is no longer in this project. Generate the plan again.');
      return;
    }
    setClips(ordered);
    setSelected(0);
    setPlayhead(0);
    setPlaying(false);
    setTitle(autoEditPlan.title);
    setTitleEnabled(true);
    setTitleStart(0);
    setTitleDuration(Math.max(3, Math.min(8, cursor)));
    const filters: Record<string, string> = {
      original: 'none',
      cinematic: 'contrast(1.12) saturate(1.12)',
      mono: 'grayscale(1)',
      vintage: 'sepia(.35) contrast(1.05)',
      dream: 'saturate(1.2) brightness(1.08)',
    };
    setVisualFilter(filters[autoEditPlan.filter] || 'none');
    setSpeed(autoEditPlan.speed);
    setHomeScreen(false);
    setTab('media');
    triggerHaptic([12, 35, 12]);
    notify('AI edit applied. Your clips, title and look remain editable.');
  };

  const importSrtToTimeline = (source: string) => {
    if (!current) {
      setAiLabError('Select the video clip that was transcribed before importing its captions.');
      return;
    }
    const parsed = parseSrtCaptions(source);
    if (!parsed.length) {
      setAiLabError('No valid timed caption cues were found in this SRT file.');
      return;
    }
    const clipTimelineStart = current.timelineStart || 0;
    const imported = parsed
      .filter(cue => cue.end > current.start && cue.start < current.end)
      .map(cue => ({
        id: crypto.randomUUID(),
        text: cue.text.slice(0, 500),
        start: Math.max(0, clipTimelineStart + Math.max(cue.start, current.start) - current.start),
        end: clipTimelineStart + Math.min(cue.end, current.end) - current.start,
      }))
      .filter(cue => cue.end > cue.start);
    if (!imported.length) {
      setAiLabError('The caption timings do not overlap the selected clip range.');
      return;
    }
    setCaptionClips(old => [...old, ...imported]);
    setSelectedCaptionId(imported[0].id);
    setHomeScreen(false);
    setAiLabError('');
    notify(imported.length + ' editable caption clips added to the timeline.');
  };

  const transcribeSelectedClip = async () => {
    if (!current || captionBusy) return;
    if (current.file.size > 6 * 1024 * 1024) {
      setAiLabError('This in-app transcription upload is limited to 6 MB. Choose a shorter or smaller media file.');
      return;
    }
    setCaptionBusy(true);
    setAiLabError('');
    setAiLabResult(null);
    try {
      const portable = await fileToPortable(current.file);
      if (!portable) throw new Error('The selected clip could not be read.');
      const response = await api.post('/api/providers/elevenlabs/transcribe', {
        dataUrl: portable.dataUrl,
        filename: current.name,
      });
      const payload = response.data as { ok?: boolean; srt?: string; jobId?: string; cueCount?: number };
      if (!payload.ok || !payload.srt) throw new Error('The transcription service did not return timed captions.');
      setAiLabResult({ kind: 'text', title: 'Timed captions (SRT)', answer: payload.srt, jobId: payload.jobId || '' });
      notify('Created ' + (payload.cueCount || 0) + ' timed caption cues.');
    } catch (err) {
      setAiLabError(err instanceof Error ? err.message : 'Could not transcribe the selected clip.');
    } finally {
      setCaptionBusy(false);
    }
  };

  const runAiLab = async () => {
    const prompt = aiLabPrompt.trim();
    if (!prompt || aiLabBusy) return;
    setAiLabBusy(true);
    setAiLabError('');
    setAiLabResult(null);
    try {
      if (aiLabMode === 'autoedit') {
        if (!clips.length) throw new Error('Import at least one video clip into your editor first.');
        const sampledClips = clips.length <= 5
          ? clips
          : Array.from({ length: 5 }, (_, index) => clips[Math.round(index * (clips.length - 1) / 4)]);
        const frames = await Promise.all(sampledClips.map(async clip => ({
          clipId: clip.id,
          name: clip.name,
          atSeconds: Number((clip.start + (clip.end - clip.start) / 2).toFixed(2)),
          imageDataUrl: await captureVideoFrame(clip.file, clip.start + (clip.end - clip.start) / 2),
        })));
        const response = await api.post('/api/motion/auto-edit-plan', {
          instruction: prompt,
          clips: clips.map(clip => ({ id: clip.id, name: clip.name, sourceStart: clip.start, sourceEnd: clip.end })),
          frames,
        });
        const payload = response.data as { ok?: boolean; plan?: AutoEditPlan };
        if (!payload.ok || !payload.plan || !Array.isArray(payload.plan.clips)) throw new Error('The AI editor did not return a valid timeline plan.');
        setAutoEditPlan(payload.plan);
      } else if (aiLabMode === 'image') {
        const response = await api.post('/api/vision/generate', { prompt });
        const payload = response.data as { ok?: boolean; imageUrl?: string; mimeType?: string; jobId?: string };
        if (!payload.ok || !payload.imageUrl) throw new Error('The image service did not return a saved image.');
        setAiLabResult({ kind: 'image', imageUrl: payload.imageUrl, mimeType: payload.mimeType || 'image/png', jobId: payload.jobId || '' });
      } else {
        const routes: Record<string, { path: string; title: string; field: string }> = {
          plan: { path: '/api/intelligence/plan', title: 'Production plan', field: 'answer' },
          storyboard: { path: '/api/intelligence/storyboard', title: 'Storyboard', field: 'answer' },
          captions: { path: '/api/intelligence/captions', title: 'Caption draft', field: 'answer' },
          scene: { path: '/api/dimension/scene-plan', title: '3D scene specification', field: 'scene' },
        };
        const route = routes[aiLabMode];
        if (!route) throw new Error('This AI tool needs a connected provider before it can run.');
        const response = await api.post(route.path, { prompt });
        const payload = response.data as { ok?: boolean; answer?: string; scene?: string; jobId?: string };
        const answer = route.field === 'scene' ? payload.scene : payload.answer;
        if (!payload.ok || !answer) throw new Error('The AI service did not return a result.');
        setAiLabResult({ kind: 'text', title: route.title, answer, jobId: payload.jobId || '' });
      }
    } catch (err) {
      setAiLabError(err instanceof Error ? err.message : 'The AI request failed. Please try again.');
    } finally {
      setAiLabBusy(false);
    }
  };

  const addClipCrossfade = () => {
    if (!current || current.transition) return;
    if (!previousTrackClip) { notify('Place another clip immediately before this clip on the same video track first.'); return; }
    const currentStart = current.timelineStart || 0;
    const previousEnd = (previousTrackClip.timelineStart || 0) + (previousTrackClip.end - previousTrackClip.start);
    if (currentStart - previousEnd > 0.25 || currentStart < previousEnd - 0.25) { notify('Crossfade needs two neighbouring clips on the same track.'); return; }
    const duration = Math.min(0.75, (previousTrackClip.end - previousTrackClip.start) * 0.45, (current.end - current.start) * 0.45);
    if (duration < 0.15) { notify('These clips are too short for a crossfade.'); return; }
    setClips(old => old.map(item => item.id === current.id ? { ...item, timelineStart: currentStart - duration, transition: { type: 'crossfade', duration, fromClipId: previousTrackClip.id, originalTimelineStart: currentStart } } : item));
    notify('Crossfade added between clips.');
  };

  const removeClipCrossfade = () => {
    if (!current?.transition) return;
    setClips(old => old.map(item => {
      if (item.id !== current.id) return item;
      const { transition, ...rest } = item;
      return { ...rest, timelineStart: transition.originalTimelineStart };
    }));
    notify('Crossfade removed.');
  };

  const updateClipCrossfadeDuration = (duration: number) => {
    if (!current?.transition) return;
    setClips(old => old.map(item => item.id === current.id && item.transition ? { ...item, timelineStart: item.transition.originalTimelineStart - duration, transition: { ...item.transition, duration } } : item));
  };

  const updateVideoKeyframe = (clipId: string, property: keyof AnimationPose, value: number) => {
    setClips(old => old.map(item => {
      if (item.id !== clipId) return item;
      const localTime = Math.max(0, Number((previewTimelineTime - (item.timelineStart || 0)).toFixed(2)));
      const pose = { ...videoPoseAt(item, previewTimelineTime), [property]: value };
      const keyframes = [...(item.keyframes || []).filter(key => Math.abs(key.time - localTime) > 0.04), { ...pose, time: localTime }].sort((a, b) => a.time - b.time);
      return { ...item, ...pose, keyframes };
    }));
  };

  const addVideoKeyframe = () => {
    if (!current) return;
    const localTime = Math.max(0, Number((previewTimelineTime - (current.timelineStart || 0)).toFixed(2)));
    const pose = videoPoseAt(current, previewTimelineTime);
    setClips(old => old.map(item => item.id === current.id ? { ...item, keyframes: [...(item.keyframes || []).filter(key => Math.abs(key.time - localTime) > 0.04), { ...pose, time: localTime }].sort((a, b) => a.time - b.time) } : item));
    notify('Video keyframe saved at ' + fmt(localTime));
  };

  const removeVideoKeyframe = () => {
    if (!current || !current.keyframes?.length) return;
    const localTime = Math.max(0, previewTimelineTime - (current.timelineStart || 0));
    const nearest = current.keyframes.reduce((best, key) => Math.abs(key.time - localTime) < Math.abs(best.time - localTime) ? key : best);
    if (Math.abs(nearest.time - localTime) > 0.2) { notify('Move the playhead closer to a video keyframe first.'); return; }
    setClips(old => old.map(item => item.id === current.id ? { ...item, keyframes: (item.keyframes || []).filter(key => key.time !== nearest.time) } : item));
    notify('Video keyframe removed.');
  };

  const updatePhotoKeyframe = (photoId: string, property: keyof AnimationPose, value: number) => {
    const photo = photoClips.find(item => item.id === photoId);
    if (!photo) return;
    const localTime = Math.max(0, Number((previewTimelineTime - photo.timelineStart).toFixed(2)));
    setPhotoClips(old => old.map(item => {
      if (item.id !== photoId) return item;
      const pose = { ...photoPoseAt(item, previewTimelineTime), [property]: value };
      const keyframes = [
        ...(item.keyframes || []).filter(key => Math.abs(key.time - localTime) > 0.04),
        { ...pose, time: localTime },
      ].sort((a, b) => a.time - b.time);
      return { ...item, ...pose, keyframes };
    }));
  };

  const addPhotoKeyframe = () => {
    const photo = photoClips.find(item => item.id === selectedPhotoId);
    if (!photo) return;
    const localTime = Math.max(0, Number((previewTimelineTime - photo.timelineStart).toFixed(2)));
    const pose = photoPoseAt(photo, previewTimelineTime);
    setPhotoClips(old => old.map(item => item.id === photo.id ? {
      ...item,
      keyframes: [
        ...(item.keyframes || []).filter(key => Math.abs(key.time - localTime) > 0.04),
        { ...pose, time: localTime },
      ].sort((a, b) => a.time - b.time),
    } : item));
    notify('Image keyframe saved at ' + fmt(localTime));
  };

  const removePhotoKeyframe = () => {
    const photo = photoClips.find(item => item.id === selectedPhotoId);
    if (!photo || !photo.keyframes?.length) return;
    const localTime = Math.max(0, previewTimelineTime - photo.timelineStart);
    const nearest = photo.keyframes.reduce((best, key) => Math.abs(key.time - localTime) < Math.abs(best.time - localTime) ? key : best);
    if (Math.abs(nearest.time - localTime) > 0.2) {
      notify('Move the playhead closer to an image keyframe first.');
      return;
    }
    setPhotoClips(old => old.map(item => item.id === photo.id ? { ...item, keyframes: (item.keyframes || []).filter(key => key.time !== nearest.time) } : item));
    notify('Image keyframe removed.');
  };

  const addAnimationKeyframe = () => {
    const time = Number((videoRef.current?.currentTime ?? playhead).toFixed(2));
    setAnimationKeys(old =>
      [
        ...old.filter(key => Math.abs(key.time - time) > 0.04),
        { ...animationPose, time },
      ].sort((a, b) => a.time - b.time)
    );
    notify('Keyframe saved at ' + fmt(time));
  };

  const removeAnimationKeyframe = () => {
    const time = videoRef.current?.currentTime ?? playhead;
    const nearest = animationKeys.reduce<AnimationKeyframe | null>(
      (best, key) =>
        !best || Math.abs(key.time - time) < Math.abs(best.time - time)
          ? key
          : best,
      null
    );
    if (!nearest || Math.abs(nearest.time - time) > 0.12) {
      notify('There is no keyframe at the playhead.');
      return;
    }
    setAnimationKeys(old => old.filter(key => key.time !== nearest.time));
    notify('Keyframe removed at ' + fmt(nearest.time));
  };

  const applyAnimationPreset = (preset: 'fade' | 'slide' | 'zoom') => {
    if (!current) {
      notify('Import a clip before adding an animation.');
      return;
    }
    const start = current.start;
    const end = Math.min(current.end || start + 1, start + 1);
    const first: AnimationPose =
      preset === 'fade'
        ? { ...REST_POSE, opacity: 0 }
        : preset === 'slide'
          ? { ...REST_POSE, y: 35, opacity: 0 }
          : { ...REST_POSE, scale: 0.55, opacity: 0 };
    setAnimationKeys([
      { ...first, time: start },
      { ...REST_POSE, time: Math.max(start + 0.1, end) },
    ]);
    setAnimationPose(REST_POSE);
    setTitleEnabled(true);
    setTab('text');
    notify('Animation preset added · edit its keyframes below');
  };

  const addFiles = (files: FileList | File[] | null) => {
    if (!files) return;
    setPickerOpen(false);
    const incoming = Array.from(files).filter(f => f.type.startsWith('video/'));
    if (!incoming.length) {
      notify('Choose a video file to add to the timeline.');
      return;
    }
    const created = incoming.map(file => ({
      id: crypto.randomUUID(),
      file,
      url: URL.createObjectURL(file),
      name: file.name,
      duration: 0,
      start: 0,
      end: 0,
      timelineStart: clipsRef.current.reduce((end, clip) => Math.max(end, (clip.timelineStart || 0) + Math.max(0, clip.end - clip.start)), 0),
      trackId: 'video-1',
    }));
    setClips(old => {
      let cursor = old.reduce((end, clip) => Math.max(end, (clip.timelineStart || 0) + Math.max(0, clip.end - clip.start)), 0);
      const positioned = created.map(clip => { const next = { ...clip, timelineStart: cursor }; cursor += Math.max(0.5, clip.duration || 5); return next; });
      return [...old, ...positioned];
    });
    setSelected(old => (old === 0 && clipsRef.current.length === 0 ? 0 : old));
    notify(
      incoming.length +
        ' video clip' +
        (incoming.length === 1 ? '' : 's') +
        ' imported'
    );
  };

  const addPhotoOverlay = (files: FileList | File[] | undefined) => {
    if (!files || !files.length) return;
    const incoming = Array.from(files).filter(file => file.type.startsWith('image/'));
    if (!incoming.length) { notify('Choose image files.'); return; }
    const startAt = Math.max(0, previewTimelineTime);
    const created = incoming.map((file, index) => ({ id: 'photo-' + Date.now() + '-' + index + '-' + Math.random().toString(36).slice(2, 7), file, url: URL.createObjectURL(file), name: file.name, timelineStart: startAt + index * 5, duration: 5, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }));
    setPhotoClips(old => [...old, ...created]);
    setSelectedPhotoId(created[0].id);
    setPickerOpen(false);
    setHomeScreen(false);
    setTab('media');
    notify(incoming.length + ' photo clip' + (incoming.length === 1 ? '' : 's') + ' added to the timeline.');
  };

  const removePhotoOverlay = (id?: string) => {
    const targetId = id || selectedPhotoId;
    const target = photoClips.find(photo => photo.id === targetId);
    if (!target) return;
    URL.revokeObjectURL(target.url);
    setPhotoClips(old => old.filter(photo => photo.id !== targetId));
    setSelectedPhotoId(old => old === targetId ? (photoClips.find(photo => photo.id !== targetId)?.id || '') : old);
    notify('Photo clip removed.');
  };

  const updateDuration = (id: string, duration: number) => {
    if (!Number.isFinite(duration) || duration <= 0) return;
    setClips(old =>
      old.map(c => {
        if (c.id !== id) return c;
        const endWasUntrimmed = c.end === 0 || Math.abs(c.end - c.duration) < 0.05;
        return {
          ...c,
          duration,
          end: endWasUntrimmed ? duration : Math.min(c.end, duration),
        };
      })
    );
  };

  const syncCurrentDuration = (media: HTMLVideoElement) => {
    if (!current) return;
    const duration = getFiniteMediaDuration(media);
    if (duration > 0) updateDuration(current.id, duration);
  };

  const selectClip = (index: number) => {
    setPlaying(false);
    videoRef.current?.pause();
    setSelected(index);
  };

  const playNext = useCallback(() => {
    const list = clipsRef.current;
    const next = selected + 1;
    if (next < list.length) {
      setSelected(next);
      const c = list[next];
      const v = videoRef.current;
      if (v) {
        v.src = c.url;
        v.load();
        v.onloadedmetadata = () => {
          v.currentTime = c.start;
          v.playbackRate = speed;
          v.play().catch(() => {});
        };
      }
    } else {
      setPlaying(false);
      if (videoRef.current) videoRef.current.pause();
      if (audioRef.current) audioRef.current.pause();
    }
  }, [selected, speed]);

  const togglePlay = async () => {
    const v = videoRef.current;
    if (!v || !current) return;
    if (playing) {
      v.pause();
      audioRef.current?.pause();
      setPlaying(false);
      return;
    }
    if (v.currentTime < current.start || v.currentTime >= current.end)
      v.currentTime = current.start;
    try {
      await v.play();
      if (music) await audioRef.current?.play();
      setPlaying(true);
    } catch {
      notify('This video could not be played in this browser.');
    }
  };

  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v || !current) return;
    setPlayhead(v.currentTime);
    syncSoundEffects();
    if (current.end > 0 && v.currentTime >= current.end - 0.04 && playing)
      playNext();
  };

  const splitClip = () => {
    if (!current || !videoRef.current) return;
    const at = videoRef.current.currentTime;
    if (at <= current.start + 0.15 || at >= current.end - 0.15) {
      notify('Move the playhead inside the clip before splitting.');
      return;
    }
    const left = { ...current, end: at };
    const right = { ...current, id: crypto.randomUUID(), start: at };
    setClips(old =>
      old.flatMap((c, i) => (i === selected ? [left, right] : [c]))
    );
    setSelected(selected + 1);
    notify('Clip split at ' + fmt(at));
  };

  const trimStart = (value: number) => {
    if (!current) return;
    const next = Math.min(value, current.end - 0.15);
    setClips(old =>
      old.map((c, i) => (i === selected ? { ...c, start: next } : c))
    );
    if (videoRef.current) videoRef.current.currentTime = next;
    setPlayhead(next);
  };
  const trimEnd = (value: number) => {
    if (!current) return;
    const next = Math.max(value, current.start + 0.15);
    setClips(old =>
      old.map((c, i) => (i === selected ? { ...c, end: next } : c))
    );
  };
  const removeClipById = (id: string) => {
    const index = clips.findIndex(clip => clip.id === id);
    if (index < 0) return;
    const removed = clips[index];
    const next = clips.filter(clip => clip.id !== id);
    setPlaying(false);
    videoRef.current?.pause();
    videoRef.current?.removeAttribute('src');
    videoRef.current?.load();
    if (!next.some(clip => clip.url === removed.url)) URL.revokeObjectURL(removed.url);
    setClips(next);
    const nextSelected = Math.max(0, Math.min(index === selected ? selected : selected > index ? selected - 1 : selected, next.length - 1));
    setSelected(nextSelected);
    setPlayhead(next[nextSelected]?.start || 0);
    notify(next.length ? 'Clip removed from timeline' : 'Timeline cleared · import a video to begin');
  };
  const deleteClip = () => { if (current) removeClipById(current.id); };
  const duplicateClip = () => {
    if (!current) return;
    const copy: Clip = {
      ...current,
      id: crypto.randomUUID(),
      name: current.name.replace(/\s+copy(?:\s+\d+)?$/i, '') + ' copy',
      timelineStart: (current.timelineStart || 0) + Math.max(0.15, current.end - current.start),
      transition: undefined,
    };
    setClips(old => [...old, copy]);
    setSelected(clips.length);
    setPlayhead(copy.start);
    notify('Clip duplicated · copy placed after the original');
  };
  const setCurrentClipVolume = (value: number) => {
    if (!current) return;
    setClips(old => old.map(item => item.id === current.id ? { ...item, volume: Math.max(0, Math.min(1, value)) } : item));
  };
  const resetCurrentClipVolume = () => {
    if (!current) return;
    setClips(old => old.map(item => {
      if (item.id !== current.id) return item;
      const { volume, ...rest } = item;
      return rest;
    }));
  };
  const setClipTimelinePosition = (value: number) => {
    if (!current || !Number.isFinite(value)) return;
    const next = Math.max(0, Math.round(value * 100) / 100);
    setClips(old => old.map(item => item.id === current.id ? { ...item, timelineStart: next, ...(item.transition ? { transition: { ...item.transition, originalTimelineStart: next + item.transition.duration } } : {}) } : item));
  };
  const reorderClip = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= clips.length || to >= clips.length) return;
    const selectedId = current?.id;
    const next = [...clips];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setClips(next);
    if (selectedId) setSelected(next.findIndex(clip => clip.id === selectedId));
    notify('Clip moved on timeline');
  };
  const moveClip = (direction: number) => {
    const target = selected + direction;
    if (target < 0 || target >= clips.length) return;
    const copy = [...clips];
    [copy[selected], copy[target]] = [copy[target], copy[selected]];
    setClips(copy);
    setSelected(target);
    notify('Clip order updated');
  };
  const addMusic = (file: File | undefined) => {
    if (!file) return;
    if (musicUrl) URL.revokeObjectURL(musicUrl);
    const url = URL.createObjectURL(file);
    setMusic(file);
    setMusicUrl(url);
    setTab('audio');
    notify('Audio track added');
  };

  const addSoundEffect = (name: string) => {
    triggerHaptic(12);
    const audio = createEffectAudio(name);
    const item = {
      id: crypto.randomUUID(),
      name,
      url: audio.url,
      duration: audio.duration,
      start: previewTimelineTime,
      volume: 0.8,
      fadeIn: 0,
      fadeOut: 0,
    };
    setSoundEffects(old => [...old, item]);
    notify(name + ' added to the sound-effects track');
  };

  const removeSoundEffect = (id: string) => {
    const item = soundEffects.find(effect => effect.id === id);
    if (item) URL.revokeObjectURL(item.url);
    soundRefs.current.get(id)?.pause();
    soundRefs.current.delete(id);
    setSoundEffects(old => old.filter(effect => effect.id !== id));
  };

  const syncSoundEffects = () => {
    const video = videoRef.current;
    if (!video || !current) return;
    const timelineTime = (current.timelineStart || 0) + Math.max(0, video.currentTime - current.start);
    soundEffects.forEach(effect => {
      const audio = soundRefs.current.get(effect.id);
      if (!audio) return;
      const offset = timelineTime - effect.start;
      const envelope = soundEffectEnvelope(effect, offset);
      const graph = audioGraphRef.current.get(audio);
      audio.volume = graph ? 1 : effect.volume * envelope;
      if (graph) graph.gain.gain.value = effect.volume * envelope;
      if ((playing || exporting) && offset >= 0 && offset < effect.duration) {
        if (Math.abs(audio.currentTime - offset) > 0.18)
          audio.currentTime = offset;
        if (audio.paused) audio.play().catch(() => {});
      } else if (!audio.paused) audio.pause();
    });
  };

  useEffect(() => {
    if (playing || exporting) syncSoundEffects();
    else
      soundEffects.forEach(effect => soundRefs.current.get(effect.id)?.pause());
  }, [playing, exporting, soundEffects]);

  const drawTimelineFrame = (
    canvas: HTMLCanvasElement,
    timelineTime: number,
    mediaById: Map<string, HTMLVideoElement>,
    timelineClips: Clip[]
  ) => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#08090b';
    ctx.fillRect(0, 0, w, h);

    const ordered = [...timelineClips].sort((a, b) => {
      const trackA = Math.max(0, videoTrackIds.indexOf(a.trackId || 'video-1'));
      const trackB = Math.max(0, videoTrackIds.indexOf(b.trackId || 'video-1'));
      return trackA - trackB || (a.timelineStart || 0) - (b.timelineStart || 0) || timelineClips.indexOf(a) - timelineClips.indexOf(b);
    });
    ordered.forEach(clip => {
      const clipStart = clip.timelineStart || 0;
      const elapsed = timelineTime - clipStart;
      const clipTimelineDuration = Math.max(0, clip.end - clip.start) / Math.max(0.25, speed);
      if (elapsed < 0 || elapsed >= clipTimelineDuration) return;
      const video = mediaById.get(clip.id);
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      const fitScale = Math.min(w / video.videoWidth, h / video.videoHeight) * zoom;
      const pose = videoPoseAt(clip, timelineTime);
      const dw = video.videoWidth * fitScale * pose.scale;
      const dh = video.videoHeight * fitScale * pose.scale;
      ctx.save();
      ctx.filter = visualFilter;
      ctx.globalAlpha = pose.opacity * clipTransitionOpacity(clip, timelineTime, timelineClips);
      ctx.translate(w / 2 + (pose.x * w) / 100, h / 2 + (pose.y * h) / 100);
      ctx.rotate((pose.rotation * Math.PI) / 180);
      ctx.drawImage(video, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
      ctx.filter = 'none';
    });

    photoClips.forEach(photoClip => {
      if (timelineTime < photoClip.timelineStart || timelineTime >= photoClip.timelineStart + photoClip.duration) return;
      const photo = photoSourceRefs.current.get(photoClip.id);
      if (!photo || !photo.complete || !photo.naturalWidth) return;
      const maxW = w * 0.42;
      const ratio = Math.min(maxW / photo.naturalWidth, (h * 0.42) / photo.naturalHeight, 1);
      const pose = photoPoseAt(photoClip, timelineTime);
      const pw = photo.naturalWidth * ratio * pose.scale;
      const ph = photo.naturalHeight * ratio * pose.scale;
      ctx.save();
      ctx.globalAlpha = pose.opacity;
      ctx.translate(w / 2 + (pose.x * w) / 100, h / 2 + (pose.y * h) / 100);
      ctx.rotate((pose.rotation * Math.PI) / 180);
      ctx.drawImage(photo, -pw / 2, -ph / 2, pw, ph);
      ctx.restore();
    });
    const activeCaptions = captionClips.filter(caption => timelineTime >= caption.start && timelineTime < caption.end);
    if (activeCaptions.length) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 ' + Math.round(h * 0.052) + 'px Manrope, sans-serif';
      const maxWidth = w * 0.84;
      const words = activeCaptions.map(caption => caption.text).join(' ').split(/\s+/);
      const lines: string[] = [];
      let line = '';
      words.forEach(word => {
        const candidate = line ? line + ' ' + word : word;
        if (line && ctx.measureText(candidate).width > maxWidth) {
          lines.push(line);
          line = word;
        } else line = candidate;
      });
      if (line) lines.push(line);
      const visibleLines = lines.slice(0, 3);
      const lineHeight = Math.round(h * 0.065);
      const blockHeight = visibleLines.length * lineHeight + 26;
      ctx.fillStyle = 'rgba(0,0,0,.68)';
      ctx.fillRect(w * 0.08, h * 0.84 - blockHeight / 2, w * 0.84, blockHeight);
      ctx.fillStyle = '#ffffff';
      visibleLines.forEach((captionLine, index) => ctx.fillText(captionLine, w / 2, h * 0.84 - blockHeight / 2 + 13 + lineHeight * (index + 0.5), maxWidth));
      ctx.restore();
    }
    if (titleEnabled && title.trim() && timelineTime >= titleStart && timelineTime < titleStart + titleDuration) {
      const pose = poseAt(animationKeys, timelineTime, animationPose);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.translate(w / 2 + (pose.x * w) / 100, h * 0.82 + (pose.y * h) / 100);
      ctx.rotate((pose.rotation * Math.PI) / 180);
      ctx.scale(pose.scale, pose.scale);
      ctx.globalAlpha = pose.opacity;
      ctx.font = '700 ' + Math.round(titleSize * 1.45) + 'px ' + titleFont;
      ctx.lineWidth = titleOutline;
      ctx.strokeStyle = 'rgba(0,0,0,.72)';
      if (titleOutline > 0) ctx.strokeText(title, 0, 0, w * 0.88);
      ctx.shadowColor = titleShadow ? 'rgba(0,0,0,.75)' : 'transparent';
      ctx.shadowBlur = titleShadow ? 12 : 0;
      if (titleBackground) {
        const metrics = ctx.measureText(title);
        ctx.fillStyle = 'rgba(5,12,16,.72)';
        ctx.fillRect(-metrics.width / 2 - 18, -Math.round(titleSize * 1.05), metrics.width + 36, Math.round(titleSize * 1.35));
      }
      ctx.fillStyle = titleColor;
      ctx.fillText(title, 0, 0, w * 0.88);
      ctx.restore();
    }
  };
  const exportVideo = async () => {
    if (exporting || exportInFlightRef.current) return;
    if (exportFormat === 'mp4' && !mp4Mime) {
      notify('MP4 export is not supported by this browser. Choose Auto or WebM instead.');
      return;
    }
    const selectedMime = exportFormat === 'mp4' ? mp4Mime : exportFormat === 'webm' ? webmMime : (mp4Mime || webmMime);
    if (!selectedMime) {
      notify('This browser does not support MP4 or WebM video export.');
      return;
    }
    if (!clips.length && !photoClips.length) {
      notify('Add a video or image clip before exporting.');
      return;
    }
    if (clips.some(clip => !clip.duration || !Number.isFinite(clip.duration))) {
      notify('Wait for all imported videos to finish loading before exporting.');
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) {
      notify('Preview is not ready.');
      return;
    }
    if (!('MediaRecorder' in window) || !canvas.captureStream) {
      notify('Video export is not supported by this browser.');
      return;
    }

    let exportUsageCount = completedExports;
    let localExportCount = 0;
    let exportReserved = false;
    let completionPending = false;
    const exportId = 'exp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);

    const exportSpeed = Math.max(0.25, speed);
    const timelineClips = clips.map(clip => ({ ...clip, timelineStart: clip.timelineStart || 0 }));
    const renderDuration = Math.max(
      0,
      ...timelineClips.map(clip => (clip.timelineStart || 0) + Math.max(0, clip.end - clip.start) / exportSpeed),
      ...photoClips.map(photo => photo.timelineStart + photo.duration),
      ...captionClips.map(caption => caption.end),
      ...soundEffects.map(effect => effect.start + effect.duration),
      ...(titleEnabled ? [titleStart + titleDuration] : [])
    );
    const visualDuration = Math.max(0, ...timelineClips.map(clip => (clip.timelineStart || 0) + Math.max(0, clip.end - clip.start) / exportSpeed), ...photoClips.map(photo => photo.timelineStart + photo.duration), ...captionClips.map(caption => caption.end), ...(titleEnabled ? [titleStart + titleDuration] : []));
    if (!visualDuration) {
      notify('There is no visible clip duration to export.');
      return;
    }

    exportInFlightRef.current = true;
    const accountCountKey = accountUser ? 'ce-export-count:' + accountUser.userId : 'ce-export-count:guest';
    const pendingKey = accountUser ? 'ce-export-pending:' + accountUser.userId : '';
    try {
      localExportCount = Math.max(0, Number(localStorage.getItem(accountCountKey) || (!accountUser ? localStorage.getItem('ce-export-count') : 0) || 0));
    } catch { /* Keep the last known count. */ }
    exportUsageCount = Math.max(exportUsageCount, localExportCount);
    if (accountUser) {
      try {
        const usage = await api.post('/api/exports/sync', { count: exportUsageCount });
        exportUsageCount = Math.max(0, Number((usage.data as { count?: number }).count || exportUsageCount));
        const reservation = await api.post('/api/exports/reserve', { exportId });
        const reserved = reservation.data as { count?: number; watermarkActive?: boolean };
        exportUsageCount = Math.max(0, Number(reserved.count ?? exportUsageCount));
        exportReserved = true;
        setCompletedExports(exportUsageCount);
        var watermarkActive = Boolean(reserved.watermarkActive);
        var premiumExport = Boolean(reserved.premiumActive);
      } catch (err) {
        exportInFlightRef.current = false;
        notify(err instanceof Error ? err.message : 'Another export may already be running. Please retry shortly.');
        return;
      }
    } else {
      setCompletedExports(exportUsageCount);
      var watermarkActive = exportUsageCount >= 3;
      var premiumExport = false;
    }

    setExporting(true);
    setExportProgress(0);
    setExportMessage('Preparing timeline render…');
    exportStopRef.current = false;
    const originalCanvasWidth = canvas.width;
    const originalCanvasHeight = canvas.height;
    const exportSize = exportResolution === '1080p'
      ? [1920, 1080]
      : exportResolution === '540p'
        ? [960, 540]
        : [1280, 720];
    canvas.width = exportSize[0];
    canvas.height = exportSize[1];

    let canvasStream: MediaStream;
    let canvasTrack: (CanvasCaptureMediaStreamTrack & { requestFrame?: () => void }) | undefined;
    let manualFrameCapture = false;
    try {
      canvasStream = canvas.captureStream(0);
      canvasTrack = canvasStream.getVideoTracks()[0] as (CanvasCaptureMediaStreamTrack & { requestFrame?: () => void }) | undefined;
      manualFrameCapture = typeof canvasTrack?.requestFrame === 'function';
      if (!manualFrameCapture) {
        canvasStream.getTracks().forEach(track => track.stop());
        canvasStream = canvas.captureStream(exportFps);
        canvasTrack = canvasStream.getVideoTracks()[0] as (CanvasCaptureMediaStreamTrack & { requestFrame?: () => void }) | undefined;
      }
    } catch (error) {
      if (accountUser && exportReserved) {
        try { await api.post('/api/exports/release', { exportId }); } catch { /* The reservation expires automatically if release cannot reach the server. */ }
        exportReserved = false;
      }
      canvas.width = originalCanvasWidth;
      canvas.height = originalCanvasHeight;
      setExportProgress(0);
      setExporting(false);
      exportInFlightRef.current = false;
      setExportMessage(error instanceof Error ? error.message : 'The browser could not start video capture.');
      return;
    }
    const awaitOrCancel = <T,>(promise: Promise<T>) => new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        if (exportCancelWaitRef.current === cancel) exportCancelWaitRef.current = null;
        callback();
      };
      const cancel = () => finish(() => reject(new Error('EXPORT_CANCELLED')));
      exportCancelWaitRef.current = cancel;
      promise.then(value => finish(() => resolve(value)), error => finish(() => reject(error)));
    });
    let mixDestination: MediaStreamAudioDestinationNode | null = null;
    const connectedGains: GainNode[] = [];
    const mediaById = new Map<string, HTMLVideoElement>();
    let recorder: MediaRecorder | null = null;
    let recorderDone: Promise<Blob> | null = null;

    try {
      setExportMessage('Preparing source clips…');
      const AudioContextConstructor = window.AudioContext;
      if (!AudioContextConstructor) {
        throw new Error('This browser cannot mix audio for export.');
      }
      const audioContext = audioContextRef.current || new AudioContextConstructor();
      audioContextRef.current = audioContext;
      await awaitOrCancel(audioContext.resume());
      if (exportStopRef.current) throw new Error('EXPORT_CANCELLED');
      mixDestination = audioContext.createMediaStreamDestination();

      const addToMix = (element: HTMLMediaElement, volume: number) => {
        let graph = audioGraphRef.current.get(element);
        if (!graph) {
          const source = audioContext.createMediaElementSource(element);
          const gain = audioContext.createGain();
          source.connect(gain);
          gain.connect(audioContext.destination);
          graph = { source, gain };
          audioGraphRef.current.set(element, graph);
        }
        element.volume = 1;
        graph.gain.gain.value = volume;
        graph.gain.connect(mixDestination!);
        connectedGains.push(graph.gain);
      };

      for (const clip of timelineClips) {
        const media = document.createElement('video');
        media.preload = 'auto';
        media.playsInline = true;
        media.playbackRate = exportSpeed;
        media.src = clip.url;
        mediaById.set(clip.id, media);
        await awaitOrCancel(new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => {
            media.onloadeddata = null;
            media.onerror = null;
            reject(new Error('A source clip took too long to decode its first frame.'));
          }, 20000);
          media.onloadeddata = () => {
            window.clearTimeout(timer);
            media.onloadeddata = null;
            media.onerror = null;
            resolve();
          };
          media.onerror = () => {
            window.clearTimeout(timer);
            media.onloadeddata = null;
            reject(new Error('A source clip could not be decoded.'));
          };
          media.load();
        }));
        if (exportStopRef.current) throw new Error('EXPORT_CANCELLED');
        if (clip.start > 0.02) {
          await awaitOrCancel(new Promise<void>((resolve, reject) => {
            const timer = window.setTimeout(() => reject(new Error('A source clip could not seek to its edit point.')), 8000);
            media.onseeked = () => {
              window.clearTimeout(timer);
              media.onseeked = null;
              resolve();
            };
            media.currentTime = clip.start;
          }));
          if (exportStopRef.current) throw new Error('EXPORT_CANCELLED');
        }
        addToMix(media, clip.volume ?? clipVolume);
      }

      if (audioRef.current) addToMix(audioRef.current, musicVolume);
      soundEffects.forEach(effect => {
        const sound = soundRefs.current.get(effect.id);
        if (sound) addToMix(sound, effect.volume);
      });

      await awaitOrCancel(Promise.all(photoClips.map(photo => {
        const element = photoSourceRefs.current.get(photo.id);
        if (!element) return Promise.reject(new Error('A photo source is not ready for export.'));
        if (element.complete) return element.naturalWidth ? Promise.resolve() : Promise.reject(new Error('A photo could not be decoded for export.'));
        return new Promise<void>((resolve, reject) => {
          element.onload = () => resolve();
          element.onerror = () => reject(new Error('A photo could not be decoded for export.'));
        });
      })));
      if (exportStopRef.current) throw new Error('EXPORT_CANCELLED');
      setExportMessage('Preparing timeline render…');
      const combined = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...mixDestination.stream.getAudioTracks(),
      ]);
      let recorderMime = selectedMime;
      try {
        recorder = new MediaRecorder(combined, {
          mimeType: recorderMime,
          videoBitsPerSecond: exportBitrate * 1000000,
        });
      } catch (error) {
        if (exportFormat !== 'auto' || !recorderMime.toLowerCase().includes('mp4') || !webmMime) throw error;
        recorderMime = webmMime;
        recorder = new MediaRecorder(combined, {
          mimeType: recorderMime,
          videoBitsPerSecond: exportBitrate * 1000000,
        });
      }
      const actualMime = recorder.mimeType || recorderMime;
      const outputFormat = actualMime.toLowerCase().includes('mp4') ? 'MP4' : 'WebM';
      const fileExtension = outputFormat.toLowerCase();
      const chunks: BlobPart[] = [];
      recorderDone = new Promise<Blob>((resolve, reject) => {
        recorder!.ondataavailable = event => {
          if (event.data.size) chunks.push(event.data);
        };
        recorder!.onerror = () => reject(new Error('The export recorder stopped unexpectedly.'));
        recorder!.onstop = () => resolve(new Blob(chunks, { type: actualMime }));
      });

      const musicElement = audioRef.current;
      if (music && musicElement) {
        musicElement.currentTime = 0;
        await awaitOrCancel(musicElement.play().catch(() => {}));
        if (exportStopRef.current) throw new Error('EXPORT_CANCELLED');
      }
      soundEffects.forEach(effect => {
        const sound = soundRefs.current.get(effect.id);
        if (sound) sound.pause();
      });

      recorder.start(250);
      const startedAt = performance.now();
      let lastProgressAt = 0;
      const lastVisualFrame = document.createElement('canvas');
      lastVisualFrame.width = canvas.width;
      lastVisualFrame.height = canvas.height;
      const lastVisualContext = lastVisualFrame.getContext('2d');
      const frameIntervalMs = 1000 / exportFps;
      let lastFrameCaptureAt = Number.NEGATIVE_INFINITY;
      const renderTimeline = () => new Promise<void>(resolve => {
        const step = (now: number) => {
          if (exportStopRef.current) {
            resolve();
            return;
          }
          const timelineTime = Math.min(renderDuration, Math.max(0, (now - startedAt) / 1000));
          if (timelineTime < renderDuration && now - lastFrameCaptureAt < frameIntervalMs) {
            requestAnimationFrame(step);
            return;
          }
          timelineClips.forEach(clip => {
            const media = mediaById.get(clip.id);
            if (!media) return;
            const clipStart = clip.timelineStart || 0;
            const elapsed = timelineTime - clipStart;
            const clipTimelineDuration = Math.max(0, clip.end - clip.start) / exportSpeed;
            if (elapsed >= 0 && elapsed < clipTimelineDuration) {
              const targetTime = Math.min(clip.end, clip.start + elapsed * exportSpeed);
              if (Math.abs(media.currentTime - targetTime) > 0.28) {
                try { media.currentTime = targetTime; } catch {}
              }
              if (media.paused) media.play().catch(() => {});
            } else {
              if (!media.paused) media.pause();
              if (elapsed < 0 && Math.abs(media.currentTime - clip.start) > 0.08) {
                try { media.currentTime = clip.start; } catch {}
              }
            }
          });

          soundEffects.forEach(effect => {
            const sound = soundRefs.current.get(effect.id);
            if (!sound) return;
            const offset = timelineTime - effect.start;
            if (offset >= 0 && offset < effect.duration) {
              const envelope = soundEffectEnvelope(effect, offset);
              const graph = audioGraphRef.current.get(sound);
              if (graph) graph.gain.gain.value = effect.volume * envelope;
              if (Math.abs(sound.currentTime - offset) > 0.2) {
                try { sound.currentTime = offset; } catch {}
              }
              if (sound.paused) sound.play().catch(() => {});
            } else if (!sound.paused) {
              sound.pause();
            }
          });

          if (timelineTime < visualDuration) {
            drawTimelineFrame(canvas, timelineTime, mediaById, timelineClips);
            if (watermarkActive) {
              const watermarkContext = canvas.getContext('2d');
              if (watermarkContext) {
                watermarkContext.save();
                watermarkContext.globalAlpha = 0.82;
                watermarkContext.fillStyle = '#ffffff';
                watermarkContext.shadowColor = 'rgba(0,0,0,0.9)';
                watermarkContext.shadowBlur = Math.max(4, canvas.width * 0.006);
                watermarkContext.font = '700 ' + Math.max(14, Math.round(canvas.width * 0.017)) + 'px Manrope, sans-serif';
                watermarkContext.textAlign = 'right';
                watermarkContext.textBaseline = 'bottom';
                watermarkContext.fillText('CREATIVE ENGINE', canvas.width - Math.round(canvas.width * 0.025), canvas.height - Math.round(canvas.height * 0.025));
                watermarkContext.restore();
              }
            }
            lastVisualContext?.drawImage(canvas, 0, 0, lastVisualFrame.width, lastVisualFrame.height);
          } else if (lastVisualContext) {
            const context = canvas.getContext('2d');
            context?.drawImage(lastVisualFrame, 0, 0, canvas.width, canvas.height);
          }
          if (manualFrameCapture) canvasTrack?.requestFrame?.();
          lastFrameCaptureAt = now;
          const percent = Math.min(100, Math.round((timelineTime / renderDuration) * 100));
          setExportProgress(percent);
          if (now - lastProgressAt > 900) {
            setExportMessage('Rendering timeline · ' + percent + '%');
            lastProgressAt = now;
          }
          if (timelineTime >= renderDuration) {
            if (manualFrameCapture) requestAnimationFrame(() => resolve());
            else resolve();
          } else {
            requestAnimationFrame(step);
          }
        };
        requestAnimationFrame(step);
      });

      await renderTimeline();
      mediaById.forEach(media => media.pause());
      if (musicElement) musicElement.pause();
      soundEffects.forEach(effect => soundRefs.current.get(effect.id)?.pause());
      if (recorder.state !== 'inactive') recorder.stop();
      if (exportStopRef.current) {
        if (recorderDone) await recorderDone;
        setExportMessage('Export cancelled · no video file was downloaded');
        return;
      }
      const blob = await recorderDone;
      if (exportStopRef.current) {
        setExportMessage('Export cancelled · no video file was downloaded');
        return;
      }
      if (!blob || !blob.size) throw new Error('The renderer produced an empty video file.');

      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = (projectName.trim() || 'creative-engine-edit').replace(/[^a-z0-9-_ ]/gi, '') + '.' + fileExtension;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      let nextExportCount = exportUsageCount + 1;
      if (accountUser) {
        try { localStorage.setItem(pendingKey, exportId); } catch { /* Still attempt server settlement when browser storage is unavailable. */ }
        try {
          const usage = await api.post('/api/exports/complete', { exportId });
          nextExportCount = Math.max(0, Number((usage.data as { count?: number }).count || nextExportCount));
          exportReserved = false;
          try { localStorage.removeItem(pendingKey); } catch { /* The server receipt makes a later retry harmless. */ }
        } catch {
          completionPending = true;
          try { localStorage.setItem(pendingKey, exportId); } catch { /* The reservation will expire if this browser cannot persist a retry token. */ }
          try { localStorage.setItem(accountCountKey, String(nextExportCount)); } catch { /* Local storage may be unavailable. */ }
          setExportMessage('Video downloaded. Account export usage is syncing; keep this account signed in and it will reconcile on your next visit.');
        }
      } else {
        try { localStorage.setItem('ce-export-count:guest', String(nextExportCount)); } catch { /* Local storage may be unavailable. */ }
      }
      try { localStorage.setItem(accountCountKey, String(nextExportCount)); } catch { /* Local storage may be unavailable. */ }
      setCompletedExports(nextExportCount);
      setExportProgress(100);
      if (!accountUser || !completionPending) {
        setExportMessage('Export complete · ' + outputFormat + ' video downloaded' + (watermarkActive ? ' · Creative Engine watermark added' : premiumExport ? ' · Premium clean export' : ' · clean export ' + nextExportCount + ' of 3'));
      }
    } catch (error) {
      if (accountUser && exportReserved) {
        try { await api.post('/api/exports/release', { exportId }); } catch { /* The reservation expires automatically if release cannot reach the server. */ }
        exportReserved = false;
      }
      const wasCancelled = exportStopRef.current || (error instanceof Error && error.message === 'EXPORT_CANCELLED');
      exportStopRef.current = true;
      if (recorder && recorder.state !== 'inactive') {
        try { recorder.stop(); } catch {}
      }
      if (recorderDone) {
        try { await recorderDone; } catch {}
      }
      setExportMessage(wasCancelled ? 'Export cancelled · no video file was downloaded' : (error instanceof Error ? error.message : 'Export failed.'));
    } finally {
      if (accountUser && exportReserved && !completionPending) {
        try { await api.post('/api/exports/release', { exportId }); } catch { /* The reservation expires automatically if release cannot reach the server. */ }
        exportReserved = false;
      }
      exportCancelWaitRef.current = null;
      connectedGains.forEach(gain => {
        if (mixDestination) gain.disconnect(mixDestination);
      });
      mixDestination?.stream.getTracks().forEach(track => track.stop());
      canvasStream.getTracks().forEach(track => track.stop());
      mediaById.forEach(media => {
        media.pause();
        media.removeAttribute('src');
        media.load();
      });
      setExporting(false);
      exportInFlightRef.current = false;
      canvas.width = originalCanvasWidth;
      canvas.height = originalCanvasHeight;
      setPlaying(false);
      videoRef.current?.pause();
      if (audioRef.current) audioRef.current.pause();
      soundEffects.forEach(effect => soundRefs.current.get(effect.id)?.pause());
    }
  };

  const total = clips.reduce((end, clip) => {
    const extent = (clip.timelineStart || 0) + Math.max(0, clip.end - clip.start);
    return Number.isFinite(extent) ? Math.max(end, extent) : end;
  }, 0);
  const timelineCandidates = [
    total,
    ...photoClips.map(photo => photo.timelineStart + photo.duration),
    ...captionClips.map(caption => caption.end),
    ...soundEffects.map(effect => effect.start + effect.duration),
    ...(titleEnabled ? [titleStart + titleDuration] : []),
  ].filter(value => Number.isFinite(value) && value >= 0);
  const timelineExtent = Math.max(0, ...timelineCandidates);
  const timelineContentWidth = Math.max(900, timelineExtent * TIMELINE_PIXELS_PER_SECOND * timelineScale);
  const rulerEnd = Math.ceil(timelineContentWidth / (TIMELINE_PIXELS_PER_SECOND * timelineScale));
  const rulerStep = rulerEnd > 120 ? Math.max(10, Math.ceil(rulerEnd / 1000 / 10) * 10) : rulerEnd > 30 ? 5 : rulerEnd > 15 ? 2 : 1;
  const rulerTickCount = Number.isFinite(rulerEnd) ? Math.min(1001, Math.max(1, Math.floor(rulerEnd / rulerStep) + 1)) : 1;
  const exportDurationEstimate = Math.max(0, ...clips.map(clip => (clip.timelineStart || 0) + Math.max(0, clip.end - clip.start) / Math.max(0.25, speed)), ...photoClips.map(photo => photo.timelineStart + photo.duration), ...captionClips.map(caption => caption.end), ...soundEffects.map(effect => effect.start + effect.duration), ...(titleEnabled ? [titleStart + titleDuration] : []));
  const startTimelineDrag = (event: React.PointerEvent<HTMLElement>, clip: Clip, mode: 'move' | 'trim-start' | 'trim-end', index: number) => {
    event.stopPropagation();
    timelineDragRef.current = {
      id: clip.id,
      pointerId: event.pointerId,
      originX: event.clientX,
      originStart: clip.start,
      originEnd: clip.end,
      originTimelineStart: clip.timelineStart || 0,
      mode,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    selectClip(index);
  };
  const jump = (time: number) => {
    if (videoRef.current && current) {
      const t = Math.max(current.start, Math.min(current.end, time));
      videoRef.current.currentTime = t;
      setPlayhead(t);
    }
  };

  useEffect(() => {
    const handleEditorShortcuts = (event: KeyboardEvent) => {
      if (homeScreen || overlay || pickerOpen || exportSettingsOpen || aiOpen || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, button, a, [contenteditable="true"], [role="button"]')) return;

      const key = event.key.toLowerCase();
      const modifier = event.ctrlKey || event.metaKey;

      if (modifier && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redoEdit();
        else undoEdit();
        return;
      }
      if (modifier && key === 'y') {
        event.preventDefault();
        redoEdit();
        return;
      }
      if (modifier && key === 'd' && current) {
        event.preventDefault();
        duplicateClip();
        return;
      }
      if (event.code === 'Space' && current) {
        event.preventDefault();
        void togglePlay();
        return;
      }
      if ((key === 'delete' || key === 'backspace') && current) {
        event.preventDefault();
        deleteClip();
        return;
      }
      if (key === 's' && current) {
        event.preventDefault();
        splitClip();
        return;
      }
      if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && current) {
        event.preventDefault();
        const step = event.shiftKey ? 1 : 0.1;
        jump(playhead + (event.key === 'ArrowLeft' ? -step : step));
      }
    };

    window.addEventListener('keydown', handleEditorShortcuts);
    return () => window.removeEventListener('keydown', handleEditorShortcuts);
  }, [homeScreen, overlay, pickerOpen, exportSettingsOpen, aiOpen, current, playing, playhead]);

  const panels: { id: ToolTab; label: string; icon: React.ElementType }[] = [
    { id: 'media', label: 'Media', icon: FolderOpen },
    { id: 'audio', label: 'Audio', icon: Music2 },
    { id: 'text', label: 'Text', icon: Type },
    { id: 'templates', label: 'Templates', icon: Clapperboard },
    { id: 'effects', label: 'Effects', icon: Sparkles },
  ];

  const openPhotoEditor = () => {
    setHomeScreen(false);
    window.setTimeout(() => photoFileRef.current?.click(), 180);
  };

  const homeTools = [
    { name: 'AI editor', icon: Sparkles, action: () => { setHomeScreen(false); setAiOpen(true); } },
    { name: 'Photo editor', icon: ImageIcon, action: openPhotoEditor },
    { name: 'Cover maker', icon: Crop, action: () => { setHomeScreen(false); setTitleEnabled(true); setTab('text'); } },
    { name: deviceMode === 'phone' ? 'Video editor' : 'Desktop editor', icon: Clapperboard, action: () => setHomeScreen(false) },
    { name: 'All tools', icon: LayoutGrid, action: () => { setSearchOpen(true); setHomeSearch(''); } },
  ];
  const filteredHomeTools = homeTools.filter(tool =>
    tool.name.toLowerCase().includes(homeSearch.toLowerCase())
  );

  const loadProviderVoices = async () => {
    setProviderVoiceLoading(true);
    setProviderMediaError('');
    try {
      const response = await api.get('/api/providers/elevenlabs/voices');
      const data = response.data as { ok?: boolean; voices?: Array<{ voice_id: string; name: string }> };
      if (!data.ok || !data.voices?.length) throw new Error('No available voices were returned by ElevenLabs.');
      setProviderVoices(data.voices);
      setProviderVoiceId(current => current || data.voices![0].voice_id);
    } catch (err) {
      setProviderMediaError(err instanceof Error ? err.message : 'Could not load ElevenLabs voices.');
    } finally {
      setProviderVoiceLoading(false);
    }
  };

  const startRunwayVideo = async () => {
    if (!aiLabPrompt.trim()) return;
    setProviderMediaBusy(true);
    setProviderMediaError('');
    setProviderMediaUrl('');
    setProviderMediaType(null);
    setProviderTaskStatus('Submitting to Runway…');
    setProviderTaskId('');
    try {
      const response = await api.post('/api/motion/generate', { prompt: aiLabPrompt, durationSeconds: providerDuration });
      const data = response.data as { ok?: boolean; taskId?: string; status?: string; message?: string };
      if (!data.ok || !data.taskId) throw new Error(data.message || 'Runway did not return a task ID.');
      setProviderTaskId(data.taskId);
      setProviderTaskStatus('Processing · task ' + data.taskId);
    } catch (err) {
      setProviderMediaError(err instanceof Error ? err.message : 'Runway could not start the video task.');
      setProviderTaskStatus('');
    } finally {
      setProviderMediaBusy(false);
    }
  };

  const startRunwayImageVideo = async () => {
    if (!aiLabPrompt.trim() || !runwayImageFile) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(runwayImageFile.type) || runwayImageFile.size > 5 * 1024 * 1024) {
      setProviderMediaError('Choose a PNG, JPEG or WebP image no larger than 5 MB.');
      return;
    }
    setProviderMediaBusy(true);
    setProviderMediaError('');
    setProviderMediaUrl('');
    setProviderMediaType(null);
    setProviderTaskStatus('Preparing image for Runway…');
    setProviderTaskId('');
    try {
      const portable = await fileToPortable(runwayImageFile);
      if (!portable?.dataUrl) throw new Error('The selected image could not be read.');
      const response = await api.post('/api/motion/image-to-video', {
        prompt: aiLabPrompt,
        imageDataUrl: portable.dataUrl,
        filename: runwayImageFile.name,
        durationSeconds: providerDuration,
      });
      const data = response.data as { ok?: boolean; taskId?: string; status?: string; message?: string };
      if (!data.ok || !data.taskId) throw new Error(data.message || 'Runway did not return an image-to-video task ID.');
      setProviderTaskId(data.taskId);
      setProviderTaskStatus('Processing · task ' + data.taskId);
    } catch (err) {
      setProviderMediaError(err instanceof Error ? err.message : 'Runway could not start image-to-video.');
      setProviderTaskStatus('');
    } finally {
      setProviderMediaBusy(false);
    }
  };

  const checkRunwayVideo = async () => {
    if (!providerTaskId) return;
    setProviderMediaBusy(true);
    setProviderMediaError('');
    try {
      const response = await api.get('/api/motion/task/' + encodeURIComponent(providerTaskId));
      const data = response.data as { ok?: boolean; status?: string; videoUrl?: string; filename?: string; message?: string };
      if (!data.ok) throw new Error(data.message || 'Could not check the Runway task.');
      setProviderTaskStatus(data.status || 'processing');
      if (data.status === 'completed' && data.videoUrl) {
        setProviderMediaUrl(data.videoUrl);
        setProviderMediaName(data.filename || 'creative-engine-generated-video.mp4');
        setProviderMediaType('video');
      } else if (data.status === 'failed' || data.status === 'cancelled') {
        setProviderMediaError('Runway did not complete this video. Check the provider account before starting another generation.');
      }
    } catch (err) {
      setProviderMediaError(err instanceof Error ? err.message : 'Could not check the Runway task.');
    } finally {
      setProviderMediaBusy(false);
    }
  };

  useEffect(() => {
    if (!providerTaskId) return;
    let active = true;
    let timer: number | undefined;

    const pollTask = async () => {
      if (!active) return;
      try {
        const response = await api.get('/api/motion/task/' + encodeURIComponent(providerTaskId));
        const data = response.data as { ok?: boolean; status?: string; videoUrl?: string; filename?: string; message?: string };
        if (!data.ok) throw new Error(data.message || 'Could not check the Runway task.');
        if (!active) return;
        setProviderMediaError('');

        if (data.status === 'completed' && data.videoUrl) {
          setProviderTaskStatus('Completed · ready to import');
          setProviderMediaUrl(data.videoUrl);
          setProviderMediaName(data.filename || 'creative-engine-generated-video.mp4');
          setProviderMediaType('video');
          return;
        }

        if (data.status === 'failed' || data.status === 'cancelled') {
          setProviderTaskStatus('Generation failed');
          setProviderMediaError(data.message || 'Runway did not complete this video. Check the provider account before trying again.');
          return;
        }

        setProviderTaskStatus('Processing · ' + (data.status || 'waiting'));
        timer = window.setTimeout(pollTask, 6500 + Math.floor(Math.random() * 1200));
      } catch (err) {
        if (!active) return;
        setProviderMediaError(err instanceof Error ? err.message : 'Could not check the Runway task. Retrying automatically.');
        timer = window.setTimeout(pollTask, 9000);
      }
    };

    timer = window.setTimeout(pollTask, 6500);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [providerTaskId]);

  const generateElevenLabsAsset = async (kind: 'speech' | 'sound-effects') => {
    if (!aiLabPrompt.trim()) return;
    if (kind === 'speech' && !providerVoiceId) {
      setProviderMediaError('Load and choose a voice first.');
      return;
    }
    setProviderMediaBusy(true);
    setProviderMediaError('');
    setProviderMediaUrl('');
    setProviderMediaType(null);
    try {
      const response = kind === 'speech'
        ? await api.post('/api/providers/elevenlabs/speech', { text: aiLabPrompt, voiceId: providerVoiceId })
        : await api.post('/api/providers/elevenlabs/sound-effects', { text: aiLabPrompt, durationSeconds: providerDuration });
      const data = response.data as { ok?: boolean; audioUrl?: string; filename?: string; message?: string; provider?: string; fallbackUsed?: boolean };
      if (!data.ok || !data.audioUrl) throw new Error(data.message || 'The provider did not return an audio file.');
      setProviderMediaUrl(data.audioUrl);
      setProviderMediaName(data.filename || (kind === 'speech' ? 'creative-engine-narration.mp3' : 'creative-engine-sound-effect.mp3'));
      setProviderMediaType('audio');
      setProviderTaskStatus(kind === 'speech' ? 'Completed · ' + (data.provider || 'voice provider') + (data.fallbackUsed ? ' backup used' : '') + ' · saved to Creative Engine assets' : 'Completed · saved to Creative Engine assets');
    } catch (err) {
      setProviderMediaError(err instanceof Error ? err.message : 'ElevenLabs could not generate this audio.');
    } finally {
      setProviderMediaBusy(false);
    }
  };

  const generateElevenLabsMusic = async () => {
    if (!aiLabPrompt.trim()) return;
    setProviderMediaBusy(true);
    setProviderMediaError('');
    setProviderMediaUrl('');
    setProviderMediaType(null);
    setProviderTaskStatus('Composing music with ElevenLabs Music v2.5…');
    try {
      const response = await api.post('/api/providers/elevenlabs/music', {
        prompt: aiLabPrompt,
        durationSeconds: musicDurationSeconds,
        instrumental: musicInstrumental,
      });
      const data = response.data as { ok?: boolean; audioUrl?: string; filename?: string; message?: string; provider?: string; fallbackUsed?: boolean; jobId?: string };
      if (!data.ok || !data.audioUrl) throw new Error(data.message || 'ElevenLabs did not return a music file.');
      setProviderMediaUrl(data.audioUrl);
      setProviderMediaName(data.filename || 'creative-engine-music.mp3');
      setProviderMediaType('audio');
      setProviderTaskStatus('Completed · ' + (data.provider || 'music provider') + ' · job ' + (data.jobId || 'saved') + ' · music saved to Creative Engine assets');
    } catch (err) {
      setProviderMediaError(err instanceof Error ? err.message : 'ElevenLabs Music could not compose this track.');
      setProviderTaskStatus('');
    } finally {
      setProviderMediaBusy(false);
    }
  };

  const importProviderAsset = async () => {
    if (!providerMediaUrl || !providerMediaType) return;
    setProviderMediaBusy(true);
    setProviderMediaError('');
    try {
      const response = await fetch(providerMediaUrl);
      if (!response.ok) throw new Error('The saved media could not be downloaded for import.');
      const blob = await response.blob();
      const file = new File([blob], providerMediaName || (providerMediaType === 'video' ? 'generated-video.mp4' : 'generated-audio.mp3'), { type: blob.type || (providerMediaType === 'video' ? 'video/mp4' : 'audio/mpeg') });
      if (providerMediaType === 'video') {
        setHomeScreen(false);
        addFiles([file]);
      } else if (aiLabMode === 'audio' && providerAudioMode === 'music') {
        addMusic(file);
        setHomeScreen(false);
        setTab('audio');
        notify('Generated music added as the project soundtrack.');
      } else {
        const estimatedDuration = aiLabMode === 'voice' ? Math.max(1, aiLabPrompt.length / 15) : providerDuration;
        setSoundEffects(old => [...old, { id: crypto.randomUUID(), name: file.name, url: URL.createObjectURL(file), duration: estimatedDuration, start: previewTimelineTime, volume: 0.85, fadeIn: 0, fadeOut: 0 }]);
        setHomeScreen(false);
        setTab('audio');
        notify('Generated audio imported to the timeline.');
      }
    } catch (err) {
      setProviderMediaError(err instanceof Error ? err.message : 'Could not import generated media.');
    } finally {
      setProviderMediaBusy(false);
    }
  };

  return homeScreen ? (
    <div className="home-shell" data-theme={themeMode}>
      {renderAccountAuthDialog()}
      <header className="home-topbar">
        <div className="home-pro" aria-label="Creative Engine workspace">
          <Sparkles size={17} />
          <b>Creative Engine</b>
        </div>
        {searchOpen && (
          <input
            className="home-search-input"
            value={homeSearch}
            onChange={e => setHomeSearch(e.target.value)}
            placeholder="Search tools"
            aria-label="Search tools"
            autoFocus
          />
        )}
        <button className="theme-toggle" onClick={toggleTheme} aria-label={`Switch to ${themeMode === 'dark' ? 'light' : 'dark'} mode`} title={`Switch to ${themeMode === 'dark' ? 'light' : 'dark'} mode`}>
          {themeMode === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          <span>{themeMode === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
        <button
          className="home-search"
          aria-label="Search tools"
          onClick={() => {
            setSearchOpen(v => !v);            setHomeSearch('');
          }}
        >
          <Search size={27} />
        </button>
      </header>
      <main className="home-content">
        {homeTab === 'edit' && (
          <>
            <section className="home-hero">
              <button
                className="home-hero-main"
                onClick={() => setHomeScreen(false)}
              >
                <span className="home-hero-icon">
                  <Plus size={25} />
                </span>
                <b>New video</b>
                <small>Start editing from your device</small>
              </button>
              <button
                className="home-hero-photo"
                onClick={openPhotoEditor}
              >
                <span className="home-free-tag">Free photo edit</span>
                <ImageIcon size={28} />
                <b>Edit photo</b>
              </button>
            </section>
            <section className="home-tools" aria-label="Creative tools">
              {filteredHomeTools.map(tool => (
                <button
                  className="home-tool"
                  key={tool.name}
                  onClick={tool.action}
                >
                  <span>
                    <tool.icon size={27} />
                  </span>
                  <b>{tool.name}</b>
                </button>
              ))}
              {!filteredHomeTools.length && (
                <p className="home-no-results">No tools match that search.</p>
              )}
            </section>
            <section className="home-projects">
              <div className="home-section-head">
                <h2>Projects</h2>
                <span className="home-space" title="Projects are saved in this browser">
                  <Cloud size={17} /> On this device
                </span>
              </div>
              {clips.length > 0 ? (
                <button
                  className="home-project-card"
                  onClick={() => setHomeScreen(false)}
                >
                  <span className="home-project-thumb">
                    <Video size={25} />
                  </span>
                  <span>
                    <b>{projectName || 'Untitled project'}</b>
                    <small>
                      {clips.length} video clip{clips.length === 1 ? '' : 's'} ·
                      Saved on this device
                    </small>
                  </span>
                  <ChevronRight size={20} />
                </button>
              ) : (
                <div className="home-empty-projects">
                  <span className="home-empty-icon">
                    <Clapperboard size={43} />
                    <Scissors size={24} />
                  </span>
                  <p>Your projects will appear here.</p>
                  <b>Start creating now.</b>
                </div>
              )}
            </section>
          </>
        )}
        {homeTab === 'projects' && (
          <section className="home-placeholder cloud-projects-page">
            <FolderOpen size={35} />
            <h2>Your projects</h2>
            <div className="cloud-account-card">
              <div><b>{accountLoading ? 'Restoring account…' : accountUser ? (accountUser.name || accountUser.email || 'Signed in') : 'Save projects across devices'}</b><small>{accountUser ? accountUser.email || 'Creative Engine account connected' : 'Create an account or sign in with email to use private cloud projects.'}</small></div>
              {accountUser ? <button className="provider-refresh" onClick={() => void signOutAccount()}>Sign out</button> : <button className="provider-learn-button" disabled={accountLoading} onClick={() => void startAccountSignIn()}>Sign in</button>}
            </div>
            {accountUser && !accountUser.emailVerified && <div className="cloud-current-project"><b>Email address not verified</b><span>Verify your email to make account recovery easier.</span><button className="provider-learn-button" disabled={emailVerificationBusy} onClick={() => void resendEmailVerification()}>{emailVerificationBusy ? 'Sending…' : 'Resend verification email'}</button>{emailVerificationMessage && <small>{emailVerificationMessage}</small>}</div>}
            {accountError && <div className="ai-lab-error" role="alert">{accountError}</div>}
            {cloudProjectError && <div className="ai-lab-error" role="alert">{cloudProjectError}</div>}
            {cloudSaveRetryAvailable && activeCloudProjectId && !cloudProjectConflictId && <div className="cloud-current-project"><b>Cloud save can be retried</b><span>Your editor still has its local copy. Retry updates the same cloud project; it will not create a second project.</span><button className="provider-learn-button" disabled={cloudProjectBusy} onClick={() => void saveCloudProject()}>{cloudProjectBusy ? 'Retrying…' : 'Retry cloud save'}</button></div>}
            {cloudHistoryWarning && <div className="cloud-current-project"><b>Recovery snapshot needs attention</b><span>The project content was saved or restored, but its newest recovery point was not recorded. Try saving again when your connection is stable.</span></div>}
            {cloudCleanupWarning && <div className="cloud-current-project"><b>Cloud storage cleanup pending</b><span>Your latest project revision is safe and active. An older unused cloud file could not be removed yet; this does not affect the current project.</span></div>}
            {cloudProjectConflictId && <div className="cloud-current-project"><b>Newer cloud version available</b><span>Your editor is based on an older save. Load the latest cloud copy before making more cloud updates. Your local autosave remains separate.</span><button className="provider-learn-button" disabled={cloudProjectBusy} onClick={() => void openCloudProject(cloudProjectConflictId)}>Load latest cloud copy</button></div>}
            {clips.length || photoClips.length ? <div className="cloud-current-project"><b>Open editor project</b><span>{projectName} · {clips.length} video clips · {photoClips.length} photos</span><button className="provider-learn-button" onClick={() => setHomeScreen(false)}>Continue editing</button><button className="provider-refresh" disabled={!accountUser || cloudProjectBusy} onClick={() => void saveCloudProject()}>{cloudProjectBusy ? 'Saving…' : activeCloudProjectId ? 'Update cloud save' : 'Save to cloud'}</button></div> : null}
            <div className="cloud-project-list-head"><b>Cloud projects</b><button className="provider-refresh" onClick={() => void refreshCloudProjects()} disabled={!accountUser || cloudProjectsLoading}><RefreshCw size={14} className={cloudProjectsLoading ? 'spin' : ''} /> Refresh</button></div>
            {!accountUser ? <p>Sign in to see projects saved to your account. Local projects remain on this device.</p> : cloudProjectsLoading ? <p>Loading your cloud projects…</p> : cloudProjects.length ? <div className="provider-group-list">{cloudProjects.map(project => <div className="provider-row cloud-project-row" key={project.id}><b>{project.name}</b><small>{project.updatedAt ? new Date(project.updatedAt).toLocaleString() : 'Date unavailable'} · {(project.sizeBytes / 1024 / 1024).toFixed(2)} MB</small><div><button className="provider-refresh" disabled={cloudProjectBusy} onClick={() => void openCloudProject(project.id)}>Open</button><button className="provider-refresh" disabled={!accountUser || cloudProjectHistoryLoading === project.id} onClick={() => cloudProjectHistoryOpen === project.id ? setCloudProjectHistoryOpen('') : void loadCloudProjectHistory(project.id)}>{cloudProjectHistoryLoading === project.id ? 'Loading…' : cloudProjectHistoryOpen === project.id ? 'Hide history' : 'History'}</button><button className="provider-refresh" disabled={cloudProjectBusy} onClick={() => void deleteCloudProject(project.id)}>Delete</button></div>{cloudProjectHistoryOpen === project.id && <div className="cloud-version-list">{(cloudProjectHistory[project.id] || []).length ? (cloudProjectHistory[project.id] || []).map(version => <div className="cloud-version-row" key={version.id}><span><b>{version.reason === 'restore' ? 'Restored version' : 'Saved version'}</b><small>{version.available === false ? 'Backup unavailable or damaged · ' : ''}{version.createdAt ? new Date(version.createdAt).toLocaleString() : 'Date unavailable'} · {(version.sizeBytes / 1024 / 1024).toFixed(2)} MB</small></span><button className="provider-refresh" disabled={cloudProjectBusy || version.available === false} onClick={() => void restoreCloudProjectVersion(project.id, version.id)}>{version.available === false ? 'Unavailable' : 'Restore'}</button></div>) : <small>No saved versions yet. The next cloud save will create a recovery point.</small>}</div>}</div>)}</div> : <p>{cloudProjectBusy ? 'Working…' : 'No cloud projects yet. Save an editor project to see it here.'}</p>}
            <p className="provider-status-footnote">Cloud saves are private to your signed-in account. Current limit: 4.5 MB per project; larger media projects can still be exported as portable .ceproject files. Local autosave continues independently.</p>
            <button onClick={() => setHomeTab('edit')}>Back to Edit</button>
          </section>
        )}
        {homeTab === 'team' && (
          <section className="team-page">
            <div className="ai-lab-heading">
              <span className="ai-lab-kicker"><Users size={14} /> CREATIVE ENGINE · TEAM WORKSPACE</span>
              <h1>Create together.</h1>
              <p>Invite teammates, keep a shared project board and track work in one place.</p>
            </div>
            {!accountUser ? (
              <div className="cloud-account-card">
                <div><b>Sign in to access your team</b><small>Team workspaces are available to invited Creative Engine members.</small></div>
                <button className="provider-learn-button" disabled={accountLoading} onClick={() => void startAccountSignIn()}>Sign in</button>
              </div>
            ) : (
              <>
                {pendingInviteCode && (
                  <div className="commercial-status team-invite-banner">
                    <span className="commercial-status-icon"><Users size={19} /></span>
                    <div><b>You've been invited to Creative Engine</b><span>Sign in with the email address that received the invitation, then accept to join the shared workspace.</span></div>
                    <button className="provider-learn-button" disabled={teamBusy} onClick={() => void joinTeamInvite()}>{teamBusy ? 'Joining…' : 'Accept invitation'}</button>
                  </div>
                )}
                {teamError && <div className="ai-lab-error" role="alert">{teamError.includes('role_required') || teamError.includes('403') ? 'This account has not joined the team yet. Ask a workspace owner to invite this email address.' : teamError}</div>}
                {teamInviteFeedback && <div className="cloud-current-project"><b>{teamInviteFeedback}</b>{teamInviteUrl && <div className="team-invite-link"><span>{teamInviteUrl}</span><button className="provider-refresh" onClick={() => { void navigator.clipboard?.writeText(teamInviteUrl); }}>Copy link</button></div>}</div>}
                {teamLoading ? <p>Loading your shared workspace…</p> : teamData ? (
                  <>
                    <div className="team-summary-row">
                      <div><span className="ai-lab-kicker">YOUR ROLE</span><b>{teamData.role?.role || 'Member'}</b></div>
                      <div><span className="ai-lab-kicker">TEAM MEMBERS</span><b>{teamData.members.length}</b></div>
                      <button className="provider-refresh" disabled={teamLoading || teamBusy} onClick={() => void refreshTeamWorkspace()}><RefreshCw size={14} /> Refresh</button>
                    </div>
                    <section className="commercial-panel team-panel">
                      <div><span className="ai-lab-kicker">SHARED WORKSPACE</span><h2>Creative Engine Studio</h2><p>Shared project planning and team membership. Members can create and update project cards; workspace owners and admins can invite teammates.</p></div>
                    </section>
                    {(teamData.role?.role === 'owner' || teamData.role?.role === 'admin') && (
                      <section className="commercial-panel team-panel">
                        <div><span className="ai-lab-kicker">INVITE A TEAMMATE</span><h2>Bring your team in</h2><p>Invitations are sent by email and expire after the platform's invitation period.</p></div>
                        <div className="team-invite-controls"><input type="email" value={teamInviteEmail} onChange={event => setTeamInviteEmail(event.target.value)} placeholder="teammate@example.com" aria-label="Teammate email" /><button className="provider-learn-button" disabled={teamBusy || !teamInviteEmail.trim()} onClick={() => void inviteTeamMember()}>{teamBusy ? 'Working…' : 'Send invite'}</button></div>
                      </section>
                    )}
                    <section className="team-members-panel">
                      <div className="home-section-head"><h2>Members</h2><span>{teamData.members.length} people</span></div>
                      <div className="team-member-list">{teamData.members.map(member => <div className="team-member-row" key={member.userId}><span className="team-member-avatar"><Users size={16} /></span><span><b>{member.name || member.email || 'Team member'}</b><small>{member.email || 'Email not available'}</small></span><span className="team-role-chip">{member.role}</span></div>)}</div>
                    </section>
                    <section className="team-members-panel">
                      <div className="home-section-head"><h2>Shared projects</h2><span>{teamData.projects.length} projects</span></div>
                      <div className="team-create-project">
                        <input value={teamProjectName} onChange={event => setTeamProjectName(event.target.value)} placeholder="Project name" aria-label="Shared project name" />
                        <input value={teamProjectDescription} onChange={event => setTeamProjectDescription(event.target.value)} placeholder="Short description (optional)" aria-label="Shared project description" />
                        <button className="provider-learn-button" disabled={teamBusy || !teamProjectName.trim()} onClick={() => void createTeamProject()}><Plus size={15} /> Add shared project</button>
                      </div>
                      {teamData.projects.length ? <div className="team-project-list">{teamData.projects.map(project => <article className="team-project-card" key={project.id}><div><b>{project.name}</b><p>{project.description || 'No description yet.'}</p><small>Updated {project.updatedAt ? new Date(project.updatedAt).toLocaleString() : 'recently'}</small></div><label>Status<select value={project.status} disabled={teamBusy} onChange={event => void updateTeamProjectStatus(project.id, event.target.value, project.updatedAt)}><option>Planning</option><option>In progress</option><option>Review</option><option>Complete</option></select></label></article>)}</div> : <p className="team-empty">No shared projects yet. Create the first project for your team.</p>}
                    </section>
                    <p className="provider-status-footnote">This first version is a shared planning workspace with member roles and project status updates. Live simultaneous editing of the video timeline is not enabled yet.</p>
                  </>
                ) : !teamLoading && <div className="cloud-current-project"><b>Team access required</b><span>Ask the Creative Engine workspace owner to invite your signed-in email address.</span></div>}
              </>
            )}
          </section>
        )}
        {homeTab === 'plans' && (
          <section className="commercial-page">
            <div className="ai-lab-heading">
              <span className="ai-lab-kicker"><LockKeyhole size={14} /> CREATIVE ENGINE · COMMERCIAL PREVIEW</span>
              <h1>Choose how you create.</h1>
              <p>Manual editing remains free. Paid plans are being connected through Paystack test mode first; each successful purchase currently grants 30 days of access and must be renewed manually. Automatic recurring billing is not active.</p>
            </div>
            <div className="commercial-status">
              <span className="commercial-status-icon"><LockKeyhole size={19} /></span>
              <div>
                <b>'Billing is disabled in this independent build'</b>
                <span>'No checkout or payment verification is available here. No payments can be started or applied while the migration is in progress.'</span>
              </div>
              <button className="provider-refresh" onClick={() => {
                setBillingMessage('');
                Promise.all([api.get('/api/billing/status'), api.get('/api/billing/me'), api.get('/api/credits/me')])
                  .then(([status, account, wallet]) => {
                    setBillingStatus(status.data);
                    setBillingAccount(account.data);
                    setCreditLedger(Array.isArray(wallet.data?.entries) ? wallet.data.entries : []);
                  })
                  .catch(() => setBillingMessage('Could not refresh billing information.'));
              }} disabled={billingBusy}>Refresh status</button>
            </div>
            {billingMessage && <p className="provider-status-footnote">{billingMessage}</p>}
            <section className="commercial-panel" aria-label="Account wallet and payment history">
              <div>
                <span className="ai-lab-kicker">YOUR ACCOUNT</span>
                <h2>Wallet & payment history</h2>
                <p>Credit purchases and deductions remain disabled until provider costs and credit prices are verified.</p>
              </div>
              <div className="commercial-plan-grid">
                <article className="commercial-plan-card">
                  <span className="commercial-plan-label">CREDIT BALANCE</span>
                  <div className="commercial-price">{billingAccount?.credits?.balance ?? 0}</div>
                  <p>Credits in your wallet</p>
                </article>
                <article className="commercial-plan-card">
                  <span className="commercial-plan-label">RESERVED</span>
                  <div className="commercial-price">{billingAccount?.credits?.held ?? 0}</div>
                  <p>Credits held for active work</p>
                </article>
                <article className="commercial-plan-card">
                  <span className="commercial-plan-label">CURRENT PLAN</span>
                  <div className="commercial-price" style={{ textTransform: 'capitalize' }}>{billingAccount?.plan?.id || 'Free'}</div>
                  <p>{billingAccount?.plan?.status === 'active' && billingAccount.plan.validUntil
                    ? 'Active until ' + new Date(billingAccount.plan.validUntil).toLocaleDateString()
                    : 'Free access'}</p>
                </article>
              </div>
              <div className="commercial-principles">
                <h3>Recent payments</h3>
                {billingAccount?.payments?.length ? (
                  <div className="team-member-list">
                    {billingAccount.payments.map(payment => (
                      <div className="team-member-row" key={payment.reference}>
                        <span><b>{payment.planId.charAt(0).toUpperCase() + payment.planId.slice(1)}</b><small>{new Date(payment.createdAt).toLocaleString()}</small></span>
                        <span className="team-role-chip">₦{(payment.amountKobo / 100).toLocaleString()} · {payment.status}</span>
                      </div>
                    ))}
                  </div>
                ) : <p>No payment records yet.</p>}
              </div>
              <div className="commercial-principles">
                <h3>Credit activity</h3>
                {creditLedger.length ? (
                  <div className="team-member-list">
                    {creditLedger.map(entry => (
                      <div className="team-member-row" key={entry.id}>
                        <span><b>{entry.description}</b><small>{new Date(entry.createdAt).toLocaleString()}</small></span>
                        <span className="team-role-chip">{entry.amount > 0 ? '+' : ''}{entry.amount} · {entry.status}</span>
                      </div>
                    ))}
                  </div>
                ) : <p>No credit activity yet. Manual editing and normal exports remain free.</p>}
              </div>
            </section>
            <div className="commercial-plan-grid">
              <article className="commercial-plan-card">
                <span className="commercial-plan-label">START HERE</span>
                <h3>Free</h3>
                <div className="commercial-price">₦0 <small>/ month</small></div>
                <p>Explore the editor and make projects without a subscription.</p>
                <ul><li>Full basic manual editor and local autosave</li><li>First 3 successful exports without watermark</li><li>After that, free exports include a small watermark</li><li>AI generation will use credits when billing is enabled</li></ul>
                <button className="provider-refresh" disabled>Free preview</button>
              </article>
              <article className="commercial-plan-card">
                <span className="commercial-plan-label">DRAFT TIER</span>
                <h3>Basic</h3>
                <div className="commercial-price">₦2,500 <small>/ month</small></div>
                <p>A proposed entry plan for people creating occasionally.</p>
                <ul><li>Watermark-free exports while the plan is active</li><li>More cloud storage and project history</li><li>Monthly AI credit allowance will be announced after provider-cost checks</li></ul>
                <button className="provider-refresh" onClick={() => startPlanCheckout('basic')} disabled={!accountUser || !billingStatus?.testKeysConfigured || billingBusy}>{billingBusy ? 'Please wait…' : 'Start test checkout'}</button>
              </article>
              <article className="commercial-plan-card featured">
                <span className="commercial-plan-label">DRAFT TIER</span>
                <h3>Creator</h3>
                <div className="commercial-price">₦6,500 <small>/ month</small></div>
                <p>A proposed plan for regular video and content creators.</p>
                <ul><li>Everything in Basic, including watermark-free exports while active</li><li>Higher cloud storage and project limits</li><li>Premium templates; AI credit allowance is not configured yet</li></ul>
                <button className="provider-refresh" onClick={() => startPlanCheckout('creator')} disabled={!accountUser || !billingStatus?.testKeysConfigured || billingBusy}>{billingBusy ? 'Please wait…' : 'Start test checkout'}</button>
              </article>
              <article className="commercial-plan-card">
                <span className="commercial-plan-label">DRAFT TIER</span>
                <h3>Studio</h3>
                <div className="commercial-price">₦13,000 <small>/ month</small></div>
                <p>A proposed plan for small teams and heavier creative work.</p>
                <ul><li>Everything in Creator, including watermark-free exports while active</li><li>Shared team workspace and member invitations</li><li>Brand kits and higher storage; AI credit allowance is not configured yet</li></ul>
                <button className="provider-refresh" onClick={() => startPlanCheckout('studio')} disabled={!accountUser || !billingStatus?.testKeysConfigured || billingBusy}>{billingBusy ? 'Please wait…' : 'Start test checkout'}</button>
              </article>
            </div>
            <section className="commercial-panel">
              <div><span className="ai-lab-kicker">OPTIONAL ADD-ON</span><h2>One-time AI credit packs</h2><p>Provider usage is billed by the connected AI services, not by Creative Engine in this migration build. Creative Engine credits and in-app purchases are disabled until provider costs and account controls are verified.</p></div>
              <span className="provider-state">Not configured</span>
            </section>
            <section className="commercial-panel commercial-principles">
              <div><span className="ai-lab-kicker">BILLING SAFETY RULES</span><h2>What will stay fair</h2></div>
              <ul>
                <li><b>Manual editing is always free.</b> Importing, trimming, arranging, saving locally and browser export do not consume AI credits.</li>
                <li><b>No charge for failed generation.</b> The future credit ledger will reserve credits, settle only after a completed result, refund failed jobs and prevent duplicate deductions.</li>
                <li><b>Clear estimates before AI work.</b> The app must show a reliable estimate before a request; provider costs are not currently available for every service.</li>
                <li><b>Secure payment setup.</b> Payment keys must stay on the backend, and live payments remain disabled until merchant verification and test-mode checks are complete.</li>
              </ul>
              <button className="provider-refresh" onClick={() => setHomeTab('settings')}>Review AI providers and activity</button>
            </section>
            <p className="provider-status-footnote">No real AI credit balance or payment ledger is active yet. The app does not collect payment details, start subscriptions, or charge users. Plan benefits and AI credit metering remain previews until merchant and provider-cost verification is complete.</p>
          </section>
        )}
        {homeTab === 'ai' && (
          <section className="ai-lab-page">
            <div className="ai-lab-heading">
              <span className="ai-lab-kicker"><Sparkles size={14} /> CREATIVE ENGINE · AI LAB</span>
              <h1>Make something new.</h1>
              <p>AI tools for creating assets and planning your next edit. Your normal editor remains available without AI calls.</p>
            </div>
            <div className="ai-lab-tabs" role="tablist" aria-label="AI tools">
              <button className={aiLabMode === 'autoedit' ? 'active' : ''} onClick={() => { setAiLabMode('autoedit'); setAiLabError(''); setAiLabResult(null); setAutoEditPlan(null); }} role="tab" aria-selected={aiLabMode === 'autoedit'}><Wand2 size={17} /> Auto Edit</button>
              <button className={aiLabMode === 'image' ? 'active' : ''} onClick={() => { setAiLabMode('image'); setAiLabError(''); setAiLabResult(null); }} role="tab" aria-selected={aiLabMode === 'image'}><ImageIcon size={17} /> Image</button>
              <button className={aiLabMode === 'plan' ? 'active' : ''} onClick={() => { setAiLabMode('plan'); setAiLabError(''); setAiLabResult(null); }} role="tab" aria-selected={aiLabMode === 'plan'}><Wand2 size={17} /> Plan</button>
              <button className={aiLabMode === 'storyboard' ? 'active' : ''} onClick={() => { setAiLabMode('storyboard'); setAiLabError(''); setAiLabResult(null); }} role="tab" aria-selected={aiLabMode === 'storyboard'}><Clapperboard size={17} /> Storyboard</button>
              <button className={aiLabMode === 'captions' ? 'active' : ''} onClick={() => { setAiLabMode('captions'); setAiLabError(''); setAiLabResult(null); }} role="tab" aria-selected={aiLabMode === 'captions'}><Captions size={17} /> Captions</button>
              <button className={aiLabMode === 'scene' ? 'active' : ''} onClick={() => { setAiLabMode('scene'); setAiLabError(''); setAiLabResult(null); }} role="tab" aria-selected={aiLabMode === 'scene'}><Layers3 size={17} /> 3D plan</button>
              <button className={aiLabMode === 'video' ? 'active' : ''} onClick={() => { setAiLabMode('video'); setAiLabError(''); setAiLabResult(null); }} role="tab" aria-selected={aiLabMode === 'video'}><Video size={17} /> Video</button>
              <button className={aiLabMode === 'voice' ? 'active' : ''} onClick={() => { setAiLabMode('voice'); setAiLabError(''); setAiLabResult(null); }} role="tab" aria-selected={aiLabMode === 'voice'}><AudioLines size={17} /> Voice</button>
              <button className={aiLabMode === 'audio' ? 'active' : ''} onClick={() => { setAiLabMode('audio'); setAiLabError(''); setAiLabResult(null); }} role="tab" aria-selected={aiLabMode === 'audio'}><Music2 size={17} /> Music & SFX</button>
            </div>
            {['video', 'voice', 'audio'].includes(aiLabMode) ? (
              <div className="ai-lab-provider-card provider-generator-card">
                <span className="ai-lab-tool-icon">{aiLabMode === 'video' ? <Video size={22} /> : aiLabMode === 'voice' ? <AudioLines size={22} /> : <Music2 size={22} />}</span>
                <div><b>{aiLabMode === 'video' ? 'Runway · ' + (runwayVideoMode === 'image' ? 'image-to-video' : 'text-to-video') : aiLabMode === 'voice' ? 'ElevenLabs · narration' : providerAudioMode === 'music' ? 'ElevenLabs Music · composition' : 'ElevenLabs · sound effects'}</b><span className="ai-lab-status">Connection status is shown in Settings · live generation must be tested before use is confirmed</span></div>
                <p>{aiLabMode === 'video' ? 'Create a video from a written prompt or animate a still image. Runway returns a task that you can check before importing the finished clip.' : aiLabMode === 'voice' ? 'Turn your script into an MP3 narration using a voice available to your ElevenLabs account.' : providerAudioMode === 'music' ? 'Compose an original soundtrack from a text prompt with ElevenLabs Music v2.5. Music API access is available only on eligible paid ElevenLabs plans.' : 'Create a short sound effect from a written description.'}</p>
                {aiLabMode === 'audio' && <div className="provider-voice-picker"><button className={providerAudioMode === 'sfx' ? 'provider-refresh selected' : 'provider-refresh'} onClick={() => { setProviderAudioMode('sfx'); setProviderMediaError(''); setProviderMediaUrl(''); }}>Sound effects</button><button className={providerAudioMode === 'music' ? 'provider-refresh selected' : 'provider-refresh'} onClick={() => { setProviderAudioMode('music'); setProviderMediaError(''); setProviderMediaUrl(''); }}>Music composition</button></div>}
                {aiLabMode === 'video' && <div className="provider-voice-picker"><button className={runwayVideoMode === 'text' ? 'provider-refresh selected' : 'provider-refresh'} onClick={() => { setRunwayVideoMode('text'); setProviderMediaError(''); }}>Text to video</button><button className={runwayVideoMode === 'image' ? 'provider-refresh selected' : 'provider-refresh'} onClick={() => { setRunwayVideoMode('image'); setProviderMediaError(''); }}>Image to video</button></div>}
                {aiLabMode === 'video' && runwayVideoMode === 'image' && <label className="provider-image-picker">Starting image
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { const file = event.target.files?.[0] || null; setRunwayImageFile(file); setProviderMediaError(file && file.size > 5 * 1024 * 1024 ? 'Image is larger than 5 MB. Choose a smaller image.' : ''); }} />
                  <small>{runwayImageFile ? runwayImageFile.name + ' · ' + (runwayImageFile.size / 1024 / 1024).toFixed(1) + ' MB' : 'PNG, JPEG or WebP · maximum 5 MB'}</small>
                </label>}
                <label htmlFor="provider-media-prompt">{aiLabMode === 'video' ? (runwayVideoMode === 'image' ? 'MOTION DESCRIPTION' : 'VIDEO DESCRIPTION') : aiLabMode === 'voice' ? 'NARRATION SCRIPT' : providerAudioMode === 'music' ? 'MUSIC DESCRIPTION' : 'SOUND EFFECT DESCRIPTION'}</label>
                <textarea id="provider-media-prompt" value={aiLabPrompt} onChange={event => setAiLabPrompt(event.target.value)} maxLength={aiLabMode === 'video' ? (runwayVideoMode === 'image' ? 1000 : 1800) : aiLabMode === 'voice' ? 4000 : aiLabMode === 'audio' && providerAudioMode === 'music' ? 4100 : 500} placeholder={aiLabMode === 'video' ? (runwayVideoMode === 'image' ? 'Slow camera push-in; gentle wind moves the leaves…' : 'A cinematic aerial shot over a green coastline at sunrise…') : aiLabMode === 'voice' ? 'Paste the narration you want spoken…' : providerAudioMode === 'music' ? 'A warm cinematic orchestral soundtrack with gentle piano, strings and a gradual uplifting build…' : 'Gentle rain falling on a metal rooftop…'} />
                {aiLabMode === 'video' && <label>Duration <select value={providerDuration} onChange={event => setProviderDuration(Number(event.target.value))}>{(runwayVideoMode === 'image' ? [5, 10] : [5, 10, 15]).map(seconds => <option key={seconds} value={seconds}>{seconds} seconds</option>)}</select></label>}
                {aiLabMode === 'voice' && <div className="provider-voice-picker"><button className="provider-refresh" onClick={() => void loadProviderVoices()} disabled={providerVoiceLoading}>{providerVoiceLoading ? <><Loader2 size={14} className="spin" /> Loading voices…</> : 'Load available voices'}</button><select value={providerVoiceId} onChange={event => setProviderVoiceId(event.target.value)} disabled={!providerVoices.length}><option value="">Choose an ElevenLabs voice</option>{providerVoices.map(voice => <option key={voice.voice_id} value={voice.voice_id}>{voice.name}</option>)}</select></div>}
                {aiLabMode === 'audio' && (providerAudioMode === 'music' ? <><label>Music duration <select value={musicDurationSeconds} onChange={event => setMusicDurationSeconds(Number(event.target.value))}><option value={15}>15 seconds</option><option value={30}>30 seconds</option><option value={45}>45 seconds</option><option value={60}>60 seconds</option><option value={90}>90 seconds</option><option value={120}>120 seconds</option></select></label><label className="provider-check-option"><input type="checkbox" checked={musicInstrumental} onChange={event => setMusicInstrumental(event.target.checked)} /> Instrumental soundtrack</label></> : <label>Sound duration <select value={providerDuration} onChange={event => setProviderDuration(Number(event.target.value))}><option value={3}>3 seconds</option><option value={5}>5 seconds</option><option value={10}>10 seconds</option><option value={15}>15 seconds</option><option value={20}>20 seconds</option><option value={30}>30 seconds</option></select></label>)}
                <div className="ai-lab-prompt-footer">
                  <small>{aiLabPrompt.length}/{aiLabMode === 'video' ? (runwayVideoMode === 'image' ? 1000 : 1800) : aiLabMode === 'voice' ? 4000 : aiLabMode === 'audio' && providerAudioMode === 'music' ? 4100 : 500}</small>
                  {aiLabMode === 'video'
                    ? <button className="ai-lab-generate" onClick={() => void (runwayVideoMode === 'image' ? startRunwayImageVideo() : startRunwayVideo())} disabled={!aiLabPrompt.trim() || providerMediaBusy || (runwayVideoMode === 'image' && (!runwayImageFile || runwayImageFile.size > 5 * 1024 * 1024))}><Video size={16} /> Generate video</button>
                    : <button className="ai-lab-generate" onClick={() => void (aiLabMode === 'audio' && providerAudioMode === 'music' ? generateElevenLabsMusic() : generateElevenLabsAsset(aiLabMode === 'voice' ? 'speech' : 'sound-effects'))} disabled={!aiLabPrompt.trim() || providerMediaBusy || (aiLabMode === 'voice' && !providerVoiceId)}><Sparkles size={16} /> {aiLabMode === 'voice' ? 'Generate narration' : providerAudioMode === 'music' ? 'Compose music' : 'Generate sound effect'}</button>}
                </div>
                {providerTaskId && aiLabMode === 'video' && <div className="provider-task-status"><span>{providerTaskStatus || 'Task created'}</span><button className="provider-refresh" onClick={() => void checkRunwayVideo()} disabled={providerMediaBusy}>{providerMediaBusy ? 'Checking…' : 'Check video status'}</button></div>}
                {providerTaskStatus && !providerTaskId && <div className="provider-task-status">{providerTaskStatus}</div>}
                {providerMediaError && <div className="ai-lab-error" role="alert">{providerMediaError}</div>}
                {providerMediaUrl && providerMediaType === 'video' && <div className="provider-generated-preview"><video src={providerMediaUrl} controls playsInline /><a href={providerMediaUrl} download={providerMediaName}>Download generated video</a><button className="ai-lab-generate" onClick={() => void importProviderAsset()} disabled={providerMediaBusy}><Plus size={15} /> Import video to timeline</button></div>}
                {providerMediaUrl && providerMediaType === 'audio' && <div className="provider-generated-preview"><audio src={providerMediaUrl} controls /><a href={providerMediaUrl} download={providerMediaName}>Download generated audio</a><button className="ai-lab-generate" onClick={() => void importProviderAsset()} disabled={providerMediaBusy}><Plus size={15} /> {aiLabMode === 'audio' && providerAudioMode === 'music' ? 'Import soundtrack to timeline' : 'Import audio to timeline'}</button></div>}
                <div className="ai-lab-provider-note"><b>Billing and safety</b><span>Generation is only sent when you press the button. Provider charges or plan usage may apply. Failed generation requests are not automatically resubmitted, to avoid duplicate charges. Manual editing and export remain separate.</span></div>
              </div>
            ) : (
              <div className="ai-lab-workspace">
                <div className="ai-lab-prompt-card">
                  <label htmlFor="ai-lab-prompt">{aiLabMode === 'autoedit' ? 'DESCRIBE THE VIDEO EDIT YOU WANT' : aiLabMode === 'image' ? 'DESCRIBE THE IMAGE' : aiLabMode === 'captions' ? 'PASTE YOUR SCRIPT OR TRANSCRIPT' : aiLabMode === 'scene' ? 'DESCRIBE YOUR 3D SCENE' : aiLabMode === 'storyboard' ? 'DESCRIBE THE STORY OR VIDEO IDEA' : 'DESCRIBE YOUR CREATIVE PROJECT'}</label>
                  <textarea id="ai-lab-prompt" value={aiLabPrompt} onChange={e => setAiLabPrompt(e.target.value)} placeholder={aiLabMode === 'autoedit' ? 'Make a fast 20-second cinematic reel. Add a short title and use a dramatic look…' : aiLabMode === 'image' ? 'A cinematic city at sunrise, wide angle, soft golden light…' : aiLabMode === 'captions' ? 'Paste the spoken words or script to turn into caption segments…' : aiLabMode === 'scene' ? 'A small modern studio with two cameras, softbox lights and a desk…' : aiLabMode === 'storyboard' ? 'A short film about a student discovering a mysterious old camera…' : 'A 30-second product trailer with three scenes…'} maxLength={3000} />
                  {aiLabMode === 'captions' && <div className="caption-transcribe-row"><button className="provider-refresh" onClick={() => void transcribeSelectedClip()} disabled={!current || captionBusy || current.file.size > 6 * 1024 * 1024}>{captionBusy ? <><Loader2 size={14} className="spin" /> Transcribing selected clip…</> : 'Transcribe selected video · word-timed SRT'}</button><small>{current ? current.name + ' · ' + (current.file.size / 1024 / 1024).toFixed(1) + ' MB' : 'Select a video clip in the editor first'} · Max 6 MB · ElevenLabs usage charges may apply.</small></div>}
                  <div className="ai-lab-prompt-footer"><small>{aiLabPrompt.length}/3000</small><button className="ai-lab-generate" onClick={() => void runAiLab()} disabled={!aiLabPrompt.trim() || aiLabBusy || (aiLabMode === 'autoedit' && !clips.length)}>{aiLabBusy ? <><Loader2 className="spin" size={16} /> Working…</> : <><Sparkles size={16} /> {aiLabMode === 'autoedit' ? 'Build editable timeline' : aiLabMode === 'image' ? 'Generate image' : aiLabMode === 'captions' ? 'Create captions' : aiLabMode === 'scene' ? 'Plan 3D scene' : aiLabMode === 'storyboard' ? 'Create storyboard' : 'Create production plan'}</>}</button></div>
                </div>
                {aiLabMode === 'autoedit' ? <p className="ai-lab-credit-note">Auto Edit samples one representative frame from up to five imported clips so the AI can understand their visible content and plan a better sequence. It does not listen to audio or inspect every moment of each clip. Review the editable plan before applying. This AI analysis uses AI credits; manual editing remains free.</p> : aiLabMode === 'image' ? <p className="ai-lab-credit-note">Image generation requires a configured image-provider API key. Provider usage charges may apply; manual editing and local export are separate.</p> : aiLabMode === 'captions' ? <p className="ai-lab-credit-note">Paste a script for estimated draft timings, or transcribe the selected imported video for word-level timestamps and speaker labels. The transcription request is sent only when you press its button; provider usage charges may apply.</p> : aiLabMode === 'scene' ? <p className="ai-lab-credit-note">Creates an editable 3D scene specification only; it does not render a 3D file.</p> : aiLabMode === 'storyboard' ? <p className="ai-lab-credit-note">Creates scene descriptions, shot ideas, narration and sound notes. It does not render the scenes.</p> : <p className="ai-lab-credit-note">The planner creates a written production plan; it does not render a video.</p>}
                {aiLabError && <div className="ai-lab-error" role="alert">{aiLabError}</div>}
                {aiLabMode === 'autoedit' && autoEditPlan && (
                  <div className="ai-lab-result ai-lab-plan-result">
                    <div className="ai-lab-result-head"><b>Editable timeline plan</b><span>{autoEditPlan.clips.length} clips · ready to review</span></div>
                    <p>{autoEditPlan.summary}</p>
                    {autoEditPlan.visualNotes?.length ? <div className="ai-lab-visual-notes"><b>What the AI could see</b><ul>{autoEditPlan.visualNotes.map(note => <li key={note.id}>{clips.find(clip => clip.id === note.id)?.name || 'Source clip'}: {note.note}</li>)}</ul></div> : null}
                    <ol>{autoEditPlan.clips.map((edit, index) => {
                      const source = clips.find(clip => clip.id === edit.id);
                      return <li key={edit.id}>{index + 1}. {source?.name || 'Source clip'} · {fmt(edit.sourceEnd - edit.sourceStart)}</li>;
                    })}</ol>
                    {autoEditPlan.warnings.map(warning => <small key={warning}>{warning}</small>)}
                    <div className="ai-lab-result-actions">
                      <button className="ai-lab-generate" onClick={applyAutoEditPlan}>Apply to editable timeline</button>
                      <button className="provider-refresh" onClick={() => setAutoEditPlan(null)}>Discard plan</button>
                    </div>
                  </div>
                )}
                {aiLabResult?.kind === 'image' && (
                  <div className="ai-lab-result">
                    <div className="ai-lab-result-head"><b>Generated image</b><span>Saved to your Creative Engine assets</span></div>
                    <img src={aiLabResult.imageUrl} alt="AI-generated project asset" />
                    <div className="ai-lab-result-actions"><a href={aiLabResult.imageUrl} target="_blank" rel="noreferrer">Open full image</a><a href={aiLabResult.imageUrl} download="creative-engine-generated-image">Download image</a></div>
                  </div>
                )}
                {aiLabResult?.kind === 'text' && (
                  <div className="ai-lab-result ai-lab-plan-result"><div className="ai-lab-result-head"><b>{aiLabResult.title}</b><span>Ready · {aiLabResult.jobId}</span></div><pre>{aiLabResult.answer}</pre>{aiLabResult.title === 'Timed captions (SRT)' && <div className="ai-lab-result-actions"><button className="provider-refresh" onClick={() => importSrtToTimeline(aiLabResult.answer)} disabled={!current}>Add editable captions to timeline</button><button className="provider-refresh" onClick={() => { const url = URL.createObjectURL(new Blob([aiLabResult.answer], { type: 'application/x-subrip;charset=utf-8' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'creative-engine-captions.srt'; anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }}>Download SRT file</button></div>}</div>
                )}
              </div>
            )}
            <div className="ai-lab-secondary">
              <button onClick={() => { setHomeScreen(false); setAiOpen(true); }}><Sparkles size={17} /><span><b>AI editing copilot</b><small>Ask AI to make supported changes to your open timeline.</small></span><ChevronRight size={18} /></button>
              <div><b>Phase 4 progress</b><span>AI timeline assembly is now available as a reviewable, editable plan. Full visual scene analysis, audio-synchronised captions, complete provider failover and licensed stock catalogues still require additional integrations.</span></div>
            </div>
          </section>
        )}
        {homeTab === 'settings' && (
          <section className="home-placeholder provider-settings-page">
            <Settings2 size={35} />
            <h2>Workspace settings</h2>
            <section className="provider-connections" aria-label="AI provider connections">
              <div className="provider-connections-head">
                <div><span className="ai-lab-kicker"><PlugZap size={14} /> AI CONNECTION CENTRE</span><h3>Provider connections</h3><p>Connect external services for AI video, voice and audio. Your API keys stay encrypted on the backend and are never shown in the editor.</p></div>
                <button className="provider-refresh" onClick={() => { setProviderStatus(null); setProviderStatusError(''); setProviderStatusLoading(true); api.get('/api/providers/status').then(response => { const data = response.data as { ok?: boolean; providers?: { runway?: boolean; elevenlabs?: boolean }; groups?: Array<{ category: string; providers: Array<{ id: string; name: string; role: string; configured: boolean; adapterReady: boolean; adapterImplemented?: boolean }> }> }; if (!data.ok || !data.providers) throw new Error('Provider status could not be loaded.'); setProviderStatus({ runway: Boolean(data.providers.runway), elevenlabs: Boolean(data.providers.elevenlabs) }); setProviderGroups(data.groups || []); }).catch(err => setProviderStatusError(err instanceof Error ? err.message : 'Could not load provider status.')).finally(() => setProviderStatusLoading(false)); }} disabled={providerStatusLoading}><RefreshCw size={14} className={providerStatusLoading ? 'spin' : ''} /> Refresh</button>
                <button className="provider-refresh" onClick={() => void testProviderConnections()} disabled={providerHealthBusy}><PlugZap size={14} className={providerHealthBusy ? 'spin' : ''} /> {providerHealthBusy ? 'Testing read-only connection…' : 'Test connections'}</button>
              </div>
              {providerStatusError && <div className="ai-lab-error" role="alert">{providerStatusError.toLowerCase().includes('401') || providerStatusError.toLowerCase().includes('unauthorized') ? 'Sign in to view secure provider-key status. Your saved keys are not being reported as missing.' : providerStatusError}</div>}
              {providerHealthError && <div className="ai-lab-error" role="alert">{providerHealthError}</div>}
              <div className="provider-connection-grid">
                <article className="provider-connection-card">
                  <div className="provider-card-top"><span className="provider-brand-mark runway-mark">R</span><span className={providerHealth?.runway.status === 'connected' ? 'provider-state connected' : 'provider-state'}>{providerHealth?.runway.message || providerKeyStatusLabel(providerStatus?.runway)}</span></div>
                  <h4>Runway</h4><p>Video generation · text-to-video · image-to-video</p>
                  <small>Secure key name: RUNWAY_API_KEY</small>
                </article>
                <article className="provider-connection-card">
                  <div className="provider-card-top"><span className="provider-brand-mark eleven-mark">11</span><span className={providerHealth?.elevenlabs.status === 'connected' ? 'provider-state connected' : 'provider-state'}>{providerHealth?.elevenlabs.message || providerKeyStatusLabel(providerStatus?.elevenlabs)}</span></div>
                  <h4>ElevenLabs</h4><p>Voice generation · narration · sound and music tools</p>
                  <small>Secure key name: ELEVENLABS_API_KEY</small>
                </article>
              </div>
              <p className="provider-status-footnote">Connection tests use read-only account endpoints. They do not generate video, voice or audio and do not spend generation credits.</p>
              <section className="provider-fallback-panel">
                <div className="provider-fallback-heading"><div><b>Provider redundancy map</b><span>Three provider slots per service: primary plus two backups. A key being saved does not mean its adapter has passed a real request test.</span></div><span className="provider-fallback-count">3 slots / service</span></div>
                {providerGroups.length ? providerGroups.map(group => <div className="provider-group" key={group.category}><h4>{group.category}</h4><div className="provider-group-list">{group.providers.map(provider => <div className="provider-row" key={provider.id}><span className="provider-role">{provider.role}</span><b>{provider.name}</b><span className={provider.configured ? 'provider-mini-state saved' : 'provider-mini-state'}>{provider.configured ? 'Key saved' : provider.id === 'appdeploy-image' ? 'Built-in' : 'Not connected'}</span><small>{provider.adapterReady ? 'Live-tested' : provider.adapterImplemented ? 'Implemented · awaiting live test' : provider.id === 'appdeploy-image' ? 'Current image route' : 'Not implemented yet'}</small></div>)}</div></div>) : <p className="provider-status-footnote">{providerStatusError ? 'Provider map unavailable until the account can be authenticated.' : 'Provider map is loading. Use Refresh to check secure key names.'}</p>}
              </section>
              <section className="provider-learner-panel">
                <div><span className="ai-lab-kicker"><Sparkles size={13} /> API CAPABILITY LEARNER</span><h4>Study an API's public documentation</h4><p>Paste an official documentation URL. The learner extracts documented capabilities, inputs, outputs, authentication, limits, errors and integration requirements into a reusable profile.</p></div>
                <label>Provider name<input value={learnerProvider} onChange={event => setLearnerProvider(event.target.value)} maxLength={80} placeholder="Provider name" /></label>
                <label>Official API documentation URL<input value={learnerUrl} onChange={event => setLearnerUrl(event.target.value)} maxLength={1000} placeholder="https://docs.example.com/api" /></label>
                <button className="provider-learn-button" onClick={() => void runProviderLearner()} disabled={!learnerProvider.trim() || !learnerUrl.trim() || learnerBusy}>{learnerBusy ? <><Loader2 size={15} className="spin" /> Studying documentation…</> : 'Learn this API'}</button>
                <small className="provider-learner-note">This sends a request to the configured AI provider when you run it. It learns documented interface details; it does not copy or train a replacement for the provider's model.</small>
                {learnerError && <div className="ai-lab-error" role="alert">{learnerError}</div>}
                {learnerResult && <pre className="provider-learner-result">{learnerResult}</pre>}
              </section>
              <div className="provider-security-note"><LockKeyhole size={17} /><div><b>Keys are never entered here</b><span>Provider credentials are configured as encrypted environment secrets on the independent hosting service. Never paste API keys into chat or ordinary app fields.</span></div></div>
              <p className="provider-status-footnote">{providerStatusLoading ? 'Checking secure backend configuration…' : providerStatus ? 'Key saved means the secret exists. A successful read-only check confirms API authentication, not a completed media generation. Generation adapters still need a controlled live test.' : 'Provider status has not been checked yet.'}</p>
            </section>
            <section className="provider-fallback-panel" aria-label="Recent AI job history">
              <div className="provider-fallback-heading"><div><b>Recent AI activity</b><span>Private job records for this account, including the provider used and whether a generated asset was saved.</span></div><button className="provider-refresh" onClick={() => void refreshAiJobs()} disabled={jobsLoading}><RefreshCw size={14} className={jobsLoading ? 'spin' : ''} /> Refresh</button></div>
              {jobsError && <div className="ai-lab-error" role="alert">{jobsError}</div>}
              {recentAiJobs.length ? <div className="provider-group-list">{recentAiJobs.map(job => <div className="provider-row" key={job.id}><span className="provider-role">{job.status}</span><b>{job.kind.replace(/_/g, ' ')}</b><span className="provider-mini-state">{job.provider || 'Built-in AI'}</span><small>{job.fallbackUsed ? 'Backup provider used' : job.requestedProvider ? 'Primary provider requested' : 'No external provider recorded'} · {job.assetSaved ? 'Asset saved' : 'No media asset'} · {job.createdAt ? new Date(job.createdAt).toLocaleString() : 'Date unavailable'}</small><small>Job ID: {job.id}</small></div>)}</div> : <p className="provider-status-footnote">{jobsLoading ? 'Loading recent AI jobs…' : 'No AI jobs have been recorded yet.'}</p>}
              <p className="provider-status-footnote">This history records completed or planned jobs; it does not display secret keys or provider billing amounts. Provider cost estimates are not available unless the provider supplies reliable usage data.</p>
            </section>
            <section className="theme-settings" aria-label="Appearance settings">
              <div className="theme-settings-heading"><Palette size={18} /><div><b>Appearance</b><small>Make your workspace feel like yours.</small></div></div>
              <div className="theme-mode-row">
                <button className={themeMode === 'dark' ? 'selected' : ''} onClick={() => setThemeMode('dark')}><Moon size={17} /> Dark mode</button>
                <button className={themeMode === 'light' ? 'selected' : ''} onClick={() => setThemeMode('light')}><Sun size={17} /> Light mode</button>
              </div>
              <div className="theme-palette-title"><b>Accent colours</b><span>Premium themes</span></div>
              <div className="premium-palette-grid">
                <div className="premium-palette active" aria-current="true"><i className="swatch mint" /><b>Mint</b><small><CheckCircle2 size={11} /> Active · Free</small></div>
                <div className="premium-palette locked"><i className="swatch cobalt" /><b>Cobalt</b><small><LockKeyhole size={11} /> Premium</small></div>
                <div className="premium-palette locked"><i className="swatch violet" /><b>Violet</b><small><LockKeyhole size={11} /> Premium</small></div>
                <div className="premium-palette locked"><i className="swatch amber" /><b>Amber</b><small><LockKeyhole size={11} /> Premium</small></div>
                <div className="premium-palette locked"><i className="swatch rose" /><b>Rose</b><small><LockKeyhole size={11} /> Premium</small></div>
              </div>
              <p className="theme-premium-note">Premium colour themes will be available with Creative Engine Premium.</p>
            </section>
            <label>Current project<input value={projectName} onChange={e => setProjectName(e.target.value)} /></label>
            <p>Local autosave: {saveState}</p>
            <p>Local autosave stays on this device. Signed-in cloud projects, multi-device access and version history are available from Projects. Cloud project packages are currently limited to 4.5 MB; export larger projects as portable .ceproject files.</p>
            <button onClick={() => setHomeTab('edit')}>Back to Edit</button>
          </section>
        )}
      </main>
      <nav className="home-bottom-nav" aria-label="Main navigation">
        <button
          className={homeTab === 'edit' ? 'active' : ''}
          onClick={() => setHomeTab('edit')}
        >
          <Scissors size={25} />
          <b>Edit</b>
        </button>
        <button
          className={homeTab === 'projects' ? 'active' : ''}
          onClick={() => setHomeTab('projects')}
        >
          <FolderOpen size={24} />
          <b>Projects</b>
        </button>
        <button
          className={homeTab === 'ai' ? 'active' : ''}
          onClick={() => setHomeTab('ai')}
        >
          <Sparkles size={25} />
          <b>AI Lab</b>
        </button>
        <button
          className={homeTab === 'plans' ? 'active' : ''}
          onClick={() => setHomeTab('plans')}
        >
          <LockKeyhole size={23} />
          <b>Plans</b>
        </button>
        <button
          className={homeTab === 'team' ? 'active' : ''}
          onClick={() => setHomeTab('team')}
        >
          <Users size={23} />
          <b>Team</b>
        </button>
        <button
          className={homeTab === 'settings' ? 'active' : ''}
          onClick={() => setHomeTab('settings')}
        >
          <Settings2 size={24} />
          <b>Settings</b>
        </button>
      </nav>
    </div>
  ) : (
    <div className={'editor-app ' + (workspaceCompact ? 'workspace-compact' : '')} data-theme={themeMode} data-device={deviceMode}>
      {renderAccountAuthDialog()}
      {pendingSavedProject && (
        <div className="restore-project-backdrop" role="dialog" aria-modal="true" aria-labelledby="restore-project-title">
          <section className="restore-project-card">
            <span className="restore-project-icon"><FolderOpen size={25} /></span>
            <h2 id="restore-project-title">Previous project found</h2>
            <p>Creative Engine saved <strong>{pendingSavedProject.projectName || 'Untitled project'}</strong> on this device with {(pendingSavedProject.clips || []).length} video clips. Restore it, or start with a completely empty timeline.</p>
            <div className="restore-project-actions">
              <button onClick={() => restoreSavedProject(pendingSavedProject)}>Restore project</button>
              <button onClick={startFreshProject}>Start fresh</button>
            </div>
          </section>
        </div>
      )}
      <header className="editor-top">
        <button
          className="editor-brand"
          type="button"
          onClick={() => setHomeScreen(true)}
          title="Back to home"
        >
          <span className="brand-mark">
            <Clapperboard size={17} />
          </span>
          <b>
            CREATIVE<span>ENGINE</span>
          </b>
        </button>
        <div className="project-name">
          <input
            value={projectName}
            onChange={e => setProjectName(e.target.value)}
            aria-label="Project name"
            title="Rename project"
          />
        </div>
        <div className="top-actions">
          <button className="editor-theme-toggle" onClick={toggleTheme} aria-label={`Switch to ${themeMode === 'dark' ? 'light' : 'dark'} mode`} title="Toggle appearance">{themeMode === 'dark' ? <Sun size={15} /> : <Moon size={15} />}<span>{themeMode === 'dark' ? 'Light' : 'Dark'}</span></button>
          <input ref={projectFileInputRef} type="file" accept=".ceproject,application/vnd.creative-engine.project+json,application/json" hidden onChange={importProjectPackage} />
          <button className="project-file-btn" onClick={() => projectFileInputRef.current?.click()} title="Import an editable Creative Engine project"><FolderOpen size={14} /> Open project</button>
          <button className="project-file-btn" onClick={() => void exportProjectPackage()} disabled={!projectLoaded || exporting} title="Download this project with its media"><Upload size={14} /> Save project</button>
          <span className="autosave">
            <span /> {saveState.toUpperCase()}
          </span>
          <button
            className="export-btn"
            onClick={() => setExportSettingsOpen(true)}
            disabled={exporting || (!clips.length && !photoClips.length)}
          >
            {exporting ? (
              <>
                <Loader2 className="spin" size={15} /> Exporting
              </>
            ) : (
              <>
                <Download size={15} /> Export
              </>
            )}
          </button>
        </div>
      </header>
      <div className="editor-layout">
        <aside className="tool-rail">
          {panels.map(p => (
            <button
              key={p.id}
              className={tab === p.id ? 'rail-active' : ''}
              onClick={() => setTab(p.id)}
            >
              <p.icon size={19} />
              <span>{p.label}</span>
            </button>
          ))}
          <div className="rail-spacer" />
          <button onClick={() => setOverlay('settings')}>
            <Settings2 size={18} />
            <span>Settings</span>
          </button>
          <button onClick={() => setOverlay('help')}>
            <CircleHelp size={18} />
            <span>Help</span>
          </button>
        </aside>

        <aside className="asset-panel">
          <div className="panel-title">
            <div>
              <span className="eyebrow">YOUR WORKSPACE</span>
              <h2>{panels.find(p => p.id === tab)?.label}</h2>
            </div>
            <button
              className="icon-btn"
              onClick={() =>
                tab === 'audio'
                  ? audioFileRef.current?.click()
                  : fileRef.current?.click()
              }
              title="Import"
            >
              <Plus size={17} />
            </button>
          </div>
          {tab === 'templates' && (
            <div className="asset-content template-library">
              <div className="template-library-heading"><b>EDIT TEMPLATES</b><small>Choose a look for your current footage. Everything stays editable.</small></div>
              {[
                { id:'reel', name:'Quick Reel', category:'SOCIAL · 9:16', title:'A moment worth sharing', font:'Arial', size:54, color:'#ffffff', outline:5, shadow:true, background:false, filter:'contrast(1.12) saturate(1.18)', animation:'zoom' as const },
                { id:'cinema', name:'Cinematic Story', category:'FILM · 16:9', title:'THE STORY BEGINS', font:'Georgia', size:58, color:'#f4e7c8', outline:2, shadow:true, background:false, filter:'contrast(1.18) saturate(.88)', animation:'fade' as const },
                { id:'clean', name:'Clean & Minimal', category:'VLOG · 16:9', title:'A little introduction', font:'Arial', size:42, color:'#ffffff', outline:0, shadow:false, background:true, filter:'none', animation:'slide' as const },
                { id:'bold', name:'Bold Creator', category:'CREATOR · 9:16', title:'WATCH THIS', font:'Impact', size:64, color:'#f6e64a', outline:6, shadow:true, background:false, filter:'saturate(1.3) contrast(1.1)', animation:'zoom' as const },
                { id:'travel', name:'Travel Diary', category:'TRAVEL · 16:9', title:'POSTCARD FROM SOMEWHERE', font:'Georgia', size:44, color:'#fff4dd', outline:2, shadow:true, background:false, filter:'sepia(.16) saturate(1.12)', animation:'fade' as const },
                { id:'product', name:'Product Spotlight', category:'PROMO · 16:9', title:'MADE TO STAND OUT', font:'Arial', size:48, color:'#ffffff', outline:3, shadow:true, background:true, filter:'contrast(1.12)', animation:'slide' as const },
              ].map(preset => (
                <button key={preset.id} className="template-card" onClick={() => {
                  setTitle(preset.title); setTitleEnabled(true); setTitleFont(preset.font); setTitleSize(preset.size); setTitleColor(preset.color); setTitleOutline(preset.outline); setTitleShadow(preset.shadow); setTitleBackground(preset.background); setVisualFilter(preset.filter); setTitleStart(0); setTitleDuration(Math.max(3, Math.min(12, total || 8))); setTab('text');
                  if (clips.length > 0) {
                    let cursor = 0;
                    const arranged = clips.map((clip, index) => {
                      const duration = Math.max(0.25, clip.end - clip.start);
                      const fade = index > 0 ? Math.min(0.45, duration * 0.2) : 0;
                      const originalStart = cursor;
                      cursor += duration - fade;
                      return {
                        ...clip,
                        timelineStart: Math.max(0, originalStart - fade),
                        trackId: 'video-1',
                        transition: fade ? { type:'crossfade', duration:fade, fromClipId:clips[index - 1].id, originalTimelineStart:originalStart } : undefined,
                      };
                    });
                    setClips(arranged);
                  }
                  triggerHaptic([10, 25, 10]);
                  applyAnimationPreset(preset.animation);
                  notify(preset.name + ' applied. Replace the sample title and adjust your footage.');
                }}>
                  <span className={'template-art template-art-' + preset.id}><i>CE</i><b>{preset.title}</b><small>{preset.category}</small></span>
                  <strong>{preset.name}</strong><small>Apply editable style</small>
                </button>
              ))}
              <p className="template-library-note">These are native Creative Engine starter templates. They apply editable title styling, a visual look and motion to your current project; they are not imported CapCut project files.</p>
            </div>
          )}
          {tab === 'media' && (
            <div className="asset-content">
              <button
                className="import-box"
                onClick={() => setPickerOpen(true)}
              >
                <Upload size={21} />
                <b>Import media</b>
                <span>Choose videos or photos from your device</span>
                <small>VIDEO · PHOTO · MULTI-SELECT</small>
              </button>
              <div className="asset-subhead">
                PROJECT MEDIA <span>{clips.length} items</span>
              </div>
              {clips.map((c, i) => (
                <button
                  key={c.id}
                  className={
                    'media-item ' + (i === selected ? 'media-selected' : '')
                  }
                  onClick={() => selectClip(i)}
                >
                  <span className="media-thumb">
                    <Film size={18} />
                  </span>
                  <span className="media-meta">
                    <b>{c.name}</b>
                    <small>{c.duration ? fmt(c.duration) : 'Loading…'}</small>
                  </span>
                </button>
              ))}
              {!clips.length && (
                <div className="empty-assets">
                  Your imported videos will appear here.
                </div>
              )}
              <div className="asset-subhead">PRIVATE CLOUD LIBRARY <span>{cloudAssetItems.length} saved</span></div>
              {!accountUser ? <div className="empty-assets"><button className="export-btn" onClick={() => { setAccountAuthMode('login'); setAccountAuthOpen(true); }}>Sign in to use cloud media</button><small>Keep uploaded assets in your private account and reuse them across projects.</small></div> : <>
                <button className="import-box" disabled={cloudAssetsBusy} onClick={() => cloudAssetInputRef.current?.click()}>
                  <Upload size={18}/><b>{cloudAssetsBusy ? 'Uploading media…' : 'Upload to cloud library'}</b><span>Private storage · up to 8 MB per file</span>
                </button>
                {cloudAssetsError && <div className="ai-lab-error" role="alert">{cloudAssetsError}</div>}
                {cloudAssetsLoading ? <div className="empty-assets">Loading your cloud media…</div> : cloudAssetItems.map(asset => (
                  <div className="media-item" key={asset.id}>
                    <span className="media-thumb">{asset.mimeType.startsWith('video/') ? <Film size={17}/> : asset.mimeType.startsWith('audio/') ? <Music2 size={17}/> : <ImageIcon size={17}/>}</span>
                    <span className="media-meta"><b>{asset.name}</b><small>{(asset.sizeBytes/1024/1024).toFixed(2)} MB · Private</small></span>
                    <button className="mini-x" title="Add to project" aria-label={'Add '+asset.name+' to project'} onClick={() => void addCloudAssetToProject(asset)}><Plus size={14}/></button>
                    <button className="mini-x" title="Delete cloud asset" aria-label={'Delete '+asset.name} onClick={() => void deleteCloudAsset(asset.id)}><X size={14}/></button>
                  </div>
                ))}
                {!cloudAssetsLoading && !cloudAssetItems.length && <div className="empty-assets">Your private cloud library is empty. Upload media to reuse it across projects.</div>}
              </>}
              {photoClips.map(photo => (
                    <div key={photo.id} className={'media-item ' + (selectedPhotoId === photo.id ? 'media-selected' : '')} onClick={() => setSelectedPhotoId(photo.id)}>
                      <span className="media-thumb"><ImageIcon size={18} /></span>
                      <span className="media-meta"><b>{photo.name}</b><small>Image clip · {fmt(photo.duration)}</small></span>
                      <button className="mini-x" onClick={event => { event.stopPropagation(); removePhotoOverlay(photo.id); }} aria-label={'Remove ' + photo.name}><X size={14} /></button>
                    </div>
                  ))}
            </div>
          )}
          {tab === 'audio' && (
            <div className="asset-content">
              <button
                className="import-box audio-import"
                onClick={() => audioFileRef.current?.click()}
              >
                <Music2 size={21} />
                <b>Import music or audio</b>
                <span>Add your own soundtrack or recording</span>
                <small>MP3 · WAV · M4A</small>
              </button>
              <div className="asset-subhead">
                SOUND EFFECTS <span>BUILT IN</span>
              </div>
              <div className="sound-library">
                {['Whoosh', 'Pop', 'Click', 'Chime', 'Riser', 'Bass Hit', 'Digital Beep', 'Sparkle', 'Tap', 'Swoosh'].map(name => (
                  <button
                    key={name}
                    className="sound-preset"
                    onClick={() => addSoundEffect(name)}
                  >
                    <span>
                      <AudioLines size={15} />
                    </span>
                    <b>{name}</b>
                    <small>Add to timeline</small>
                    <Plus size={14} />
                  </button>
                ))}
              </div>
              <div className="asset-subhead">
                PROJECT AUDIO{' '}
                <span>{(music ? 1 : 0) + soundEffects.length} clips</span>
              </div>
              {music ? (
                <div className="media-item media-selected">
                  <span className="media-thumb audio-thumb">
                    <Music2 size={18} />
                  </span>
                  <span className="media-meta">
                    <b>{music.name}</b>
                    <small>Music track</small>
                  </span>
                  <button
                    className="mini-x"
                    onClick={() => {
                      if (musicUrl) URL.revokeObjectURL(musicUrl);
                      setMusic(null);
                      setMusicUrl('');
                    }}
                  >
                    {' '}
                    <X size={14} />
                  </button>
                </div>
              ) : null}
              {soundEffects.map(effect => (
                <div className="media-item media-selected" key={effect.id}>
                  <span className="media-thumb audio-thumb">
                    <AudioLines size={18} />
                  </span>
                  <span className="media-meta">
                    <b>{effect.name}</b>
                    <small>Sound effect · {fmt(effect.start)} · {fmt(effect.duration)}</small>
                  <span className="sfx-volume-control">
                    <span>Timeline position (seconds)</span>
                    <input aria-label={effect.name + ' timeline position'} type="number" min="0" max="86400" step="0.05" value={effect.start.toFixed(2)} onChange={e => setSoundEffects(old => old.map(item => item.id === effect.id ? { ...item, start: Math.max(0, Number(e.target.value) || 0) } : item))} />
                    <span>Duration <b>{effect.duration.toFixed(2)}s</b></span>
                    <input aria-label={effect.name + ' duration'} type="range" min="0.1" max={Math.max(0.2, Math.min(120, effect.duration * 2))} step="0.05" value={effect.duration} onChange={e => setSoundEffects(old => old.map(item => item.id === effect.id ? { ...item, duration: Number(e.target.value), fadeIn: Math.min(item.fadeIn, Number(e.target.value) / 2), fadeOut: Math.min(item.fadeOut, Number(e.target.value) / 2) } : item))} />
                    <span>Volume <b>{Math.round(effect.volume * 100)}%</b></span>
                    <input
                      aria-label={effect.name + ' volume'}
                      type="range"
                      min="0"
                      max="1"
                      step="0.01"
                      value={effect.volume}
                      onChange={e => setSoundEffects(old => old.map(item => item.id === effect.id ? { ...item, volume: Number(e.target.value) } : item))}
                    />
                    <span>Fade in <b>{effect.fadeIn.toFixed(2)}s</b></span>
                    <input aria-label={effect.name + ' fade in'} type="range" min="0" max={Math.max(0.05, effect.duration / 2)} step="0.05" value={effect.fadeIn} onChange={e => setSoundEffects(old => old.map(item => item.id === effect.id ? { ...item, fadeIn: Number(e.target.value) } : item))} />
                    <span>Fade out <b>{effect.fadeOut.toFixed(2)}s</b></span>
                    <input aria-label={effect.name + ' fade out'} type="range" min="0" max={Math.max(0.05, effect.duration / 2)} step="0.05" value={effect.fadeOut} onChange={e => setSoundEffects(old => old.map(item => item.id === effect.id ? { ...item, fadeOut: Number(e.target.value) } : item))} />
                  </span>
                  </span>
                  <button
                    className="mini-x"
                    onClick={() => removeSoundEffect(effect.id)}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
              {!music && !soundEffects.length && (
                <div className="empty-assets">
                  Import audio or add a built-in sound effect.
                </div>
              )}
              <label className="control-label">
                MUSIC VOLUME <b>{Math.round(musicVolume * 100)}%</b>
              </label>
              <input
                type="range"
                min="0"
                max="1"
                step=".01"
                value={musicVolume}
                onChange={e => setMusicVolume(Number(e.target.value))}
              />
              <div className="sound-source-links">
                <a
                  href="https://mixkit.co/free-sound-effects/"
                  target="_blank"
                  rel="noreferrer"
                >                  Browse Mixkit sound effects ↗
                </a>
                <a
                  href="https://youtube.com/audiolibrary"
                  target="_blank"
                  rel="noreferrer"
                >
                  YouTube Audio Library ↗
                </a>
              </div>
            </div>
          )}
          {tab === 'text' && (
            <div className="asset-content">
              <div
                className="text-preset"
                onClick={() => setTitleEnabled(true)}
              >
                <span className="preset-glyph">T</span>
                <span>
                  <b>Basic title</b>
                  <small>Add editable text to preview</small>
                </span>
                <Plus size={16} />
              </div>
              <label className="control-label">TITLE TEXT</label>
              <textarea
                className="title-input"
                value={title}
                onChange={e => {
                  setTitle(e.target.value);
                  setTitleEnabled(true);
                }}
              />
              <label className="control-label">
                FONT SIZE <b>{titleSize}px</b>
              </label>
              <input
                type="range"
                min="18"
                max="80"
                value={titleSize}
                onChange={e => setTitleSize(Number(e.target.value))}
              />
              <label className="control-label">TEXT COLOUR</label>
              <input type="color" value={titleColor} onChange={e => setTitleColor(e.target.value)} />
              <label className="control-label">FONT FAMILY</label>
              <select className="title-style-select" value={titleFont} onChange={e => setTitleFont(e.target.value)}>
                <option value="Arial">Modern Sans</option><option value="Georgia">Editorial Serif</option><option value="Impact">Heavy Display</option><option value="Trebuchet MS">Rounded</option><option value="Courier New">Typewriter</option><option value="Verdana">Geometric</option>
              </select>
              <label className="control-label">OUTLINE <b>{titleOutline}px</b></label>
              <input type="range" min="0" max="12" value={titleOutline} onChange={e => setTitleOutline(Number(e.target.value))} />
              <label className="title-toggle"><input type="checkbox" checked={titleShadow} onChange={e => setTitleShadow(e.target.checked)} /> Drop shadow</label>
              <label className="title-toggle"><input type="checkbox" checked={titleBackground} onChange={e => setTitleBackground(e.target.checked)} /> Text background plate</label>
              <div className="text-style-preview" style={{fontFamily:titleFont,color:titleColor,textShadow:titleShadow?'0 3px 9px #000':'none',WebkitTextStroke:titleOutline>0?Math.min(2,titleOutline/3)+'px #111':'0 transparent',background:titleBackground?'#10191edb':'transparent'}}>{title || 'Your title preview'}</div>
              <button
                className="secondary-wide"
                onClick={() => setTitleEnabled(!titleEnabled)}
              >
                {titleEnabled ? 'Hide title' : 'Show title'}
              </button>
              <div className="animation-editor">
                <label className="control-label">TEXT START <b>{fmt(titleStart)}</b></label>
                <input type="range" min="0" max={Math.max(1, total)} step="0.1" value={Math.min(titleStart, Math.max(1, total))} onChange={e => setTitleStart(Number(e.target.value))} />
                <label className="control-label">TEXT DURATION <b>{fmt(titleDuration)}</b></label>
                <input type="range" min="0.5" max="60" step="0.5" value={titleDuration} onChange={e => setTitleDuration(Number(e.target.value))} />
                <div className="animation-heading">
                  <b>ANIMATION</b>
                  <span>{animationKeys.length} keyframes</span>
                </div>
                <div className="animation-presets">
                  <button onClick={() => applyAnimationPreset('fade')}>
                    Fade in
                  </button>
                  <button onClick={() => applyAnimationPreset('slide')}>
                    Slide up
                  </button>
                  <button onClick={() => applyAnimationPreset('zoom')}>
                    Zoom in
                  </button>
                </div>
                <div className="animation-time">
                  PLAYHEAD{' '}
                  <strong>
                    {fmt(videoRef.current?.currentTime ?? playhead)}
                  </strong>
                </div>
                <label className="control-label">
                  HORIZONTAL <b>{Math.round(animationPose.x)}%</b>
                </label>
                <input
                  type="range"
                  min="-50"
                  max="50"
                  value={animationPose.x}
                  onChange={e =>
                    setAnimationPose(p => ({ ...p, x: Number(e.target.value) }))
                  }
                />
                <label className="control-label">
                  VERTICAL <b>{Math.round(animationPose.y)}%</b>
                </label>
                <input
                  type="range"
                  min="-50"
                  max="50"
                  value={animationPose.y}
                  onChange={e =>
                    setAnimationPose(p => ({ ...p, y: Number(e.target.value) }))
                  }
                />
                <label className="control-label">
                  SCALE <b>{animationPose.scale.toFixed(2)}×</b>
                </label>
                <input
                  type="range"
                  min="0.2"
                  max="2.5"
                  step="0.05"
                  value={animationPose.scale}
                  onChange={e =>
                    setAnimationPose(p => ({
                      ...p,
                      scale: Number(e.target.value),
                    }))
                  }
                />
                <label className="control-label">
                  ROTATION <b>{Math.round(animationPose.rotation)}°</b>
                </label>
                <input
                  type="range"
                  min="-180"
                  max="180"
                  value={animationPose.rotation}
                  onChange={e =>
                    setAnimationPose(p => ({
                      ...p,
                      rotation: Number(e.target.value),
                    }))
                  }
                />
                <label className="control-label">
                  OPACITY <b>{Math.round(animationPose.opacity * 100)}%</b>
                </label>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={animationPose.opacity}
                  onChange={e =>
                    setAnimationPose(p => ({
                      ...p,
                      opacity: Number(e.target.value),
                    }))
                  }
                />
                <button
                  className="keyframe-save"
                  onClick={addAnimationKeyframe}
                >
                  ＋ Add / update keyframe
                </button>
                <button
                  className="keyframe-delete"
                  onClick={removeAnimationKeyframe}
                  disabled={!animationKeys.length}
                >
                  Remove keyframe at playhead
                </button>
                <div className="keyframe-list">
                  {animationKeys.map(key => (
                    <button
                      key={key.time}
                      onClick={() => {
                        jump(key.time);
                        setAnimationPose({
                          x: key.x,
                          y: key.y,
                          scale: key.scale,
                          rotation: key.rotation,
                          opacity: key.opacity,
                        });
                      }}
                    >
                      ◆ {fmt(key.time)}
                    </button>
                  ))}
                  {!animationKeys.length && (
                    <small>
                      Add a keyframe, move the playhead, change the pose and add
                      another to create motion.
                    </small>
                  )}
                </div>
              </div>
            </div>
          )}
          {tab === 'effects' && (
            <div className="asset-content">
              <div className="inspector-section">
                <b>VIDEO LOOKS</b>
                <div className="effect-presets">
                  {[
                    { name: 'Original', value: 'none' },
                    {
                      name: 'Cinematic',
                      value: 'contrast(1.15) saturate(1.2)',
                    },
                    { name: 'Mono', value: 'grayscale(1)' },
                    { name: 'Vintage', value: 'sepia(.55) contrast(1.08)' },
                    { name: 'Dream', value: 'saturate(1.25) brightness(1.08)' },
                  ].map(p => (
                    <button
                      key={p.name}
                      className={
                        visualFilter === p.value
                          ? 'effect-chip active'
                          : 'effect-chip'
                      }
                      onClick={() => setVisualFilter(p.value)}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
                <div className="feature-note">
                  <Sparkles size={16} />
                  <span>
                    <b>Live preview effect</b>
                    <small>
                      The selected look is applied to the preview and included
                      in browser export.
                    </small>
                  </span>
                </div>
              </div>
              <div className="inspector-section">
                <b>TRANSFORM & AUDIO</b>
                <label className="control-label">
                  PREVIEW SCALE <b>{zoom.toFixed(1)}×</b>
                </label>
                <input
                  type="range"
                  min=".7"
                  max="1.5"
                  step=".05"
                  value={zoom}
                  onChange={e => setZoom(Number(e.target.value))}
                />
                <label className="control-label">
                  PLAYBACK SPEED <b>{speed.toFixed(2)}×</b>
                </label>
                <input
                  type="range"
                  min=".25"
                  max="2"
                  step=".05"
                  value={speed}
                  onChange={e => setSpeed(Number(e.target.value))}
                />
                <label className="control-label">
                  CLIP VOLUME <b>{Math.round(clipVolume * 100)}%</b>
                </label>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step=".01"
                  value={clipVolume}
                  onChange={e => setClipVolume(Number(e.target.value))}
                />
              </div>
            </div>
          )}
        </aside>

        <main className="preview-workspace">
          <div className="preview-toolbar">
            <span>
              PREVIEW <i>·</i> {current ? current.name : 'NO CLIP SELECTED'}
            </span>
            <div>
              <span>16:9</span>
              <button
                className="icon-btn"
                onClick={() => setPreviewExpanded(v => !v)}
                title={
                  previewExpanded ? 'Exit expanded preview' : 'Expand preview'
                }
              >
                <Maximize2 size={14} />
              </button>
            </div>
          </div>
          <div
            className={
              'preview-area ' + (previewExpanded ? 'preview-expanded' : '')
            }
          >
            {current ? (
              <div
                className="video-frame"
                style={{ transform: 'scale(' + zoom + ')' }}
              >
                <video
                  ref={videoRef}
                  style={{ filter: visualFilter, position: 'relative', zIndex: (videoTrackIds.indexOf(current.trackId || 'video-1') + 1) * 10 + selected, opacity: currentVideoPose.opacity * clipTransitionOpacity(current, previewTimelineTime, clips), transform: 'translate(' + currentVideoPose.x + '%, ' + currentVideoPose.y + '%) rotate(' + currentVideoPose.rotation + 'deg) scale(' + currentVideoPose.scale + ')', transformOrigin: 'center center' }}
                  onLoadedMetadata={e => syncCurrentDuration(e.currentTarget)}
                  onDurationChange={e => syncCurrentDuration(e.currentTarget)}
                  onCanPlay={e => syncCurrentDuration(e.currentTarget)}
                  onTimeUpdate={onTimeUpdate}
                  onEnded={playNext}
                  playsInline
                />
                {activeOverlayClips.map(clip => {
                  const trackOrder = Math.max(0, videoTrackIds.indexOf(clip.trackId || 'video-1'));
                  const clipOrder = clips.findIndex(item => item.id === clip.id);
                  return <video
                    key={clip.id}
                    ref={element => { if (element) overlayVideoRefs.current.set(clip.id, element); else overlayVideoRefs.current.delete(clip.id); }}
                    className="timeline-composite-video"
                    muted
                    playsInline
                    preload="auto"
                    style={{ zIndex: (trackOrder + 1) * 10 + clipOrder, filter: visualFilter, opacity: videoPoseAt(clip, previewTimelineTime).opacity * clipTransitionOpacity(clip, previewTimelineTime, clips), transform: 'translate(' + videoPoseAt(clip, previewTimelineTime).x + '%, ' + videoPoseAt(clip, previewTimelineTime).y + '%) rotate(' + videoPoseAt(clip, previewTimelineTime).rotation + 'deg) scale(' + videoPoseAt(clip, previewTimelineTime).scale + ')', transformOrigin: 'center center' }}
                    onLoadedMetadata={event => {
                      const targetTime = Math.min(clip.end, clip.start + Math.max(0, previewTimelineTime - (clip.timelineStart || 0)));
                      try { event.currentTarget.currentTime = targetTime; } catch {}
                      if (playing) event.currentTarget.play().catch(() => {});
                    }}
                  />;
                })}
                {photoClips.filter(photo => previewTimelineTime >= photo.timelineStart && previewTimelineTime < photo.timelineStart + photo.duration).map(photo => { const pose = photoPoseAt(photo, previewTimelineTime); return <img key={photo.id} className="photo-overlay-preview" src={photo.url} alt={photo.name} style={{ left: 'calc(50% + ' + pose.x + '%)', top: 'calc(50% + ' + pose.y + '%)', opacity: pose.opacity, transform: 'translate(-50%, -50%) rotate(' + pose.rotation + 'deg) scale(' + pose.scale + ')' }} />; })}
                {captionClips.filter(caption => previewTimelineTime >= caption.start && previewTimelineTime < caption.end).length > 0 && <div className="timeline-caption-preview" style={{ position: 'absolute', left: '8%', right: '8%', bottom: '8%', zIndex: 9999, padding: '10px 14px', borderRadius: 8, background: 'rgba(0,0,0,.72)', color: '#fff', textAlign: 'center', fontSize: 'clamp(12px, 2.4vw, 22px)', fontWeight: 700, lineHeight: 1.3, pointerEvents: 'none', whiteSpace: 'pre-wrap' }}>{captionClips.filter(caption => previewTimelineTime >= caption.start && previewTimelineTime < caption.end).map(caption => caption.text).join(' ')}</div>}
                <div
                  className={'title-overlay ' + (titleEnabled && previewTimelineTime >= titleStart && previewTimelineTime < titleStart + titleDuration ? 'visible' : '')}
                  style={{
                    fontSize: titleSize / 2,
                    color: titleColor,
                    fontFamily: titleFont,
                    WebkitTextStroke: titleOutline > 0 ? Math.min(2, titleOutline / 3) + 'px rgba(0,0,0,.85)' : '0 transparent',
                    textShadow: titleShadow ? '0 3px 12px rgba(0,0,0,.75)' : 'none',
                    background: titleBackground ? 'rgba(5,12,16,.72)' : 'transparent',
                    padding: titleBackground ? '8px 16px' : '0',
                    opacity: previewPose.opacity,
                    left: 'calc(50% + ' + previewPose.x + '%)',
                    top: 'calc(82% + ' + previewPose.y + '%)',
                    transform:
                      'translate(-50%,-50%) rotate(' +
                      previewPose.rotation +
                      'deg) scale(' +
                      previewPose.scale +
                      ')',
                  }}
                >
                  {title}
                </div>
              </div>
            ) : photoClips.length ? (
              <div className="video-frame" style={{ transform: 'scale(' + zoom + ')' }}>
                {photoClips.filter(photo => previewTimelineTime >= photo.timelineStart && previewTimelineTime < photo.timelineStart + photo.duration).map(photo => {
                  const pose = photoPoseAt(photo, previewTimelineTime);
                  return <img key={photo.id} className="photo-overlay-preview" src={photo.url} alt={photo.name} style={{ left: 'calc(50% + ' + pose.x + '%)', top: 'calc(50% + ' + pose.y + '%)', opacity: pose.opacity, transform: 'translate(-50%, -50%) rotate(' + pose.rotation + 'deg) scale(' + pose.scale + ')' }} />;
                })}
                {titleEnabled && previewTimelineTime >= titleStart && previewTimelineTime < titleStart + titleDuration && <div className="title-overlay visible" style={{ fontSize: titleSize / 2, color: titleColor, fontFamily: titleFont, WebkitTextStroke: titleOutline > 0 ? Math.min(2, titleOutline / 3) + 'px rgba(0,0,0,.85)' : '0 transparent', textShadow: titleShadow ? '0 3px 12px rgba(0,0,0,.75)' : 'none', background: titleBackground ? 'rgba(5,12,16,.72)' : 'transparent', padding: titleBackground ? '8px 16px' : '0', opacity: previewPose.opacity, left: 'calc(50% + ' + previewPose.x + '%)', top: 'calc(82% + ' + previewPose.y + '%)', transform: 'translate(-50%,-50%) rotate(' + previewPose.rotation + 'deg) scale(' + previewPose.scale + ')' }}>{title}</div>}
                {!photoClips.some(photo => previewTimelineTime >= photo.timelineStart && previewTimelineTime < photo.timelineStart + photo.duration) && <div className="preview-empty"><b>No image at this point</b><small>Move the playhead to an image clip.</small></div>}
              </div>
            ) : (
              <button
                className="preview-empty"
                onClick={() => fileRef.current?.click()}
              >
                <span>
                  <ImagePlus size={28} />
                </span>
                <b>Start your first edit</b>
                <small>Import a video to begin building your timeline.</small>
                <em>
                  <Upload size={14} /> Import media
                </em>
              </button>
            )}
            {photoClips.map(photo => <img key={photo.id} ref={element => { if (element) photoSourceRefs.current.set(photo.id, element); else photoSourceRefs.current.delete(photo.id); }} className="photo-export-source" src={photo.url} alt="" />)}
          </div>
          <div className="transport">
            <div className="time-readout">
              {fmt(playhead)} <span>/ {fmt(current?.duration || 0)}</span>
            </div>
            <div className="transport-controls">
              <button
                onClick={() => jump(current?.start || 0)}
                title="Go to clip start"
              >
                <SkipBack size={16} />
              </button>
              <button
                className="play-control"
                onClick={togglePlay}
                disabled={!current}
              >
                {playing ? (
                  <Pause size={17} />
                ) : (
                  <Play size={17} fill="currentColor" />
                )}
              </button>
              <button
                onClick={() => jump(current?.end || 0)}
                title="Go to clip end"
              >
                <SkipForward size={16} />
              </button>
            </div>
            <div className="transport-right">
              <Volume2 size={15} />
              <span>Preview</span>
            </div>
          </div>
          <section className="timeline-panel">
            <div className="timeline-head">
              <div className="timeline-label">
                <Layers3 size={15} />
                <b>TIMELINE</b>
                <span>
                  {clips.length} clips · {fmt(total)}
                </span>
              </div>
              <div className="timeline-actions">
                <button onClick={undoEdit} disabled={!historyRef.current.past.length} title="Undo edit" aria-label="Undo"><Undo2 size={15} /></button>
                <button onClick={redoEdit} disabled={!historyRef.current.future.length} title="Redo edit" aria-label="Redo"><Redo2 size={15} /></button>
                <span className="history-count">{historyRef.current.past.length}/50</span>
                <button
                  onClick={splitClip}
                  disabled={!current}
                  title="Split at playhead"
                >
                  <Scissors size={15} /> Split
                </button>
                <button
                  onClick={deleteClip}
                  disabled={!current}
                  title="Delete selected clip"
                >
                  <Trash2 size={14} />
                </button>
                <button
                  onClick={startFreshProject}
                  disabled={!clips.length && !music && !photoClips.length}
                  title="Clear this project and start fresh"
                >
                  <RotateCcw size={14} /> New
                </button>
                <span className="thin-divider" />
                <button
                  onClick={() =>
                    setTimelineScale(Math.max(0.6, timelineScale - 0.2))
                  }
                >
                  <ZoomOut size={14} />
                </button>
                <button
                  onClick={() =>
                    setTimelineScale(Math.min(2.4, timelineScale + 0.2))
                  }
                >
                  <ZoomIn size={14} />
                </button>
              </div>
            </div>
            <div className="timeline-shortcut-hint" aria-label="Keyboard shortcuts">
              <span><kbd>Space</kbd> Play / pause</span>
              <span><kbd>S</kbd> Split</span>
              <span><kbd>Del</kbd> Delete clip</span>
              <span><kbd>Ctrl/⌘ Z</kbd> Undo</span>
              <span><kbd>← →</kbd> Nudge playhead · <kbd>Shift</kbd> 1s</span>
            </div>
            <div className="tracks-scroll" style={{ '--timeline-grid-size': `${TIMELINE_PIXELS_PER_SECOND * timelineScale}px` } as React.CSSProperties}>
              <div className="ruler" style={{ width: `calc(var(--track-label-width, 145px) + ${timelineContentWidth}px)` }}>
                {Array.from({ length: rulerTickCount }, (_, index) => index * rulerStep).map(second => (
                  <span key={second} style={{ left: `calc(var(--track-label-width, 145px) + ${second * TIMELINE_PIXELS_PER_SECOND * timelineScale}px)` }}>{fmt(second)}</span>
                ))}
              </div>
              <div className="track-row">
                {videoTrackIds.map((trackId, trackIndex) => (
                  <div className="track-row" key={trackId}>
                    <div className="track-name"><Video size={14} /> Video {trackIndex + 1}</div>
                    <div className="track-lane video-track-lane" data-track-id={trackId} style={{ minWidth: timelineContentWidth }}
                      onPointerMove={event => {
                        const drag = timelineDragRef.current;
                        if (!drag || drag.pointerId !== event.pointerId) return;
                        const delta = (event.clientX - drag.originX) / (TIMELINE_PIXELS_PER_SECOND * timelineScale);
                        if (Math.abs(event.clientX - drag.originX) > 4) drag.moved = true;
                        const movingClip = clips.find(clip => clip.id === drag.id);
                        if (drag.mode === 'move' && movingClip) {
                          const proposedStart = Math.max(0, Math.round((drag.originTimelineStart + delta) * 100) / 100);
                          const snapped = snapTimelineStart(proposedStart, drag.originEnd - drag.originStart, movingClip.id, clips, photoClips, previewTimelineTime, timelineScale);
                          setSnapGuide(snapped.guide);
                          const nextStart = snapped.start;
                          setClips(old => old.map(clip => clip.id === drag.id ? { ...clip, timelineStart: nextStart, ...(clip.transition ? { transition: { ...clip.transition, originalTimelineStart: nextStart + clip.transition.duration } } : {}) } : clip));
                        } else setClips(old => old.map(clip => {
                          if (clip.id !== drag.id) return clip;
                          if (drag.mode === 'move') return clip;
                          if (drag.mode === 'trim-start') {
                            const bounded = Math.max(-drag.originTimelineStart, Math.min(delta, drag.originEnd - drag.originStart - 0.15));
                            return { ...clip, start: Math.round((drag.originStart + bounded) * 100) / 100, timelineStart: Math.round((drag.originTimelineStart + bounded) * 100) / 100 };
                          }
                          const nextEnd = Math.max(drag.originStart + 0.15, Math.min(drag.originEnd + delta, clip.duration || drag.originEnd));
                          return { ...clip, end: Math.round(nextEnd * 100) / 100 };
                        }));
                      }}
                      onPointerUp={event => {
                        const drag = timelineDragRef.current;
                        if (!drag || drag.pointerId !== event.pointerId) return;
                        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-track-id]') as HTMLElement | null;
                        const targetTrack = target?.dataset.trackId;
                        if (drag.mode === 'move' && targetTrack && videoTrackIds.includes(targetTrack)) {
                          setClips(old => old.map(clip => clip.id === drag.id ? { ...clip, trackId: targetTrack } : clip));
                        }
                        timelineDragRef.current = null;
                        setSnapGuide(null);
                        if (drag.moved) notify(drag.mode === 'move' ? (targetTrack ? 'Clip position and track updated' : 'Clip position updated') : 'Clip edge trimmed');
                      }} onPointerCancel={() => { timelineDragRef.current = null; setSnapGuide(null); }}>
                      {snapGuide !== null && <div className="timeline-snap-guide" style={{ left: snapGuide * TIMELINE_PIXELS_PER_SECOND * timelineScale }} aria-hidden="true" />}
                      {clips.map((c, i) => c.trackId === trackId || (!c.trackId && trackId === 'video-1') ? (
                        <div key={c.id} data-clip-index={i} role="button" tabIndex={0} aria-label={`Select ${c.name}; drag to reposition or move to another video track; drag either edge to trim`} className={'timeline-clip ' + (i === selected ? 'clip-selected' : '')}
                          style={{ position: 'absolute', left: Math.max(0, (c.timelineStart || 0) * TIMELINE_PIXELS_PER_SECOND * timelineScale), width: Math.max(12, (c.end - c.start) * TIMELINE_PIXELS_PER_SECOND * timelineScale) }}
                          onPointerDown={event => startTimelineDrag(event, c, 'move', i)}
                          onClick={() => selectClip(i)}
                          onKeyDown={event => { if(event.key==='Enter' || event.key===' ') selectClip(i); }}>
                          <button type="button" className="clip-edge-handle clip-edge-start" aria-label={`Trim start of ${c.name}`} title="Drag to trim start" onPointerDown={event => startTimelineDrag(event, c, 'trim-start', i)} />
                          <span className="clip-film"><i/><i/><i/><i/><i/><i/></span><b>{c.name}</b><small>{fmt(c.end-c.start)}</small>{c.transition && <span className="clip-transition-marker">↔ {c.transition.duration.toFixed(1)}s</span>}
                          <button className="clip-remove" aria-label={`Remove ${c.name}`} title="Remove clip" onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();removeClipById(c.id);}}>×</button>
                          <button type="button" className="clip-edge-handle clip-edge-end" aria-label={`Trim end of ${c.name}`} title="Drag to trim end" onPointerDown={event => startTimelineDrag(event, c, 'trim-end', i)} />
                        </div>
                      ) : null)}
                      {!clips.some(c => (c.trackId || 'video-1') === trackId) && <span className="track-drop-hint">Drop clips here</span>}
                    </div>
                  </div>
                ))}
              </div>
              <div className="track-row">
                <div className="track-name"><ImageIcon size={14} /> Images</div>
                <div className="track-lane photo-track-lane" onPointerMove={event => {
                  const drag = photoTimelineDragRef.current;
                  if (!drag || drag.pointerId !== event.pointerId) return;
                  const delta = (event.clientX - drag.originX) / (TIMELINE_PIXELS_PER_SECOND * timelineScale);
                  if (Math.abs(event.clientX - drag.originX) > 4) drag.moved = true;
                  const movingPhoto = photoClips.find(photo => photo.id === drag.id);
                  if (movingPhoto) { const snapped = snapTimelineStart(Math.max(0, drag.originStart + delta), movingPhoto.duration, movingPhoto.id, clips, photoClips, previewTimelineTime, timelineScale); setSnapGuide(snapped.guide); setPhotoClips(old => old.map(photo => photo.id === drag.id ? { ...photo, timelineStart: snapped.start } : photo)); }
                }} onPointerUp={event => { const drag = photoTimelineDragRef.current; if (!drag || drag.pointerId !== event.pointerId) return; photoTimelineDragRef.current = null; setSnapGuide(null); if (drag.moved) notify('Image clip position updated.'); }} onPointerCancel={() => { photoTimelineDragRef.current = null; setSnapGuide(null); }}>
                  {snapGuide !== null && <div className="timeline-snap-guide" style={{ left: snapGuide * TIMELINE_PIXELS_PER_SECOND * timelineScale }} aria-hidden="true" />}
                  {photoClips.map(photo => <div key={photo.id} className={'timeline-photo ' + (selectedPhotoId === photo.id ? 'clip-selected' : '')} style={{ position: 'absolute', left: photo.timelineStart * TIMELINE_PIXELS_PER_SECOND * timelineScale, width: Math.max(12, photo.duration * TIMELINE_PIXELS_PER_SECOND * timelineScale) }} onPointerDown={event => { event.stopPropagation(); photoTimelineDragRef.current = { id: photo.id, pointerId: event.pointerId, originX: event.clientX, originStart: photo.timelineStart, moved: false }; setSelectedPhotoId(photo.id); event.currentTarget.setPointerCapture(event.pointerId); }}><ImageIcon size={13} /><b>{photo.name}</b><small>{fmt(photo.duration)}</small></div>)}
                  {!photoClips.length && <span className="drop-hint">Import photos to add image clips</span>}
                </div>
              </div>
              {photoClips.find(photo => photo.id === selectedPhotoId) && (() => {
                const selectedPhoto = photoClips.find(photo => photo.id === selectedPhotoId)!;
                return <div className="clip-trim photo-clip-controls">
                  <div className="trim-title"><span>IMAGE CLIP · {selectedPhoto.name}</span><span>{fmt(selectedPhoto.timelineStart)} · {fmt(selectedPhoto.duration)}</span></div>
                  <label>START <input type="range" min="0" max={Math.max(10, total + 30)} step="0.1" value={selectedPhoto.timelineStart} onChange={event => setPhotoClips(old => old.map(photo => photo.id === selectedPhoto.id ? { ...photo, timelineStart: Number(event.target.value) } : photo))} /><b>{fmt(selectedPhoto.timelineStart)}</b></label>
                  <label>DURATION <input type="range" min="0.5" max="30" step="0.5" value={selectedPhoto.duration} onChange={event => setPhotoClips(old => old.map(photo => photo.id === selectedPhoto.id ? { ...photo, duration: Number(event.target.value) } : photo))} /><b>{fmt(selectedPhoto.duration)}</b></label>
                  {(() => { const pose = photoPoseAt(selectedPhoto, previewTimelineTime); return <>
                    <label>HORIZONTAL <input type="range" min="-50" max="50" step="1" value={pose.x} onChange={event => updatePhotoKeyframe(selectedPhoto.id, 'x', Number(event.target.value))} /><b>{Math.round(pose.x)}%</b></label>
                    <label>VERTICAL <input type="range" min="-50" max="50" step="1" value={pose.y} onChange={event => updatePhotoKeyframe(selectedPhoto.id, 'y', Number(event.target.value))} /><b>{Math.round(pose.y)}%</b></label>
                    <label>SCALE <input type="range" min="0.2" max="3" step="0.05" value={pose.scale} onChange={event => updatePhotoKeyframe(selectedPhoto.id, 'scale', Number(event.target.value))} /><b>{pose.scale.toFixed(2)}×</b></label>
                    <label>ROTATION <input type="range" min="-180" max="180" step="1" value={pose.rotation} onChange={event => updatePhotoKeyframe(selectedPhoto.id, 'rotation', Number(event.target.value))} /><b>{Math.round(pose.rotation)}°</b></label>
                    <label>OPACITY <input type="range" min="0" max="1" step="0.01" value={pose.opacity} onChange={event => updatePhotoKeyframe(selectedPhoto.id, 'opacity', Number(event.target.value))} /><b>{Math.round(pose.opacity * 100)}%</b></label>
                  </>; })()}
                  <div className="photo-keyframe-tools">
                    <div className="animation-heading"><b>IMAGE ANIMATION</b><span>{selectedPhoto.keyframes?.length || 0} keyframes</span></div>
                    <button className="keyframe-save" onClick={addPhotoKeyframe}>＋ Add / update image keyframe</button>
                    <button className="keyframe-delete" onClick={removePhotoKeyframe} disabled={!selectedPhoto.keyframes?.length}>Remove keyframe near playhead</button>
                    <div className="keyframe-list">{(selectedPhoto.keyframes || []).map(key => <span key={key.time}>◆ {fmt(key.time)}</span>)}{!selectedPhoto.keyframes?.length && <small>Move the playhead, adjust an image property, then add another keyframe to animate it.</small>}</div>
                  </div>
                  <div className="trim-buttons"><button onClick={() => setPhotoClips(old => old.map(photo => photo.id === selectedPhoto.id ? { ...photo, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, keyframes: [] } : photo))}>Reset transform & animation</button><button onClick={() => removePhotoOverlay(selectedPhoto.id)}><Trash2 size={13} /> Remove image clip</button></div>
                </div>;
              })()}
              <div className="track-row">
                <div className="track-name">
                  <Type size={14} /> Text
                </div>
                <div className="track-lane">
                  {titleEnabled && (
                    <div className="timeline-overlay" style={{ position: 'absolute', left: titleStart * TIMELINE_PIXELS_PER_SECOND * timelineScale, width: Math.max(12, titleDuration * TIMELINE_PIXELS_PER_SECOND * timelineScale) }}>
                      <Type size={13} />{title || 'Title overlay'}
                    </div>
                  )}
                </div>
              </div>
              <div className="track-row">
                <div className="track-name"><Captions size={14} /> Captions</div>
                <div className="track-lane caption-track-lane" onPointerMove={event => {
                  const drag = captionTimelineDragRef.current;
                  if (!drag || drag.pointerId !== event.pointerId) return;
                  const delta = (event.clientX - drag.originX) / (TIMELINE_PIXELS_PER_SECOND * timelineScale);
                  if (Math.abs(event.clientX - drag.originX) > 4) drag.moved = true;
                  setCaptionClips(old => old.map(caption => caption.id === drag.id ? { ...caption, start: Math.max(0, drag.originStart + delta), end: Math.max(0, drag.originStart + delta) + (caption.end - caption.start) } : caption));
                }} onPointerUp={event => {
                  const drag = captionTimelineDragRef.current;
                  if (!drag || drag.pointerId !== event.pointerId) return;
                  captionTimelineDragRef.current = null;
                  if (drag.moved) notify('Caption position updated.');
                }} onPointerCancel={() => { captionTimelineDragRef.current = null; }}>
                  {captionClips.map(caption => <div key={caption.id} className="timeline-caption-clip" title={caption.text + ' · double-click to edit'} style={{ position: 'absolute', left: caption.start * TIMELINE_PIXELS_PER_SECOND * timelineScale, width: Math.max(18, (caption.end - caption.start) * TIMELINE_PIXELS_PER_SECOND * timelineScale), minWidth: 18, height: 30, top: 7, overflow: 'hidden', borderRadius: 5, background: selectedCaptionId === caption.id ? '#e5a83b' : '#8061c9', color: '#fff', padding: '6px 7px', fontSize: 10, whiteSpace: 'nowrap', cursor: 'grab', border: selectedCaptionId === caption.id ? '2px solid #fff' : '1px solid rgba(255,255,255,.25)', boxSizing: 'border-box' }} onPointerDown={event => { event.stopPropagation(); setSelectedCaptionId(caption.id); captionTimelineDragRef.current = { id: caption.id, pointerId: event.pointerId, originX: event.clientX, originStart: caption.start, moved: false }; event.currentTarget.setPointerCapture(event.pointerId); }} onDoubleClick={event => { event.stopPropagation(); const next = window.prompt('Edit caption text', caption.text); if (next !== null && next.trim()) setCaptionClips(old => old.map(item => item.id === caption.id ? { ...item, text: next.trim().slice(0, 500) } : item)); }}>
                    {caption.text}
                    <button type="button" aria-label="Delete caption" title="Delete caption" onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); setCaptionClips(old => old.filter(item => item.id !== caption.id)); if (selectedCaptionId === caption.id) setSelectedCaptionId(''); }} style={{ marginLeft: 6, border: 0, background: 'rgba(0,0,0,.28)', color: '#fff', borderRadius: 3, cursor: 'pointer' }}>×</button>
                  </div>)}
                  {!captionClips.length && <span className="drop-hint">Transcribe a clip, then add its timed captions here</span>}
                </div>
              </div>
              <div className="track-row">
                <div className="track-name">
                  <Sparkles size={14} /> Motion
                </div>
                <div className="track-lane keyframe-lane">
                  {animationKeys.map(key => (
                    <button
                      key={key.time}
                      className="keyframe-diamond"
                      title={'Keyframe at ' + fmt(key.time)}
                      onClick={() => {
                        jump(key.time);
                        setAnimationPose({
                          x: key.x,
                          y: key.y,
                          scale: key.scale,
                          rotation: key.rotation,
                          opacity: key.opacity,
                        });
                      }}
                      style={{
                        left: Math.max(0, key.time * TIMELINE_PIXELS_PER_SECOND * timelineScale),
                      }}
                    >
                      ◆
                    </button>
                  ))}
                  {!animationKeys.length && (
                    <span className="drop-hint">
                      Add keyframes from the Text panel
                    </span>
                  )}
                </div>
              </div>
              <div className="track-row">
                <div className="track-name">
                  <AudioLines size={14} /> Music
                </div>
                <div className="track-lane">
                  {music && (
                    <div
                      className="timeline-audio"
                      style={{
                        width: Math.max(12, total * TIMELINE_PIXELS_PER_SECOND * timelineScale),
                      }}
                    >
                      <AudioLines size={13} />
                      {music.name}
                    </div>
                  )}
                </div>
              </div>
              <div className="track-row">
                <div className="track-name">
                  <Sparkles size={14} /> SFX
                </div>
                <div className="track-lane sfx-track-lane" onPointerMove={event => {
                  const drag = soundEffectDragRef.current;
                  if (!drag || drag.pointerId !== event.pointerId) return;
                  const delta = (event.clientX - drag.originX) / (TIMELINE_PIXELS_PER_SECOND * timelineScale);
                  if (Math.abs(event.clientX - drag.originX) > 4) drag.moved = true;
                  const nextStart = Math.max(0, Math.round((drag.originStart + delta) * 20) / 20);
                  setSoundEffects(old => old.map(effect => effect.id === drag.id ? { ...effect, start: nextStart } : effect));
                }} onPointerUp={event => {
                  const drag = soundEffectDragRef.current;
                  if (!drag || drag.pointerId !== event.pointerId) return;
                  soundEffectDragRef.current = null;
                  if (drag.moved) notify('Sound effect moved on the timeline.');
                }} onPointerCancel={() => { soundEffectDragRef.current = null; }}>
                  {soundEffects.map(effect => (
                    <div
                      key={effect.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Move ${effect.name} sound effect on the timeline; use left and right arrow keys to nudge`}
                      className="timeline-audio sfx-clip"
                      onPointerDown={event => {
                        event.stopPropagation();
                        soundEffectDragRef.current = { id: effect.id, pointerId: event.pointerId, originX: event.clientX, originStart: effect.start, moved: false };
                        event.currentTarget.setPointerCapture(event.pointerId);
                      }}
                      onKeyDown={event => {
                        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                        event.preventDefault();
                        const delta = event.key === 'ArrowLeft' ? -0.1 : 0.1;
                        setSoundEffects(old => old.map(item => item.id === effect.id ? { ...item, start: Math.max(0, Math.round((item.start + delta) * 100) / 100) } : item));
                      }}
                      style={{
                        marginLeft: Math.max(0, effect.start * TIMELINE_PIXELS_PER_SECOND * timelineScale),
                        width: Math.max(55, effect.duration * TIMELINE_PIXELS_PER_SECOND * timelineScale),
                        touchAction: 'none',
                        cursor: 'grab',
                      }}
                    >
                      <AudioLines size={13} />
                      {effect.name}
                    </div>
                  ))}
                  {!soundEffects.length && (
                    <span className="drop-hint">
                      Add a sound effect from the Audio library
                    </span>
                  )}
                </div>
              </div>
              {current && (
                <div
                  className="playhead-line"
                  style={{
                    left: 'var(--track-label-width, 145px)',
                    transform: `translateX(${Math.max(0, timelinePlayhead * TIMELINE_PIXELS_PER_SECOND * timelineScale)}px)`,
                  }}
                />
              )}
            </div>
            {current && (
              <div className="clip-trim">
                <div className="trim-title">
                  <span>SELECTED CLIP · {current.name}</span>
                  <span>
                    {fmt(current.start)} — {fmt(current.end)}
                  </span>
                </div>
                <label>
                  IN{' '}
                  <input
                    type="range"
                    min="0"
                    max={Math.max(0.1, current.end - 0.15)}
                    step=".05"
                    value={current.start}
                    onChange={e => trimStart(Number(e.target.value))}
                  />
                  <b>{fmt(current.start)}</b>
                </label>
                <label>
                  OUT{' '}
                  <input
                    type="range"
                    min={current.start + 0.15}
                    max={current.duration || current.end}
                    step=".05"
                    value={current.end}
                    onChange={e => trimEnd(Number(e.target.value))}
                  />
                  <b>{fmt(current.end)}</b>
                </label>
                <div className="trim-buttons">
                  <button onClick={duplicateClip} title="Create a copy of this clip"><Plus size={13} /> Duplicate clip</button>
                  <button
                    onClick={() => moveClip(-1)}
                    disabled={selected === 0}
                  >
                    <ArrowUp size={13} /> Move earlier
                  </button>
                  <button
                    onClick={() => moveClip(1)}
                    disabled={selected === clips.length - 1}
                  >
                    <ArrowDown size={13} /> Move later
                  </button>
                </div>
              </div>
            )}
          </section>
        </main>

        <aside className="inspector">
          <div className="inspector-head">
            <span>PROPERTIES</span>
            <Settings2 size={16} />
          </div>
          {current ? (
            <>
              <div className="inspector-preview">
                <div className="mini-video">
                  <Film size={24} />
                </div>
                <b>{current.name}</b>
                <small>Video clip · {fmt(current.end - current.start)}</small>
              </div>
              <div className="inspector-section">
                <b>CLIP</b>
                <div className="property-row clip-position-row">
                  <span>Timeline position</span>
                  <div className="clip-position-control">
                    <input aria-label="Clip timeline position in seconds" type="number" min="0" max="86400" step="0.01" value={(current.timelineStart || 0).toFixed(2)} onChange={event => setClipTimelinePosition(Number(event.target.value))} />
                    <span>sec</span>
                    <button type="button" aria-label="Move clip earlier by 0.1 seconds" title="Move earlier 0.1s" onClick={() => setClipTimelinePosition((current.timelineStart || 0) - 0.1)}>−</button>
                    <button type="button" aria-label="Move clip later by 0.1 seconds" title="Move later 0.1s" onClick={() => setClipTimelinePosition((current.timelineStart || 0) + 0.1)}>+</button>
                  </div>
                </div>
                <div className="property-row">
                  <span>Start</span>
                  <strong>{fmt(current.start)}</strong>
                </div>                <div className="property-row">
                  <span>End</span>
                  <strong>{fmt(current.end)}</strong>
                </div>
                <div className="property-row">
                  <span>Duration</span>
                  <strong>{fmt(current.end - current.start)}</strong>
                </div>
                <label className="control-label">
                  SPEED <b>{speed}×</b>
                </label>
                <input
                  type="range"
                  min=".25"
                  max="2"
                  step=".05"
                  value={speed}
                  onChange={e => setSpeed(Number(e.target.value))}
                />
                <label className="control-label">
                  SELECTED CLIP VOLUME <b>{Math.round((current.volume ?? clipVolume) * 100)}%</b>
                </label>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step=".01"
                  value={current.volume ?? clipVolume}
                  onChange={e => setCurrentClipVolume(Number(e.target.value))}
                />
                <button className="keyframe-delete" onClick={resetCurrentClipVolume} disabled={current.volume === undefined}>Use project default volume</button>
              </div>
              <div className="inspector-section">
                <b>VIDEO TRANSFORM</b>
                <label className="control-label">HORIZONTAL <b>{Math.round(currentVideoPose.x)}%</b></label>
                <input type="range" min="-50" max="50" step="1" value={currentVideoPose.x} onChange={e => updateVideoKeyframe(current.id, 'x', Number(e.target.value))} />
                <label className="control-label">VERTICAL <b>{Math.round(currentVideoPose.y)}%</b></label>
                <input type="range" min="-50" max="50" step="1" value={currentVideoPose.y} onChange={e => updateVideoKeyframe(current.id, 'y', Number(e.target.value))} />
                <label className="control-label">SCALE <b>{currentVideoPose.scale.toFixed(2)}×</b></label>
                <input type="range" min="0.2" max="3" step="0.05" value={currentVideoPose.scale} onChange={e => updateVideoKeyframe(current.id, 'scale', Number(e.target.value))} />
                <label className="control-label">ROTATION <b>{Math.round(currentVideoPose.rotation)}°</b></label>
                <input type="range" min="-180" max="180" step="1" value={currentVideoPose.rotation} onChange={e => updateVideoKeyframe(current.id, 'rotation', Number(e.target.value))} />
                <label className="control-label">OPACITY <b>{Math.round(currentVideoPose.opacity * 100)}%</b></label>
                <input type="range" min="0" max="1" step=".01" value={currentVideoPose.opacity} onChange={e => updateVideoKeyframe(current.id, 'opacity', Number(e.target.value))} />
                <div className="photo-keyframe-tools">
                  <div className="animation-heading"><b>VIDEO ANIMATION</b><span>{current.keyframes?.length || 0} keyframes</span></div>
                  <button className="keyframe-save" onClick={addVideoKeyframe}>＋ Add / update video keyframe</button>
                  <button className="keyframe-delete" onClick={removeVideoKeyframe} disabled={!current.keyframes?.length}>Remove keyframe near playhead</button>
                  <div className="keyframe-list">{(current.keyframes || []).map(key => <span key={key.time}>◆ {fmt(key.time)}</span>)}{!current.keyframes?.length && <small>Adjust a property at the playhead, move the playhead, then adjust it again to animate this clip.</small>}</div>
                </div>
                <button className="keyframe-delete" onClick={() => setClips(old => old.map(item => item.id === current.id ? { ...item, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, keyframes: [] } : item))}>Reset video transform & animation</button>
              </div>
              <div className="inspector-section">
                <b>CLIP TRANSITION</b>
                {current.transition ? <>
                  <div className="property-row"><span>Effect</span><strong>Crossfade</strong></div>
                  <label className="control-label">DURATION <b>{current.transition.duration.toFixed(2)}s</b></label>
                  <input type="range" min="0.15" max={Math.max(0.15, Math.min(2, (((clips.find(item => item.id === current.transition?.fromClipId)?.end || 0) - (clips.find(item => item.id === current.transition?.fromClipId)?.start || 0)) * 0.45), (current.end - current.start) * 0.45))} step="0.05" value={current.transition.duration} onChange={event => updateClipCrossfadeDuration(Number(event.target.value))} />
                  <button className="keyframe-delete" onClick={removeClipCrossfade}>Remove crossfade</button>
                </> : <>
                  <p className="transition-help">Blend this clip with the previous clip on the same track.</p>
                  <button className="keyframe-save" onClick={addClipCrossfade} disabled={!previousTrackClip}>＋ Add 0.75s crossfade</button>
                  {!previousTrackClip && <small>Place a neighbouring clip before this one on the same track to enable transitions.</small>}
                </>}
              </div>
  
            </>
          ) : (
            <div className="inspector-empty">
              <SlidersHorizontal size={22} />
              <b>Nothing selected</b>
              <span>Select a clip to adjust its properties.</span>
            </div>
          )}
          <div className="inspector-bottom">
            <span>
              <CheckCircle2 size={13} /> Edits stay local until export
            </span>
          </div>
        </aside>
      </div>
      <div className={'workspace-jump-tools ' + (workspaceMenuOpen ? 'is-open' : '')}>
        {workspaceMenuOpen && <div className="workspace-jump-menu" role="group" aria-label="Bring editor section into view">
          <div className="workspace-jump-title">Bring into view</div>
          <button onClick={() => bringWorkspaceIntoView('preview')}><Film size={15} /> Preview</button>
          <button onClick={() => bringWorkspaceIntoView('media')}><FolderOpen size={15} /> Media & tools</button>
          <button onClick={() => bringWorkspaceIntoView('timeline')}><Layers3 size={15} /> Timeline</button>
          <button onClick={() => bringWorkspaceIntoView('tools')}><SlidersHorizontal size={15} /> Properties</button>
          <button className="workspace-density-toggle" onClick={() => setWorkspaceCompact(value => !value)}><LayoutGrid size={15} /> {workspaceCompact ? 'Comfortable spacing' : 'Compact workspace'} <span>{workspaceCompact ? 'OFF' : 'ON'}</span></button>
        </div>}
        <button className="workspace-jump-trigger" onClick={() => setWorkspaceMenuOpen(value => !value)} aria-expanded={workspaceMenuOpen} aria-label="Arrange workspace and bring tools into view" title="Arrange workspace"><ChevronUp size={18} /><span>Arrange</span></button>
      </div>
      <button className={'ai-float-button ' + (aiOpen ? 'is-open' : '')} onClick={() => setAiOpen(value => !value)} aria-label="Open AI editing assistant" title="AI editing assistant"><Sparkles size={22} /><span>AI</span></button>
      {aiOpen && <section className="ai-copilot" aria-label="AI editing assistant">
        <div className="ai-copilot-head"><div><span className="ai-orb"><Sparkles size={16} /></span><span><b>AI editor</b><small>{aiBusy ? 'Thinking and editing…' : 'AI provider optional · local editing available'}</small></span></div><button onClick={() => setAiOpen(false)} aria-label="Close AI assistant"><X size={17} /></button></div>
        <div className="ai-copilot-messages">{aiMessages.map((message, index) => <div key={index} className={'ai-message ' + message.role}>{message.text}</div>)}</div>
        <div className="ai-suggestions"><button onClick={() => setAiPrompt('Split here')}>Split here</button><button onClick={() => setAiPrompt('Add title')}>Add title</button><button onClick={() => setAiPrompt('Mute clip')}>Mute clip</button></div>
        <form className="ai-copilot-input" onSubmit={e => { e.preventDefault(); runAiEdit(); }}><input value={aiPrompt} onChange={e => setAiPrompt(e.target.value)} placeholder="Tell AI what to edit…" aria-label="AI edit instruction"/><button type="submit" disabled={!aiPrompt.trim() || aiBusy} aria-label="Send edit instruction">{aiBusy ? <Loader2 className="spin" size={17} /> : <ArrowUp size={17} />}</button></form>
        <small className="ai-copilot-note">AI suggestions need a provider configured by the app owner. Manual editing and local exports work without provider keys.</small>
      </section>}
      <input ref={cloudAssetInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/webm,video/mp4,video/webm,video/quicktime" multiple hidden onChange={e => void uploadCloudAssets(e.target.files)} />
      <input
        ref={fileRef}
        type="file"
        accept="video/*"
        multiple
        hidden
        onChange={e => addFiles(e.target.files)}
      />
      <input ref={photoFileRef} type="file" accept="image/*" multiple hidden onChange={e => { addPhotoOverlay(e.target.files || undefined); e.currentTarget.value = ''; }} />
      <input
        ref={audioFileRef}
        type="file"
        accept="audio/*"
        hidden
        onChange={e => addMusic(e.target.files?.[0])}
      />
      {musicUrl && <audio ref={audioRef} src={musicUrl} loop />}
      {soundEffects.map(effect => (
        <audio
          key={effect.id}
          ref={el => {
            if (el) soundRefs.current.set(effect.id, el);
            else soundRefs.current.delete(effect.id);
          }}
          src={effect.url}
        />
      ))}
      <canvas
        ref={canvasRef}
        width={1280}
        height={720}
        className="export-canvas"
      />
      {toast && (
        <div className="toast">
          <CheckCircle2 size={15} />
          {toast}
        </div>
      )}
      {pickerOpen && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setPickerOpen(false)}>
          <section className="media-picker-dialog" role="dialog" aria-modal="true" aria-label="Choose media" onClick={e => e.stopPropagation()}>
            <div className="dialog-head">
              <div><span className="eyebrow">CREATIVE ENGINE</span><h2>Choose media</h2></div>
              <button className="icon-btn" onClick={() => setPickerOpen(false)} aria-label="Close media picker"><X size={16} /></button>
            </div>
            <div className="picker-tabs">
              {(['recent', 'videos', 'photos'] as const).map(item => <button key={item} className={pickerTab === item ? 'active' : ''} onClick={() => setPickerTab(item)}>{item === 'recent' ? 'Recent' : item[0].toUpperCase() + item.slice(1)}</button>)}
            </div>
            {pickerTab === 'recent' && <div className="picker-choice-grid"><button onClick={() => fileRef.current?.click()}><Film size={22} /><b>Videos</b><small>Choose video files</small></button><button onClick={() => photoFileRef.current?.click()}><ImageIcon size={22} /><b>Photos</b><small>Add image timeline clips</small></button></div>}
            {pickerTab === 'videos' && <div className="picker-empty"><Film size={30} /><b>Choose videos from your device</b><button className="export-btn" onClick={() => fileRef.current?.click()}>Browse videos</button><small>Multiple video files can be selected.</small></div>}
            {pickerTab === 'photos' && <div className="picker-empty"><ImageIcon size={30} /><b>Add image clips to your timeline</b><button className="export-btn" onClick={() => photoFileRef.current?.click()}>Browse photos</button><small>Select multiple images. Each becomes an independent 5-second clip you can move on the Images track.</small></div>}
          </section>
        </div>
      )}
      {exportSettingsOpen && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setExportSettingsOpen(false)}>
          <section className="export-settings-dialog" role="dialog" aria-modal="true" aria-label="Export settings" onClick={e => e.stopPropagation()}>
            <div className="dialog-head"><div><span className="eyebrow">OUTPUT SETTINGS</span><h2>Export video</h2></div><button className="icon-btn" onClick={() => setExportSettingsOpen(false)} aria-label="Close"><X size={16} /></button></div>
            <label>Resolution<select value={exportResolution} onChange={e => setExportResolution(e.target.value)}><option value="540p">540p · smaller file</option><option value="720p">720p · balanced</option><option value="1080p">1080p · larger file</option></select></label>
            <label>Frame rate<select value={exportFps} onChange={e => setExportFps(Number(e.target.value))}><option value={24}>24 fps</option><option value={30}>30 fps</option><option value={60}>60 fps</option></select></label>
            <label>Bitrate<select value={exportBitrate} onChange={e => setExportBitrate(Number(e.target.value))}><option value={4}>4 Mbps</option><option value={8}>8 Mbps</option><option value={12}>12 Mbps</option><option value={16}>16 Mbps</option></select></label>
            <label>File format<select value={exportFormat} onChange={e => setExportFormat(e.target.value as 'auto' | 'mp4' | 'webm')}><option value="auto">Auto · best supported</option><option value="mp4" disabled={!mp4Mime}>MP4 {!mp4Mime ? '· not supported here' : ''}</option><option value="webm" disabled={!webmMime}>WebM {!webmMime ? '· not supported here' : ''}</option></select></label>
            <div className="export-format-note"><b>Format: {exportFormat === 'auto' ? (mp4Mime ? 'Auto · MP4 preferred' : 'Auto · WebM fallback') : exportFormat.toUpperCase()}</b><span>{mp4Mime ? 'MP4 recording is available in this browser. Auto selects MP4 first; WebM remains available when supported.' : 'This browser does not report MP4 recording support. Auto uses WebM when available. GIF and AI UHD enhancement are not connected yet.'}</span></div>
            <div className="export-format-note"><b>{completedExports < 3 ? 'Clean exports remaining: ' + (3 - completedExports) : 'Free export watermark active'}</b><span>{completedExports < 3 ? 'Your first three successful free exports are watermark-free. Active Basic, Creator and Studio subscribers also receive watermark-free exports. Failed or cancelled exports do not count.' : 'Free exports include a small Creative Engine watermark after the first three. Active Basic, Creator and Studio subscribers receive clean exports until their plan expires.'}</span></div>
            <div className="export-estimate"><span>Estimated duration</span><b>{fmt(exportDurationEstimate)}</b><span>Approximate file size</span><b>{(exportDurationEstimate * exportBitrate / 8).toFixed(1)} MB</b><small>Actual size varies with motion, audio and browser encoder efficiency.</small></div>
            <button className="export-btn export-confirm" disabled={exporting || (!clips.length && !photoClips.length)} onClick={() => { setExportSettingsOpen(false); void exportVideo(); }}><Download size={15} /> Export {exportFormat === 'auto' ? 'Video' : exportFormat.toUpperCase()}</button>
          </section>
        </div>
      )}
      {overlay && (
        <div
          className="dialog-backdrop"
          role="presentation"
          onClick={() => setOverlay(null)}
        >
          <section
            className="editor-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="dialog-title"
            onClick={e => e.stopPropagation()}
          >
            <div className="dialog-head">
              <div>
                <span className="eyebrow">CREATIVE ENGINE</span>
                <h2 id="dialog-title">
                  {overlay === 'settings' ? 'Project settings' : 'Quick help'}
                </h2>
              </div>
              <button
                className="icon-btn"
                onClick={() => setOverlay(null)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            {overlay === 'settings' ? (
              <div className="dialog-content">
                <p>
                  Changes apply to this editor and are saved locally in this
                  browser.
                </p>
                <section className="editor-appearance" aria-label="Appearance settings">
                  <div className="editor-appearance-title"><Palette size={16} /><b>Workspace appearance</b></div>
                  <div className="editor-appearance-modes">
                    <button type="button" className={themeMode === 'dark' ? 'selected' : ''} aria-pressed={themeMode === 'dark'} onClick={() => setThemeMode('dark')}><Moon size={16} /> Dark</button>
                    <button type="button" className={themeMode === 'light' ? 'selected' : ''} aria-pressed={themeMode === 'light'} onClick={() => setThemeMode('light')}><Sun size={16} /> Light</button>
                  </div>
                  <div className="editor-appearance-current"><i className="swatch mint" /><span>Mint accent</span><small>Free · Current theme</small></div>
                  <p className="editor-appearance-note">Cobalt, Violet, Amber and Rose themes are reserved for Premium. They are previews only until Premium access is available.</p>
                </section>
                <div className="dialog-stat">
                  <span>Project</span>
                  <b>{projectName || 'Untitled project'}</b>
                </div>
                <div className="dialog-stat">
                  <span>Local autosave</span>
                  <b>{saveState}</b>
                </div>
                <div className="dialog-actions">
                  <button
                    onClick={() => {
                      setZoom(1);
                      setVisualFilter('none');
                      setSpeed(1);
                      notify('Preview settings reset');
                    }}
                  >
                    Reset preview & effects
                  </button>
                  <button
                    onClick={() => {
                      setClipVolume(1);
                      setMusicVolume(0.55);
                      notify('Audio levels reset');
                    }}
                  >
                    Reset audio levels
                  </button>
                </div>
                <small>
                  Local autosave stays on this device. Sign in from Projects to save and manage private cloud projects across devices, including version history. Cloud packages are limited to 4.5 MB; use portable .ceproject export for larger projects.
                </small>
              </div>
            ) : (
              <div className="dialog-content">
                <h3>Start editing</h3>
                <ol>
                  <li>
                    Choose <b>Media</b> and import one or more video files.
                  </li>
                  <li>
                    Select a clip, then trim its IN and OUT points below the
                    timeline.
                  </li>
                  <li>
                    Use Split, Move earlier/later and Delete to arrange clips.
                  </li>
                  <li>
                    Add your own music or built-in sound effects in <b>Audio</b>
                    .
                  </li>
                  <li>
                    Add titles and keyframes in <b>Text</b>; choose looks and
                    speed in <b>Effects</b>.
                  </li>
                  <li>Export downloads MP4 when supported, otherwise WebM, or the format you select in Export settings.</li>
                </ol>
                <h3>Keyboard shortcuts</h3>
                <ul>
                  <li><b>Space</b> Play or pause</li>
                  <li><b>S</b> Split the selected clip at the playhead</li>
                  <li><b>Delete / Backspace</b> Remove the selected video clip</li>
                  <li><b>Ctrl/⌘ + Z</b> Undo · <b>Ctrl/⌘ + Shift + Z</b> or <b>Ctrl + Y</b> Redo</li>
                  <li><b>Ctrl/⌘ + D</b> Duplicate the selected clip</li>
                  <li><b>← / →</b> Move the playhead by 0.1 seconds · hold <b>Shift</b> for 1 second</li>
                </ul>
                <div className="help-note">
                  Manual editing, local saving and browser export do not use AI
                  credits. MP4 availability depends on your browser's recording
                  support; server rendering and AI UHD enhancement are not connected.
                </div>
              </div>
            )}
            <div className="dialog-footer">
              <button onClick={() => setOverlay(null)}>Close</button>
            </div>
          </section>
        </div>
      )}
      {exportMessage && (
        <div className="export-status" role="status" aria-live="polite">
          <div className="export-status-main">
            <span>{exportMessage}</span>
            {exporting && <div className="export-progress-track"><span style={{ width: exportProgress + '%' }} /></div>}
          </div>
          <div className="export-status-actions">
            {exporting ? <button onClick={() => { exportStopRef.current = true; exportCancelWaitRef.current?.(); setExportMessage('Cancelling export…'); }}>Cancel</button> : <button onClick={() => setExportMessage('')} aria-label="Dismiss export message"><X size={14} /></button>}
          </div>
        </div>
      )}
    </div>
  );
}
