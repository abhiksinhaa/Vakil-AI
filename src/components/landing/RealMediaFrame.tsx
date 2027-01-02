'use client';

import { useEffect, useRef, useState } from 'react';
import { Film, ImageIcon, Pause, Play } from 'lucide-react';
import type { LandingMediaAsset } from './landingMediaManifest';
import { usePrefersReducedMotion } from './useReveal';

interface RealMediaFrameProps {
  asset: LandingMediaAsset;
  className?: string;
  aspectClass?: 'aspect-16-10' | 'aspect-4-3';
  priority?: boolean;
}

/**
 * Renders an edge-to-edge real Draftee screen recording or screenshot.
 * When the founder has not yet supplied the file in public/landing/, displays
 * a restrained, flat architectural placeholder specifying the exact slot, route,
 * and dimensions — never fake HTML application chrome.
 */
export function RealMediaFrame({
  asset,
  className = '',
  aspectClass = 'aspect-16-10',
  priority = false,
}: RealMediaFrameProps) {
  const reducedMotion = usePrefersReducedMotion();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (reducedMotion || paused) {
      video.pause();
    } else {
      video.play().catch(() => {
        setPaused(true);
      });
    }
  }, [asset.videoSrc, reducedMotion, paused]);

  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
      setPaused(false);
    } else {
      video.pause();
      setPaused(true);
    }
  };

  if (asset.videoSrc) {
    return (
      <div className={`v2-media-frame ${aspectClass} ${className}`}>
        <video
          ref={videoRef}
          key={asset.videoSrc}
          className="v2-media-el"
          src={asset.videoSrc}
          poster={asset.posterSrc ?? undefined}
          muted
          loop
          playsInline
          autoPlay={!reducedMotion}
          preload={priority ? 'metadata' : 'none'}
          aria-label={asset.title}
        />
        <button
          type="button"
          className="v2-media-control"
          onClick={togglePlayback}
          aria-label={paused || reducedMotion ? `Play ${asset.title} recording` : `Pause ${asset.title} recording`}
        >
          {paused || reducedMotion ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
        </button>
      </div>
    );
  }

  if (asset.imageSrc) {
    return (
      <div className={`v2-media-frame ${aspectClass} ${className}`}>
        <img
          className="v2-media-el"
          src={asset.imageSrc}
          alt={asset.title}
          loading={priority ? 'eager' : 'lazy'}
        />
      </div>
    );
  }

  return (
    <div
      className={`v2-media-frame v2-media-placeholder ${aspectClass} ${className}`}
      role="img"
      aria-label={`${asset.title} — awaiting real Draftee ${asset.kind} (${asset.slotId})`}
    >
      <div className="v2-placeholder-inner">
        <span className="v2-placeholder-kicker">
          {asset.kind === 'recording' ? (
            <Film size={14} aria-hidden="true" />
          ) : (
            <ImageIcon size={14} aria-hidden="true" />
          )}
          Slot {asset.slotId} · Real {asset.kind === 'recording' ? 'Screen Recording' : 'Screenshot'}
        </span>
        <strong className="v2-placeholder-title">{asset.title}</strong>
        <p className="v2-placeholder-note">{asset.note}</p>
        <div className="v2-placeholder-meta">
          <span>Route: {asset.route}</span>
          <span>
            {asset.aspect} · {asset.resolution}
          </span>
        </div>
        <code className="v2-placeholder-path">{asset.filename}</code>
      </div>
    </div>
  );
}
