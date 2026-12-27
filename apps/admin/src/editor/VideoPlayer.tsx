import {useEffect, useRef, type ReactNode} from 'react';
import {playerOrigins, playerPermissions, playerSandbox, videoLink, webAddress} from '../../../../packages/runtime-common/src/video-links.ts';

export function VideoPlayer({src, children}: {src: string; children?: ReactNode}) {
  const video = videoLink(src), address = video?.url ?? webAddress(src);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (video?.provider !== 'x') return;
    const element = frame.current!;
    const resize = (event: MessageEvent) => {
      if (event.origin !== playerOrigins.x || event.source !== element.contentWindow) return;
      const message = event.data?.['twttr.embed'], height = Number(message?.params?.[0]?.height);
      if (message?.method === 'twttr.private.resize' && height > 0 && height <= 4000)
        element.style.height = Math.ceil(height) + 'px';
    };
    window.addEventListener('message', resize);
    return () => window.removeEventListener('message', resize);
  }, [video?.provider, video?.player]);
  return <>
    {video && video.provider !== 'file'
      ? <iframe key={video.player} ref={frame} className={'weava-player' + (video.vertical ? ' is-vertical' : '')}
          data-provider={video.provider} title={video.title} src={video.player} loading="lazy"
          sandbox={playerSandbox} allow={playerPermissions} referrerPolicy="strict-origin-when-cross-origin" allowFullScreen />
      : <video src={address ?? src} controls playsInline preload="metadata" />}
    {address && <div className="video-edit-actions">
      <a href={address} target="_blank" rel="noopener noreferrer">打开原链接 ↗</a>
      {children}
    </div>}
  </>;
}
