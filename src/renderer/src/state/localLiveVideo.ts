/**
 * 1 fps live camera or screen/window video capture for vision-capable Local
 * Live calls (MiniCPM-o 5.5 map.realtime and omni front models).
 *
 * Strictly video-only (`audio: false`) so the call's microphone and speaker
 * AudioContext remain untouched. Encodes each frame off-screen at <= 1280 px
 * and <= 190 KB JPEG (matching the phone's LiveVoicePhotoFrame limits).
 */

export type LiveVideoSource = 'camera' | 'screen'

export const LIVE_VIDEO_INTERVAL_MS = 1000
export const MAX_VIDEO_FRAME_BYTES = 190_000
export const VIDEO_LONGEST_SIDES = [1280, 960, 640] as const
export const VIDEO_JPEG_QUALITIES = [0.7, 0.5, 0.35] as const

export interface VideoCaptureDeps {
  getCameraStream?: () => Promise<MediaStream>
  getScreenStream?: () => Promise<MediaStream>
  encodeElement?: (video: HTMLVideoElement) => string | null
  intervalMs?: number
}

/** Scales `width x height` so the longest edge is at most `maxSide`, never upscaling. */
export function scaledDimensions(width: number, height: number, maxSide: number): { width: number; height: number } {
  if (width <= 0 || height <= 0 || maxSide <= 0) return { width: 0, height: 0 }
  const longest = Math.max(width, height)
  const factor = Math.min(1, maxSide / longest)
  return {
    width: Math.max(1, Math.round(width * factor)),
    height: Math.max(1, Math.round(height * factor))
  }
}

/** Decoded byte length of a raw base64 payload (without data: prefix). */
export function base64ByteLength(b64: string): number {
  const clean = b64.trim()
  if (!clean) return 0
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding)
}

/** Encodes the current frame of a `<video>` element into a base64 JPEG <= 190 KB. */
export function encodeVideoElementToJpegBase64(video: HTMLVideoElement): string | null {
  const srcW = video.videoWidth || 640
  const srcH = video.videoHeight || 480
  if (srcW <= 0 || srcH <= 0) return null
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  for (const side of VIDEO_LONGEST_SIDES) {
    const { width, height } = scaledDimensions(srcW, srcH, side)
    canvas.width = width
    canvas.height = height
    ctx.drawImage(video, 0, 0, width, height)
    for (const quality of VIDEO_JPEG_QUALITIES) {
      const url = canvas.toDataURL('image/jpeg', quality)
      const comma = url.indexOf(',')
      if (comma < 0) continue
      const b64 = url.slice(comma + 1)
      if (b64 && base64ByteLength(b64) <= MAX_VIDEO_FRAME_BYTES) return b64
    }
  }
  return null
}

export class LocalLiveVideoSession {
  stream: MediaStream | null = null
  source: LiveVideoSource | null = null
  private videoEl: HTMLVideoElement | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private starting = 0

  constructor(
    private onState: (active: boolean, source: LiveVideoSource, stream: MediaStream | null) => void,
    private onFrame: (jpegBase64: string, source: LiveVideoSource) => void,
    private onError?: (error: unknown) => void,
    private deps: VideoCaptureDeps = {}
  ) {}

  get active(): boolean {
    return this.stream !== null && this.source !== null
  }

  get currentSource(): LiveVideoSource | null {
    return this.source
  }

  async start(source: LiveVideoSource): Promise<boolean> {
    this.stop()
    const token = ++this.starting
    try {
      const getStream =
        source === 'camera'
          ? (this.deps.getCameraStream ??
            (() =>
              navigator.mediaDevices.getUserMedia({
                video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 5, max: 10 } },
                audio: false
              })))
          : (this.deps.getScreenStream ??
            (() =>
              navigator.mediaDevices.getDisplayMedia({
                video: { frameRate: { ideal: 2, max: 5 } },
                audio: false
              })))
      const mediaStream = await getStream()
      if (token !== this.starting) {
        mediaStream.getTracks().forEach(track => track.stop())
        return false
      }
      const videoTrack = mediaStream.getVideoTracks()[0]
      if (!videoTrack) {
        mediaStream.getTracks().forEach(track => track.stop())
        this.onError?.(new Error('No video track available'))
        return false
      }
      videoTrack.addEventListener('ended', () => {
        if (this.stream === mediaStream) this.stop()
      })
      this.stream = mediaStream
      this.source = source

      const el = document.createElement('video')
      el.muted = true
      el.playsInline = true
      el.autoplay = true
      try {
        el.srcObject = mediaStream
      } catch {
        /* headless DOM test double */
      }
      this.videoEl = el
      try {
        await Promise.resolve(el.play()).catch(() => undefined)
      } catch {
        /* autoplay / headless DOM */
      }
      if (token !== this.starting || this.stream !== mediaStream) {
        try {
          el.pause()
        } catch {
          /* headless DOM */
        }
        try {
          el.srcObject = null
        } catch {
          /* headless DOM */
        }
        if (this.stream !== mediaStream) {
          mediaStream.getTracks().forEach(track => track.stop())
        }
        return false
      }
      if (this.timer) {
        clearInterval(this.timer)
        this.timer = null
      }

      this.onState(true, source, mediaStream)
      this.captureTick()
      this.timer = setInterval(() => this.captureTick(), this.deps.intervalMs ?? LIVE_VIDEO_INTERVAL_MS)
      return true
    } catch (err) {
      this.onError?.(err)
      return false
    }
  }

  private captureTick(): void {
    if (!this.videoEl || !this.source || !this.stream) return
    const encode = this.deps.encodeElement ?? encodeVideoElementToJpegBase64
    const b64 = encode(this.videoEl)
    if (b64) this.onFrame(b64, this.source)
  }

  stop(): void {
    this.starting++
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    if (this.videoEl) {
      try {
        this.videoEl.pause()
      } catch {
        /* headless DOM */
      }
      try {
        this.videoEl.srcObject = null
      } catch {
        /* headless DOM */
      }
      this.videoEl = null
    }
    const prevStream = this.stream
    const prevSource = this.source
    this.stream = null
    this.source = null
    if (prevStream) {
      prevStream.getTracks().forEach(track => track.stop())
    }
    if (prevSource) {
      this.onState(false, prevSource, null)
    }
  }
}
